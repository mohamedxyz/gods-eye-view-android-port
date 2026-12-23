import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { bootstrapScript } from './bootstrap.mjs';
import { createHttpApp, hasToken, mountedUrl } from './httpApp.mjs';

const TOKEN = 'secret';
let app, port;
const get = (url, headers = {}) =>
  new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: url, headers }, (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body }),
        );
      })
      .on('error', reject);
  });
const signed = { cookie: `a=1; gev_app=${TOKEN}` };

before(async () => {
  const base = mkdtempSync(path.join(tmpdir(), 'gev-android-'));
  writeFileSync(path.join(base, '.env'), 'KEY=1');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(path.join(base, 'dist'));
  writeFileSync(path.join(base, 'dist', 'index.html'), '<p>page</p>');
  app = createHttpApp({
    root: path.join(base, 'dist'),
    token: TOKEN,
    port: () => port,
    headers: { 'X-Doc': '1' },
    apiHeaders: { 'X-Api': '1' },
    bootstrap: () => bootstrapScript({ GOOGLE_MAPS_API_KEY: 'g' }),
  });
  app.middlewares.use('/api/echo', (req, res) => res.end(req.url));
  app.middlewares.use('/api/bad', async () => {
    throw new Error('expected by the test');
  });
  await new Promise((done) => app.httpServer.listen(0, '127.0.0.1', done));
  port = app.httpServer.address().port;
});
after(() => app.httpServer.close());

test('requests without the token get nothing, whatever Origin they claim', async () => {
  for (const url of ['/', '/api/echo', '/android-bootstrap.js']) {
    const origin = `http://127.0.0.1:${port}`;
    assert.equal((await get(url, { origin })).status, 401);
    assert.equal((await get(url, { cookie: 'gev_app=no' })).status, 401);
  }
  assert.equal(hasToken('gev_app=', ''), false);
});

test('another Host is refused even with the token', async () => {
  const answer = await get('/', { ...signed, host: `evil.test:${port}` });
  assert.equal(answer.status, 403);
});

test('routes see the path below their mount', async () => {
  assert.equal((await get('/api/echo/a?b=1', signed)).body, '/a?b=1');
  assert.equal((await get('/api/echo?b=1', signed)).body, '/?b=1');
  assert.equal(mountedUrl('/api/echoes', '/api/echo'), null);
  assert.equal(mountedUrl('/API/echo', '/api/echo'), '/');
});

test('files carry their type and headers and cannot leave the folder', async () => {
  const page = await get('/', signed);
  assert.equal(page.body, '<p>page</p>');
  assert.match(page.headers['content-type'], /text\/html/);
  assert.equal(page.headers['x-doc'], '1');
  for (const url of ['/../.env', '/%2e%2e/.env', '/..%2f.env', '/%'])
    assert.equal((await get(url, signed)).status, 404, url);
});

test('a share link opens the page, which reads the code', async () => {
  for (const url of ['/share/ARCQ0jsYwuYC', '/share/ARCQ0jsYwuYC/?a=1'])
    assert.equal((await get(url, signed)).body, '<p>page</p>');
  assert.equal((await get('/share/a/b', signed)).status, 404);
});

test('a failing route answers 500 and the server lives on', async () => {
  assert.equal((await get('/api/bad', signed)).status, 500);
  assert.equal((await get('/', signed)).status, 200);
});

test('the bootstrap supplies the keys', async () => {
  const { body } = await get('/android-bootstrap.js', signed);
  assert.match(body, /"__GEV_GOOGLE_KEY__":"g"/);
});
