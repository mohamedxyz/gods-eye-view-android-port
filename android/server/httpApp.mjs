/**
 * The app's HTTP server without Vite: the provider plugins' middleware, then
 * the built files. Every request must name this exact host and carry the
 * launch token as a cookie, because any app on the phone can reach the port.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

export const TOKEN_COOKIE = 'gev_app';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
};

const digest = (value) => createHash('sha256').update(String(value)).digest();

/** Whether the Cookie header holds the launch token. */
export function hasToken(cookieHeader, token) {
  if (!token) return false;
  const expected = digest(token);
  return String(cookieHeader ?? '')
    .split(';')
    .map((part) => part.trim())
    .some(
      (part) =>
        part.startsWith(`${TOKEN_COOKIE}=`) &&
        timingSafeEqual(digest(part.slice(TOKEN_COOKIE.length + 1)), expected),
    );
}

/** The path below `mount`, or null; the match ignores case, as connect's does. */
export function mountedUrl(url, mount) {
  const prefix = mount.replace(/\/$/, '');
  if (!prefix) return url;
  if (url.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase())
    return null;
  const rest = url.slice(prefix.length);
  if (rest && !['/', '.', '?'].includes(rest[0])) return null;
  return rest.startsWith('/') ? rest : `/${rest}`;
}

/** A static file inside `root` for a URL, or null. */
export async function staticFile(root, url) {
  let pathname;
  try {
    pathname = decodeURIComponent(url.split(/[?#]/, 1)[0]);
  } catch {
    return null;
  }
  if (pathname.includes('\0')) return null;
  if (pathname.endsWith('/')) pathname += 'index.html';
  const file = path.resolve(root, `.${pathname}`);
  if (!file.startsWith(path.resolve(root) + path.sep)) return null;
  const info = await stat(file).catch(() => null);
  return info?.isFile() ? { file, info } : null;
}

/**
 * @param {object} input
 * @param {string} input.root The built web app.
 * @param {string} input.token The launch token.
 * @param {() => number} input.port The port in use.
 * @param {Record<string, string>} input.headers Headers for documents and files.
 * @param {Record<string, string>} input.apiHeaders Headers for `/api`.
 * @param {() => string} input.bootstrap The page's bootstrap script.
 */
export function createHttpApp({
  root,
  token,
  port,
  headers,
  apiHeaders,
  bootstrap,
}) {
  const stack = [];
  const middlewares = {
    use(mount, handler) {
      if (typeof mount === 'function')
        stack.push({ mount: '/', handler: mount });
      else stack.push({ mount, handler });
      return middlewares;
    },
  };

  async function serveStatic(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      return res.end();
    }
    // A share link's code is read by the page itself.
    const isShare = /^\/share\/[^/?#]+\/?(?:[?#]|$)/.test(req.url);
    const found = await staticFile(root, isShare ? '/' : req.url);
    if (!found) {
      res.statusCode = 404;
      return res.end('Not found');
    }
    res.setHeader(
      'Content-Type',
      MIME[path.extname(found.file).toLowerCase()] ??
        'application/octet-stream',
    );
    res.setHeader('Content-Length', found.info.size);
    // Only hashed names may be kept: the port, so the origin, survives updates.
    res.setHeader(
      'Cache-Control',
      req.url.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache',
    );
    if (req.method === 'HEAD') return res.end();
    createReadStream(found.file)
      .on('error', () => res.destroy())
      .pipe(res);
  }

  const httpServer = http.createServer((req, res) => {
    if (req.headers.host !== `127.0.0.1:${port()}`) {
      res.statusCode = 403;
      return res.end();
    }
    if (!hasToken(req.headers.cookie, token)) {
      res.statusCode = 401;
      return res.end();
    }
    const url = req.url;
    const isApi = mountedUrl(url, '/api') !== null;
    for (const [name, value] of Object.entries(isApi ? apiHeaders : headers))
      res.setHeader(name, value);
    if (url === '/android-bootstrap.js') {
      res.setHeader('Content-Type', MIME['.js']);
      res.setHeader('Cache-Control', 'no-store');
      return res.end(bootstrap());
    }
    let index = 0;
    const next = (error) => {
      req.url = url;
      if (error) {
        console.error('[server]', error);
        if (res.headersSent) return res.destroy();
        res.statusCode = 500;
        return res.end('Server error');
      }
      while (index < stack.length) {
        const { mount, handler } = stack[index++];
        const below = mountedUrl(url, mount);
        if (below === null) continue;
        req.originalUrl = url;
        req.url = below;
        Promise.resolve()
          .then(() => handler(req, res, next))
          .catch(next);
        return;
      }
      serveStatic(req, res).catch(next);
    };
    next();
  });
  return { httpServer, middlewares };
}
