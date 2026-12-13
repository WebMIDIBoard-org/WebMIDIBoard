#!/usr/bin/env node
/**
 * Headless smoke test for the GitHub Pages production build (plan step 17).
 *
 * This module serves a built `dist/` directory under the deployment base path
 * (`/WebMIDIBoard/` by default, `BASE_PATH` environment variable to override)
 * on a free localhost port using Node's own `http` module. Every request that
 * cannot be routed inside the base path returns 404 and is recorded in a
 * ledger, so after the headless browser runs, "zero recorded 404s" proves the
 * deployed document and every asset it asked for resolve under the base path.
 *
 * The headless Chrome run and its assertions are wired up in `main()` by the
 * next commit of plan step 17; until then the CLI entry only serves the build
 * for a fixed window and prints what Chrome (or curl) would have hit.
 *
 * Plain Node.js ESM, zero dependencies. Every check is an exported function so
 * the test suite (`test/smoke-site.test.ts`) can drive them with a sample tree
 * and a fake browser without real Chrome or a real build.
 *
 * Localhost is used here as a test origin only: WebMIDI SysEx does not work on
 * `localhost`, and this tool never touches MIDI.
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_BASE, expectedBasePath, normalizeBase } from './check-dist.mjs';

/**
 * Content types for the files a built site ships. Module scripts need a
 * JavaScript MIME type or the browser refuses to execute them.
 */
const CONTENT_TYPES = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  map: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  txt: 'text/plain; charset=utf-8',
};

/**
 * Route one request URL to a file under `root`:
 *
 *   - the URL must start with `base` (the deployment base path); anything
 *     outside it is a 404 and will be recorded by the handler;
 *   - query strings and fragments are ignored;
 *   - `/` (and any trailing slash) maps to `index.html`;
 *   - `.`/`..` path segments are refused outright (no traversal).
 *
 * Returns `{ status: 200, file }` for existing files and
 * `{ status: 404, reason }` otherwise.
 */
export function resolveStaticPath(reqUrl, { root, base = DEFAULT_BASE }) {
  let path = String(reqUrl ?? '');
  if (/^https?:\/\//i.test(path)) {
    // Proxy-style absolute URL request line: only the path is routable.
    try {
      path = new URL(path).pathname;
    } catch {
      return notFound(`unroutable request URL: ${reqUrl}`);
    }
  }
  const normalizedBase = normalizeBase(base);
  if (!path.startsWith(normalizedBase)) {
    return notFound(`path is outside the base path ${normalizedBase}: ${reqUrl}`);
  }
  let rel = path.slice(normalizedBase.length);
  for (const marker of ['?', '#']) {
    const cut = rel.indexOf(marker);
    if (cut !== -1) rel = rel.slice(0, cut);
  }
  let decoded;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return notFound(`un-decodable path: ${reqUrl}`);
  }
  const segments = decoded.split('/').filter((segment) => segment !== '');
  for (const segment of segments) {
    if (segment === '.' || segment === '..') {
      return notFound(`path traversal is not served: ${reqUrl}`);
    }
  }
  if (decoded.endsWith('/') || segments.length === 0) segments.push('index.html');
  const file = join(root, ...segments);
  try {
    if (statSync(file).isFile()) return { status: 200, file };
  } catch {
    // falls through to 404
  }
  return notFound(`no such file under ${root}: ${reqUrl}`);
}

function notFound(reason) {
  return { status: 404, reason };
}

/**
 * The http request handler: route, record 404s in `context.notFound`, and
 * read/serve the file with the right content type. `connection: close` keeps
 * the ledger final (no keep-alive follow-ups after the browser exits).
 */
export function staticHandler(req, res, context) {
  const route = resolveStaticPath(req.url, context);
  if (route.status !== 200) {
    context.notFound.push(String(req.url));
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' });
    res.end(`404 not found — ${route.reason}\n`);
    return;
  }
  const extension = route.file.includes('.') ? route.file.split('.').pop().toLowerCase() : '';
  res.writeHead(200, {
    'content-type': CONTENT_TYPES[extension] ?? 'application/octet-stream',
    connection: 'close',
  });
  res.end(readFileSync(route.file));
}

/**
 * Start the static server on a free port of `127.0.0.1` (never a public
 * interface) and resolve with a handle:
 *
 *   - `port` / `base` — where the tree is served;
 *   - `notFound` — ledger of every 404 request URL, in order of arrival;
 *   - `url(path)` — full localhost URL for a path under or outside the base;
 *   - `close()` — drains keep-alive sockets and closes the listener.
 */
export async function startStaticServer(rootDir, base = DEFAULT_BASE) {
  const normalizedBase = normalizeBase(base);
  const notFound = [];
  const context = { root: rootDir, base: normalizedBase, notFound };
  const server = createServer((req, res) => staticHandler(req, res, context));
  const connections = new Set();
  server.on('connection', (socket) => {
    connections.add(socket);
    socket.on('close', () => connections.delete(socket));
  });
  await new Promise((resolve, reject) => {
    const onError = (error) => {
      server.removeListener('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(0, '127.0.0.1');
  });
  const port = server.address().port;
  let closePromise = null;
  return {
    port,
    base: normalizedBase,
    notFound,
    url: (path = '') => `http://127.0.0.1:${port}${path}`,
    // Idempotent: repeated calls return the same promise so cleanup hooks
    // cannot double-close (Node errors on a second server.close()).
    close: () => {
      if (!closePromise) {
        closePromise = new Promise((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
          // undici (global fetch) and browsers keep sockets alive; destroy
          // them so close() cannot hang after the requester is done.
          for (const socket of connections) socket.destroy();
        });
      }
      return closePromise;
    },
  };
}

/** CLI entry (intermediate state of plan step 17): serve `dist/` and wait. */
export async function main() {
  const distDir = process.argv[2] ?? join(process.cwd(), 'dist');
  const base = expectedBasePath(process.env);
  if (!existsSync(join(distDir, 'index.html'))) {
    console.error(`smoke-site: ${distDir}/index.html not found — run \`npm run build\` first.`);
    process.exit(1);
  }
  const waitMs = Number(process.env.SMOKE_WAIT_MS ?? 5000);
  const site = await startStaticServer(distDir, base);
  try {
    console.log(`smoke-site: serving ${distDir} under ${site.base} at ${site.url(site.base)}`);
    console.log(`smoke-site: waiting ${waitMs} ms for requests (the headless Chrome run lands in the next commit)…`);
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    console.log(
      `smoke-site: done — ${site.notFound.length} 404 request(s) recorded${
        site.notFound.length === 0 ? '' : `:\n${site.notFound.map((url) => `  - ${url}`).join('\n')}`
      }`,
    );
  } finally {
    await site.close();
  }
  process.exit(0);
}

// Direct-execution guard (plan step 16 convention): run `main()` only when
// `node tools/smoke-site.mjs` was used to launch this file, never from tests.
const importedFrom = process.argv[1] ? realpathSync(process.argv[1]) : null;
if (importedFrom === realpathSync(fileURLToPath(import.meta.url))) {
  main();
}
