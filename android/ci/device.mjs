/** The parts of adb and of the WebView's DevTools socket that smoke.mjs uses. */
import { execFile, spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Repeats `check` until it returns something truthy; its last error explains a timeout. */
export async function until(what, seconds, check) {
  const deadline = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
      last = undefined;
    } catch (error) {
      if (error.fatal) throw error;
      last = error;
    }
    await sleep(500);
  }
  throw new Error(
    `Timed out after ${seconds} s waiting for ${what}${last ? `: ${last.message}` : ''}`,
  );
}

export async function adb(...args) {
  const { stdout } = await run('adb', args, {
    encoding: 'buffer',
    timeout: 300_000,
    maxBuffer: 64 << 20,
  });
  return stdout;
}

export const shell = async (command) =>
  (await adb('shell', command)).toString().trim();

/** The process ID with this exact name, or null. */
export const pidOf = async (name) =>
  Number((await shell(`pidof ${name} || true`)).split(/\s+/)[0]) || null;

/** Forwards a free local port to the device and returns it. */
export const forward = async (remote) =>
  Number((await adb('forward', 'tcp:0', remote)).toString().trim());

export const unforward = (port) =>
  adb('forward', '--remove', `tcp:${port}`).catch(() => {});

/** Copies logcat to a file from now on and keeps the lines for the checks. */
export function followLog(file) {
  const lines = [];
  const copy = createWriteStream(file);
  const child = spawn('adb', ['logcat', '-v', 'threadtime', '-T', '1'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let rest = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    copy.write(chunk);
    const parts = (rest + chunk).split('\n');
    rest = parts.pop();
    for (const text of parts) {
      // 12-23 10:00:00.000  1234  1250 I gev-node: message
      const [, pid, tag, message] =
        /^\S+ \S+ +(\d+) +\d+ [A-Z] (.*?) *: (.*)$/.exec(text.trimEnd()) ?? [];
      if (pid) lines.push({ pid: Number(pid), tag, message });
    }
  });
  return { lines, stop: () => child.kill() };
}

/** Attaches to the page of the WebView in process `pid`. */
export async function attachPage(pid, origin) {
  const port = await forward(`localabstract:webview_devtools_remote_${pid}`);
  try {
    const list = await fetch(`http://127.0.0.1:${port}/json`, {
      signal: AbortSignal.timeout(10_000),
    });
    const target = (await list.json()).find(
      ({ type, url }) => type === 'page' && url.startsWith(origin),
    );
    if (!target) throw new Error(`the WebView has no page at ${origin}`);
    const socket = new WebSocket(
      `ws://127.0.0.1:${port}/devtools/page/${target.id}`,
    );
    await new Promise((done, fail) => {
      socket.onopen = done;
      socket.onerror = () => fail(new Error('DevTools refused the connection'));
    });
    return page(socket, port);
  } catch (error) {
    await unforward(port);
    throw error;
  }
}

function page(socket, port) {
  const waiting = new Map();
  const messages = [];
  let last = 0;
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params } = JSON.parse(data);
    if (id) {
      waiting.get(id)?.(error ? { error } : { result });
      waiting.delete(id);
    } else if (method === 'Runtime.exceptionThrown') {
      const { text, exception } = params.exceptionDetails;
      messages.push(`uncaught: ${exception?.description ?? text}`);
    } else if (method === 'Runtime.consoleAPICalled') {
      const text = params.args.map((a) => a.value ?? a.description).join(' ');
      messages.push(`${params.type}: ${text}`);
    }
  };
  socket.onclose = () => {
    for (const settle of waiting.values())
      settle({ error: { message: 'the page closed' } });
    waiting.clear();
  };
  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      if (socket.readyState !== WebSocket.OPEN)
        return fail(new Error('the page closed'));
      const id = ++last;
      const timer = setTimeout(() => {
        waiting.delete(id);
        fail(new Error(`${method}: the page did not answer in 60 s`));
      }, 60_000);
      waiting.set(id, ({ result, error }) => {
        clearTimeout(timer);
        if (error) fail(new Error(`${method}: ${error.message}`));
        else done(result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  return {
    /** What the page has logged; earlier messages are replayed on attach. */
    messages,
    listen: () => send('Runtime.enable'),
    /** Runs a self-contained function in the page and returns its JSON result. */
    async evaluate(fn, ...args) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', {
        expression: `(${fn})(...${JSON.stringify(args)})`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (exceptionDetails)
        throw new Error(
          exceptionDetails.exception?.description ?? exceptionDetails.text,
        );
      return result.value;
    },
    async close() {
      socket.close();
      await unforward(port);
    },
  };
}
