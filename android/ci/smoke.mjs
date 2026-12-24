/**
 * Proves on a phone or emulator that the installed debug app starts, keeps
 * other apps out, survives the background and the loss of its server, and that
 * Back, rotation, saving and sharing work with Android's own screens.
 *
 *   node android/ci/smoke.mjs [--apk path] [--out folder]
 *
 * Needs `adb` and one device. It restarts the app but keeps its data. The
 * folder gets logcat, the page's console and screenshots.
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  adb,
  attachPage,
  followLog,
  forward,
  pidOf,
  shell,
  sleep,
  unforward,
  until,
} from './device.mjs';

const APP = 'app.gevport.debug';
const ACTIVITY = `${APP}/app.gevport.MainActivity`;
const NODE = `${APP}:node`;
const PORT = 28417;
const ORIGIN = `http://127.0.0.1:${PORT}`;
// An emulator draws the globe on the CPU: minutes, where a phone needs seconds.
const START_SECONDS = 240;
const PAGE_SECONDS = 420;

const { values: options } = parseArgs({
  options: {
    apk: { type: 'string' },
    out: {
      type: 'string',
      default: fileURLToPath(new URL('../build/smoke', import.meta.url)),
    },
  },
});
mkdirSync(options.out, { recursive: true });

const log = followLog(path.join(options.out, 'logcat.txt'));
const pageLog = [];
let page = null;

async function screenshot(name) {
  const image = await adb('exec-out', 'screencap', '-p');
  writeFileSync(path.join(options.out, `${name}.png`), image);
}

async function detach() {
  if (!page) return;
  pageLog.push(...page.messages);
  await page.close();
  page = null;
}

const launch = () => shell(`am start -W -n ${ACTIVITY}`);

/** Waits for a server process that says it listens. Returns its ID. */
async function serverReady(oldPid) {
  const pid = await until('the server process', 60, async () => {
    const now = await pidOf(NODE);
    return now !== oldPid && now;
  });
  const line = await until('"[server] ready" in logcat', START_SECONDS, () => {
    const ended = log.lines.find(
      (entry) =>
        entry.pid === pid &&
        entry.tag === 'gev-node' &&
        /^Node (ended|did not start)/.test(entry.message),
    );
    if (ended)
      throw Object.assign(new Error(ended.message), {
        fatal: true,
      });
    return log.lines.find(
      (entry) =>
        entry.pid === pid &&
        entry.tag === 'gev-node' &&
        entry.message.startsWith('[server] ready'),
    );
  });
  console.log(`  process ${pid}: ${line.message}`);
  return pid;
}

/** Runs in the page. */
function readPage() {
  const cover = document.getElementById('loading-screen');
  const viewer = window.__godsEyeView?.viewer;
  viewer?.scene.requestRender();
  return {
    title: document.title,
    browser: navigator.userAgent.match(/Chrome\/\S+/)?.[0],
    started: Boolean(viewer),
    covered: Boolean(cover && !cover.classList.contains('hidden')),
    status: cover?.querySelector('.loader-status')?.textContent.trim(),
    drawing: viewer?.useDefaultRenderLoop,
    contextLost: viewer?.scene.canvas.getContext('webgl2')?.isContextLost(),
    frame: viewer?.scene.frameState.frameNumber,
  };
}

/** Waits until the page has started, uncovered the globe and draws frames. */
async function pageStarted(appPid) {
  await detach();
  page = await until('the page', PAGE_SECONDS, () =>
    attachPage(appPid, ORIGIN),
  );
  await page.listen();
  let state;
  try {
    await until('the app to start in the page', PAGE_SECONDS, async () => {
      state = await page.evaluate(readPage);
      // main.js puts a failed start there.
      if (/^Error/.test(state.status) && !state.started)
        throw Object.assign(new Error(state.status), { fatal: true });
      return state.started && !state.covered;
    });
    const { frame } = state;
    await until('the globe to draw', 120, async () => {
      state = await page.evaluate(readPage);
      return state.frame >= frame + 3;
    });
  } finally {
    console.log(`  page: ${JSON.stringify(state)}`);
  }
  assert.equal(state.title, "God's Eye View");
  assert.equal(state.drawing, true, 'the globe stopped drawing');
  assert.equal(state.contextLost, false, 'the globe has no WebGL 2 context');
}

const back = () => shell('input keyevent KEYCODE_BACK');

