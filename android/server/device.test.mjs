import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createDeviceRoutes, safeName, safeType } from './device.mjs';
import { createHttpApp } from './httpApp.mjs';

const base = mkdtempSync(path.join(tmpdir(), 'gev-device-'));
const folder = path.join(base, 'outbox');
let app, port, origin;
const request = (method, url, { headers = {}, body, cut = false } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: url,
        headers: { cookie: 'gev_app=t', origin, ...headers },
      },
      (res) => {
        res.resume();
        res.on('end', () =>
          resolve({ status: res.statusCode, location: res.headers.location }),
        );
      },
    );
    req.on('error', cut ? () => resolve(null) : reject);
    if (!cut) return req.end(body);
    req.write(body);
    setTimeout(() => req.destroy(), 50);
  });
/** What the app would pick up, oldest file names removed after each read. */
const messages = () =>
  readdirSync(folder)
    .filter((name) => name.endsWith('.json'))
    .map((name) => ({
      id: name.slice(0, -5),
      ...JSON.parse(readFileSync(path.join(folder, name), 'utf8')),
    }));

before(async () => {
  app = createHttpApp({
    root: base,
    token: 't',
    port: () => port,
    headers: {},
    apiHeaders: {},
    bootstrap: () => '',
  });
  await new Promise((done) => app.httpServer.listen(0, '127.0.0.1', done));
  port = app.httpServer.address().port;
  origin = `http://127.0.0.1:${port}`;
  app.middlewares.use('/android', createDeviceRoutes({ folder, origin }));
});
after(() => app.httpServer.close());

test('a saved file waits under our own name, whatever name was asked', async () => {
  const query = new URLSearchParams({
    name: '../../.env',
    type: 'video/webm;codecs=vp9',
  });
  const body = Buffer.alloc(3 << 20, 7);
  const answer = await request('POST', `/android/save?${query}`, { body });
  assert.equal(answer.status, 204);
  const [message] = messages();
  assert.match(message.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(
    [message.kind, message.name, message.type],
    ['save', '_.._.env', 'video/webm'],
  );
  const data = readFileSync(path.join(folder, `${message.id}.data`));
  assert.ok(data.equals(body));
  assert.deepEqual(readdirSync(base), ['outbox']);
});

test('only our page may write, and only by POST', async () => {
  const before = readdirSync(folder).length;
  const foreign = { headers: { origin: 'https://www.youtube.com' }, body: 'x' };
  assert.equal((await request('POST', '/android/save', foreign)).status, 403);
  const unsigned = { headers: { cookie: '' }, body: 'x' };
  assert.equal((await request('POST', '/android/save', unsigned)).status, 401);
  assert.equal((await request('GET', '/android/save')).status, 405);
  assert.equal(readdirSync(folder).length, before);
});

test('an upload cut short leaves nothing', async () => {
  const before = readdirSync(folder);
  await request('POST', '/android/save', {
    headers: { 'content-length': 1000 },
    body: 'half',
    cut: true,
  });
  await new Promise((done) => setTimeout(done, 200));
  assert.deepEqual(readdirSync(folder), before);
});

test('only a hosted share link reaches the share sheet', async () => {
  const link = 'https://app.godseyeview.ai/share/ARCQ0jsYwuYCILgXKDxR';
  const post = (body) => request('POST', '/android/share', { body });
  assert.equal((await post(link)).status, 204);
  assert.ok(messages().some((m) => m.kind === 'share' && m.text === link));
  for (const bad of ['https://evil.test/share/a', `${link} more`, 'x'])
    assert.equal((await post(bad)).status, 400);
  assert.equal((await post(link + 'a'.repeat(9000))).status, 400);
});

test('a link that starts the app leads only to our own page', async () => {
  const open = async (text) =>
    (await request('GET', `/android/open?${new URLSearchParams({ text })}`))
      .location;
  assert.equal(
    await open('Look: http://localhost:4173/share/ARCQ0jsYwuYC'),
    '/share/ARCQ0jsYwuYC',
  );
  assert.equal(await open('https://evil.test/'), '/');
});

test('a new server removes what an earlier one left half written', () => {
  const part = path.join(folder, 'old.part');
  writeFileSync(part, 'x');
  createDeviceRoutes({ folder, origin });
  assert.equal(existsSync(part), false);
});

test('names and types are made safe', () => {
  assert.equal(safeName('scene-1.json'), 'scene-1.json');
  assert.equal(safeName('a/b\\c\u202egnp.exe'), 'a_b_c_gnp.exe');
  assert.equal(safeName('...'), 'download');
  assert.equal(safeName(null), 'download');
  const long = safeName(`${'é'.repeat(500)}.webm`);
  assert.equal(long.length, 120);
  assert.ok(long.endsWith('.webm'));
  assert.equal(safeType('text/x\r\ny'), 'application/octet-stream');
  assert.equal(safeType(''), 'application/octet-stream');
});
