/**
 * Hands files and links from the page to the Android app. Node and the app are
 * separate processes that share private storage: each request becomes a file in
 * one folder, and the app watches that folder for finished `<id>.json` names.
 */
import { randomUUID } from 'node:crypto';
import { createWriteStream, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { HOSTED_ORIGIN, sharedPath } from './pageLinks.mjs';

const MAX_LINK_BYTES = 4096;
const MAX_NAME = 120;

/** A name safe to suggest: no path, control or text-direction characters. */
export function safeName(value) {
  const name = String(value ?? '')
    .toWellFormed()
    .replace(/[\p{Cc}\p{Cf}/\\:*?"<>|]/gu, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!name) return 'download';
  const extension = /\.[A-Za-z0-9]{1,16}$/.exec(name)?.[0] ?? '';
  return (
    name
      .slice(0, name.length - extension.length)
      .slice(0, MAX_NAME - extension.length)
      .toWellFormed() + extension
  );
}

/** A plain MIME type, without parameters such as codecs. */
export function safeType(value) {
  const type = String(value ?? '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type)
    ? type
    : 'application/octet-stream';
}

/**
 * Routes to mount at `/android`.
 * @param {object} input
 * @param {string} input.folder Where to write. The names are always ours.
 * @param {string} input.origin The page's origin; no other may post.
 */
export function createDeviceRoutes({ folder, origin }) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  // Cut off when an earlier server died. The app removes everything else.
  for (const name of readdirSync(folder))
    if (name.endsWith('.part')) rmSync(path.join(folder, name));

  async function announce(id, message) {
    const staged = path.join(folder, `${id}.json.part`);
    await writeFile(staged, JSON.stringify(message), { mode: 0o600 });
    await rename(staged, path.join(folder, `${id}.json`));
  }

  async function save(req, query) {
    const id = randomUUID();
    const staged = path.join(folder, `${id}.part`);
    const data = path.join(folder, `${id}.data`);
    try {
      await pipeline(
        req,
        createWriteStream(staged, { flags: 'wx', mode: 0o600 }),
      );
      await rename(staged, data);
      await announce(id, {
        kind: 'save',
        name: safeName(query.get('name')),
        type: safeType(query.get('type')),
      });
    } catch (error) {
      for (const file of [staged, data, path.join(folder, `${id}.json.part`)])
        await rm(file, { force: true });
      throw error;
    }
  }

  async function share(req) {
    let link = '';
    for await (const chunk of req.setEncoding('utf8')) {
      link += chunk;
      if (link.length > MAX_LINK_BYTES) return false;
    }
    if (!link.startsWith(`${HOSTED_ORIGIN}/share/`) || /\s/.test(link))
      return false;
    await announce(randomUUID(), { kind: 'share', text: link });
    return true;
  }

  return async (req, res, next) => {
    const url = new URL(req.url, origin);
    if (url.pathname === '/open') {
      // A link that started the app. The answer only ever leads to our page.
      res.statusCode = 302;
      res.setHeader(
        'Location',
        sharedPath(url.searchParams.get('text')) ?? '/',
      );
      return res.end();
    }
    if (!['/save', '/share'].includes(url.pathname)) return next();
    const answer = (status, text = '') => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end(text);
    };
    if (req.method !== 'POST') return answer(405);
    if (req.headers.origin !== origin) return answer(403);
    try {
      if (url.pathname === '/share')
        return answer((await share(req)) ? 204 : 400);
      await save(req, url.searchParams);
      answer(204);
    } catch (error) {
      console.error(`[server] ${url.pathname} failed`, error);
      if (res.destroyed) return;
      // The rest of the upload is not wanted.
      res.setHeader('Connection', 'close');
      if (error.code === 'ENOSPC') answer(507, 'The phone has no space left.');
      else answer(500, 'The app could not store it.');
    }
  };
}