/** The activity the user sees, as `package/class`. */
const topActivity = async () =>
  /topResumedActivity=.*? ([\w.]+\/[\w.$]+)/.exec(
    await shell('dumpsys activity activities | grep topResumedActivity='),
  )?.[1] ?? '';

const appOnTop = async () => (await topActivity()).startsWith(`${APP}/`);

/** Waits for a screen of another app over this one. */
const screenOver = (what, pattern) =>
  until(what, 60, async () => {
    const top = await topActivity();
    if (!pattern.test(top)) throw new Error(`on top: ${top}`);
    return top;
  });

/** Taps the view with this resource ID on the current screen. */
async function tapView(id) {
  const [x, y] = await until(`the view ${id}`, 60, async () => {
    await shell('uiautomator dump /data/local/tmp/smoke-ui.xml');
    const tree = await shell('cat /data/local/tmp/smoke-ui.xml');
    const node = tree.split('<node').find((n) => n.includes(`"${id}"`));
    const edges = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node ?? '');
    if (!edges) return null;
    const [left, top, right, bottom] = edges.slice(1).map(Number);
    return [(left + right) >> 1, (top + bottom) >> 1];
  });
  await shell(`input tap ${x} ${y}`);
}

/** Saves a small file the way the app's exports do. */
const saveFromPage = (name, text) =>
  page.evaluate(
    (file, content) => {
      const link = document.createElement('a');
      link.download = file;
      link.href = URL.createObjectURL(
        new Blob([content], { type: 'text/plain' }),
      );
      link.click();
      URL.revokeObjectURL(link.href);
    },
    name,
    text,
  );

/** The app's temporary files for Android's screens must not pile up. */
const outboxEmpties = () =>
  until('the outbox to empty', 30, async () => {
    const left = await shell(`run-as ${APP} ls no_backup/outbox`);
    if (left) throw new Error(`left: ${left}`);
    return true;
  });

/** The status of a request as another app on the phone would send it. */
async function outsideStatus(url, headers = {}) {
  const port = await forward(`tcp:${PORT}`);
  try {
    return await new Promise((done, fail) => {
      http
        .get(
          {
            host: '127.0.0.1',
            port,
            path: url,
            headers: { host: `127.0.0.1:${PORT}`, ...headers },
            timeout: 30_000,
          },
          (answer) => {
            answer.resume();
            done(answer.statusCode);
          },
        )
        .on('timeout', function () {
          this.destroy(new Error('no answer in 30 s'));
        })
        .on('error', fail);
    });
  } finally {
    await unforward(port);
  }
}

/** The status of the page's own request, which carries the launch token. */
const pageRequest = (url) =>
  page.evaluate(
    async (target) => (await fetch(target, { cache: 'no-store' })).status,
    url,
  );

async function check(name, body) {
  const start = Date.now();
  console.log(name);
  await body();
  console.log(`  ok, ${((Date.now() - start) / 1000).toFixed(1)} s`);
}

let failed = false;
try {
  let appPid, nodePid;

  if (options.apk)
    await check('The APK installs', () => adb('install', '-r', options.apk));

  await check('The server starts in its own process', async () => {
    console.log(
      `  Android ${await shell('getprop ro.build.version.release')}, ${await shell('getprop ro.product.cpu.abi')}`,
    );
    await shell(`am force-stop ${APP}`);
    console.log(`  ${(await launch()).replaceAll('\n', ', ')}`);
    nodePid = await serverReady(null);
    appPid = await pidOf(APP);
    assert.ok(appPid, 'the app process is gone');
  });

  await check('The page loads and the app starts in it', async () => {
    await pageStarted(appPid);
    assert.equal(await pageRequest('/api/setup/status'), 200);
    // Only for the picture: the imagery comes from an outside service.
    await until('the imagery', 120, () =>
      page.evaluate(() => {
        const { scene } = window.__godsEyeView.viewer;
        scene.requestRender();
        return scene.globe.tilesLoaded;
      }),
    ).catch((error) => console.log(`  ${error.message}`));
    await screenshot('started');
  });

  await check('The server fetches live data', async () => {
    // Separate services: one may be down, not all of them.
    const feeds = ['/api/cyclones', '/api/launches', '/api/fire-perimeters'];
    const answers = await Promise.all(
      feeds.map((url) => pageRequest(url).catch((error) => error.message)),
    );
    console.log(
      `  ${feeds.map((url, i) => `${url} ${answers[i]}`).join(', ')}`,
    );
    assert.ok(answers.includes(200), 'no live feed answered');
  });

  await check('The server decodes wind in its WebAssembly worker', async () => {
    // It tries again at most once a minute.
    await until('a wind grid', 200, async () => {
      const wind = await page.evaluate(async () =>
        (await fetch('/api/wind', { cache: 'no-store' })).json(),
      );
      if (wind.unavailable !== false)
        throw new Error(JSON.stringify(wind).slice(0, 400));
      console.log(`  ${wind.model} valid ${wind.cycle.validIso}`);
      return true;
    });
  });

  await check('Requests without the launch token get 401', async () => {
    for (const url of ['/', '/api/setup/status', '/android-bootstrap.js']) {
      assert.equal(await outsideStatus(url), 401, url);
      const wrong = { cookie: 'gev_app=wrong', origin: ORIGIN };
      assert.equal(await outsideStatus(url, wrong), 401, url);
    }
  });

  await check('The app survives the background', async () => {
    await page.evaluate(() => {
      window.__smokeSamePage = true;
    });
    await shell('input keyevent KEYCODE_HOME');
    await until('the page to hide', 30, () =>
      page.evaluate(() => document.visibilityState === 'hidden'),
    );
    await sleep(15_000);
    await launch();
    await until('the page to show again', 60, () =>
      page.evaluate(() => document.visibilityState === 'visible'),
    );
    assert.equal(await pidOf(APP), appPid, 'the app process changed');
    assert.equal(await pidOf(NODE), nodePid, 'the server process changed');
    assert.equal(
      await page.evaluate(() => window.__smokeSamePage),
      true,
      'the page was reloaded',
    );
    assert.equal(await pageRequest('/api/setup/status'), 200);
    const before = await page.evaluate(readPage);
    await until('the globe to draw again', 120, async () => {
      const now = await page.evaluate(readPage);
      return now.frame >= before.frame + 3;
    });
    await screenshot('resumed');
  });

  await check('Back closes what is open, then leaves the app', async () => {
    // The welcome card and whatever follows it.
    await until('Back to leave the app', 120, async () => {
      await back();
      await sleep(3000);
      return !(await appOnTop());
    });
    assert.equal(await pidOf(APP), appPid, 'Back ended the app');
    await launch();
    await until('the app to return', 60, appOnTop);
    await until('the Layers sheet', 60, () =>
      page.evaluate(() => {
        const open = () => document.body.dataset.mobileSheet === 'layers';
        if (!open())
          document
            .querySelector('.mobile-tab[data-mobile-sheet="layers"]')
            ?.click();
        return open();
      }),
    );
    await back();
    await until('the sheet to close', 30, () =>
      page.evaluate(() => !document.body.hasAttribute('data-mobile-sheet')),
    );
    // A slow page once made the app leave as well, a moment later.
    await sleep(8000);
    assert.ok(await appOnTop(), 'Back closed the sheet and left the app');
  });

  await check('A Back from before leaving is forgotten', async () => {
    // A page too busy to answer Back until the user has gone and returned.
    await page.evaluate(() => {
      window.__smokeFree = false;
      setTimeout(() => {
        const end = performance.now() + 25_000;
        while (performance.now() < end);
        window.__smokeFree = true;
      }, 200);
    });
    await sleep(1000);
    await back();
    await sleep(2000);
    await shell('input keyevent KEYCODE_HOME');
    await until('the app to leave', 30, async () => !(await appOnTop()));
    await launch();
    await until('the app to return', 60, appOnTop);
    await until('the page to be free', 60, () =>
      page.evaluate(() => window.__smokeFree),
    );
    await sleep(8000);
    assert.ok(await appOnTop(), 'an old Back left the app again');
  });

  await check('Turning the phone keeps the page and phone layout', async () => {
    const shape = () =>
      page.evaluate(() => ({
        wide: innerWidth > innerHeight,
        size: `${innerWidth}x${innerHeight}`,
        phone: document.body.classList.contains('mobile-shell'),
        same: window.__smokeSamePage === true,
      }));
    const auto = await shell('settings get system accelerometer_rotation');
    await shell('settings put system accelerometer_rotation 0');
    try {
      for (const [rotation, wide] of [
        [1, true],
        [0, false],
      ]) {
        await shell(`settings put system user_rotation ${rotation}`);
        const now = await until('the page to turn', 60, async () => {
          const state = await shape();
          return state.wide === wide && state;
        });
        console.log(`  ${JSON.stringify(now)}`);
        assert.ok(now.same, 'the page was reloaded');
        assert.ok(now.phone, `no phone layout at ${now.size}`);
        if (wide) await screenshot('landscape');
      }
    } finally {
      await shell('settings put system user_rotation 0');
      await shell(`settings put system accelerometer_rotation ${auto}`);
    }
  });

  await check('A file saves where the user chooses', async () => {
    const name = `gev-smoke-${Date.now()}.txt`;
    const text = 'saved by the smoke test';
    await saveFromPage(name, text);
    await screenOver('the Save screen', /documentsui/);
    await screenshot('save');
    await tapView('android:id/button1');
    await until('the app to return', 60, appOnTop);
    const file = `/sdcard/Download/${name}`;
    try {
      await until(`the saved file ${file}`, 30, async () => {
        const saved = await shell(`cat ${file}`);
        if (saved !== text) throw new Error(`it holds: ${saved}`);
        return true;
      });
    } finally {
      await shell(`rm -f ${file}`);
    }
    await outboxEmpties();
  });

  await check('Cancelling a save leaves nothing behind', async () => {
    await saveFromPage('gev-smoke-cancelled.txt', 'not saved');
    await screenOver('the Save screen', /documentsui/);
    await until('the app to return', 60, async () => {
      await back();
      await sleep(1500);
      return appOnTop();
    });
    await outboxEmpties();
  });

  await check("A copied link opens Android's share menu", async () => {
    await page.evaluate(() => {
      // Without a tap the copy itself may be refused; the menu still opens.
      navigator.clipboard
        .writeText(`${location.origin}/share/smoketest123`)
        .catch(() => {});
    });
    await screenOver('the share menu', /resolver|chooser/i);
    await screenshot('share');
    await back();
    await until('the app to return', 60, appOnTop);
    await outboxEmpties();
  });

  await check('A link shared to the app opens in it', async () => {
    const link = 'https://app.godseyeview.ai/share/smoketest123';
    await shell(
      `am start -W -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT ${link} -n ${ACTIVITY}`,
    );
    await detach();
    await until('the page of the link', 120, async () => {
      const opened = await attachPage(appPid, ORIGIN);
      try {
        const address = await opened.evaluate(
          () => performance.getEntriesByType('navigation')[0].name,
        );
        if (address !== `${ORIGIN}/share/smoketest123`)
          throw new Error(`the page is ${address}`);
        return true;
      } finally {
        await opened.close();
      }
    });
    await pageStarted(appPid);
    await page.evaluate(() => {
      window.__smokeSamePage = true;
    });
  });

  await check('The app recovers when its server is killed', async () => {
    await shell(`run-as ${APP} kill -9 ${nodePid}`);
    nodePid = await serverReady(nodePid);
    assert.equal(await pidOf(APP), appPid, 'the app process changed');
    await until('the old page to go', 60, async () => {
      try {
        return (await page.evaluate(() => window.__smokeSamePage)) !== true;
      } catch {
        return true;
      }
    });
    await pageStarted(appPid);
    assert.equal(await pageRequest('/api/setup/status'), 200);
    assert.equal(await outsideStatus('/'), 401);
    await screenshot('recovered');
  });

  await check('Both processes stay alive, without a crash', async () => {
    await sleep(20_000);
    assert.equal(await pidOf(APP), appPid, 'the app process changed');
    assert.equal(await pidOf(NODE), nodePid, 'the server process changed');
    const crashes = log.lines.filter(
      ({ tag, message }) =>
        (tag === 'AndroidRuntime' && message.includes(`Process: ${APP}`)) ||
        (tag === 'DEBUG' && message.includes(`>>> ${APP}`)) ||
        (tag === 'ActivityManager' && message.includes(`ANR in ${APP}`)),
    );
    assert.deepEqual(crashes, []);
  });
} catch (error) {
  failed = true;
  console.error(`  FAILED: ${error.message}`);
  await screenshot('failed').catch(() => {});
}

await detach().catch(() => {});
writeFileSync(path.join(options.out, 'page.txt'), pageLog.join('\n'));
if (failed) {
  console.error('\nThe last server lines:');
  for (const { pid, tag, message } of log.lines
    .filter(({ tag }) => ['gev-node', 'AndroidRuntime', 'DEBUG'].includes(tag))
    .slice(-60))
    console.error(`  ${pid} ${tag}: ${message}`);
  console.error('\nThe last page messages:');
  for (const message of pageLog.slice(-30))
    console.error(`  ${message.slice(0, 500)}`);
}
log.stop();
console.log(failed ? '\nSmoke test failed' : '\nSmoke test passed');
process.exitCode = failed ? 1 : 0;
