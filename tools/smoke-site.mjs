#!/usr/bin/env node
/**
 * Headless smoke test for the GitHub Pages production build (plan step 17).
 *
 * Serves a built `dist/` directory under the deployment base path
 * (`/WebMIDIBoard/` by default, `BASE_PATH` environment variable to override)
 * on a free `127.0.0.1` port using Node's own `http` module, runs headless
 * Chrome against the root URL, and asserts the deployed app actually
 * initializes:
 *
 *   1. the dumped DOM carries `data-app-ready="true"` on the root element
 *      (set by `src/main.ts` after initialization);
 *   2. the dumped document's `<title>` matches the title of `dist/index.html`;
 *   3. the static server recorded **zero** 404s — every request the browser
 *      made (document + every asset) resolved under the base path.
 *
 * The Chrome binary is the runner's preinstalled `google-chrome` (the GitHub
 * runner image ships it); `CHROME_BIN` overrides it, which lets a local
 * machine run the same flow. Locally, if no Chrome binary is found, the
 * script prints a message and exits 0 unless `CI=true`, in which case it
 * fails. Localhost is used here as a test origin only: WebMIDI SysEx does
 * not work on `localhost`, and this tool never touches MIDI.
 *
 * Plain Node.js ESM, zero dependencies. Every check is an exported function
 * so the test suite (`test/smoke-site.test.ts`) can drive the whole flow with
 * a sample tree and a fake runner — no real Chrome, no real build required.
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_BASE, expectedBasePath, normalizeBase } from './check-dist.mjs';

// ── Static server ────────────────────────────────────────────────────────────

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

// ── Headless Chrome ──────────────────────────────────────────────────────────

/**
 * The Chrome flags for the smoke run: fresh headless mode, no sandbox or GPU
 * (runner container), 5 s of virtual time so the module script can load and
 * execute, and the serialized document on stdout.
 */
export function chromeArgs(url) {
  return [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--virtual-time-budget=5000',
    '--dump-dom',
    url,
  ];
}

/**
 * Which Chrome binary to use: the `CHROME_BIN` environment variable (any
 * headless-capable Chromium build) when set, else `google-chrome` on `PATH`
 * (the name the GitHub runner image installs).
 */
export function findChromeBin(env = process.env) {
  return env.CHROME_BIN || 'google-chrome';
}

/** Resolve with `true` when `bin --version` runs successfully. */
export function hasChrome(bin) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, ['--version'], { stdio: ['ignore', 'ignore', 'ignore'] });
    } catch {
      resolve(false);
      return;
    }
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}

/**
 * Run headless Chrome against `url` and resolve with the dumped DOM
 * (`--dump-dom` writes the serialized document to stdout). Rejects when the
 * binary cannot start, exits non-zero, or exceeds `timeoutMs`.
 */
export function runChrome(url, { bin = findChromeBin(), timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(bin, chromeArgs(url), { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      reject(error);
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error(`Chrome (${bin}) timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Chrome (${bin}) could not start: ${error.message}`));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(`Chrome (${bin}) exited with code ${code}: ${stderr.slice(-400)}`));
    });
  });
}

// ── Assertions ───────────────────────────────────────────────────────────────

/**
 * The `<title>` content of a dumped document (trimmed), or `null` when there
 * is no `<title>` element.
 */
export function extractTitle(dom) {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(dom);
  return match ? match[1].trim() : null;
}

/**
 * Errors for the `data-app-ready` marker: the root element (default
 * `id="app"`, matching `src/main.ts`) must exist in the dumped document and
 * carry `data-app-ready="true"`.
 */
export function checkReadyMarker(dom, rootId = 'app') {
  const openTag = new RegExp(`<[a-zA-Z][a-zA-Z0-9]*\\s[^<>]*\\bid=["']${rootId}["'][^<>]*>`).exec(dom);
  if (!openTag) {
    return [`root element <${rootId}> not found in the dumped document`];
  }
  if (!/data-app-ready=["']true["']/.test(openTag[0])) {
    return [
      `root element <${rootId}> is missing data-app-ready="true" — the entry script did not finish initializing`,
    ];
  }
  return [];
}

/** Errors unless the dumped document's `<title>` equals `expectedTitle`. */
export function checkTitle(dom, expectedTitle) {
  const found = extractTitle(dom);
  if (found === null) return ['no <title> found in the dumped document'];
  if (found !== expectedTitle) {
    return [`title mismatch: expected "${expectedTitle}", found "${found}"`];
  }
  return [];
}

/**
 * Errors unless the server recorded zero 404s — i.e. the browser's document
 * and every asset it requested resolved under the base path.
 */
export function checkNotFound(site) {
  if (site.notFound.length === 0) return [];
  return [`${site.notFound.length} request(s) 404'd: ${site.notFound.join(', ')}`];
}

/**
 * Run the whole smoke flow: serve `distDir` under `base`, load the root URL
 * with `runner(url) → dumped DOM` (headless Chrome in CI; a fake in tests),
 * and collect every assertion's errors. Never throws; resolves with
 * `{ ok, errors, notFound }`.
 */
export async function runSmokeTest({ distDir, base = DEFAULT_BASE, runner, verifyNavigation = false } = {}) {
  if (typeof runner !== 'function') {
    return { ok: false, errors: ['a runner function is required (url) => dumped DOM'], notFound: [] };
  }
  const indexPath = join(distDir, 'index.html');
  if (!existsSync(indexPath)) {
    return { ok: false, errors: [`missing ${indexPath} — run \`npm run build\` first`], notFound: [] };
  }
  const site = await startStaticServer(distDir, base);
  try {
    const rootUrl = site.url(site.base);
    let dumpedDom;
    try {
      dumpedDom = await runner(rootUrl);
    } catch (error) {
      return { ok: false, errors: [`browser run failed: ${error.message}`], notFound: site.notFound };
    }
    const expectedTitle = extractTitle(readFileSync(indexPath, 'utf8'));
    const errors = [
      ...checkReadyMarker(dumpedDom),
      ...(expectedTitle === null ? [] : checkTitle(dumpedDom, expectedTitle)),
      ...checkNotFound(site),
    ];
    if (verifyNavigation) {
      if (!/href=["']#\/diagnostics["']/.test(dumpedDom)) errors.push('Missing hardware verification navigation link');
      try {
        const diagnosticDom = await runner(rootUrl + '#/diagnostics');
        errors.push(...checkReadyMarker(diagnosticDom));
        if (!/data-route=["']diagnostics["']/.test(diagnosticDom) ||
            !diagnosticDom.includes('Download verification report')) {
          errors.push('Hardware verification route did not initialize');
        }
      } catch (error) {
        errors.push('Diagnostic browser run failed: ' + error.message);
      }
      errors.push(...checkNotFound(site));
    }
    return { ok: errors.length === 0, errors, notFound: site.notFound };
  } finally {
    await site.close();
  }
}

// ── CLI ──────────────────────────────────────────────────────────────────────

/**
 * CLI entry: `node tools/smoke-site.mjs [distDir]`. Requires a built
 * `index.html`; resolves the Chrome binary; missing Chrome exits 1 in CI
 * (`CI=true`) and exits 0 with a message locally.
 */
export async function main() {
  const distDir = process.argv[2] ?? join(process.cwd(), 'dist');
  const base = expectedBasePath(process.env);
  if (!existsSync(join(distDir, 'index.html'))) {
    console.error(`smoke-site: ${distDir}/index.html not found — run \`npm run build\` first.`);
    process.exit(1);
  }
  const chromeBin = findChromeBin(process.env);
  if (!(await hasChrome(chromeBin))) {
    if (process.env.CI === 'true') {
      console.error(
        `smoke-site: no Chrome binary found (${chromeBin} on PATH; CHROME_BIN to override) — failing because CI=true.`,
      );
      process.exit(1);
    }
    console.log(
      `smoke-site: no Chrome binary found (${chromeBin} on PATH; set CHROME_BIN to a Chromium build) — skipping the browser run locally.`,
    );
    return;
  }
  console.log(`smoke-site: smoke-testing ${distDir} under ${base} with ${chromeBin}`);
  const result = await runSmokeTest({
    distDir,
    base,
    runner: (url) => runChrome(url, { bin: chromeBin }),
    verifyNavigation: true,
  });
  if (result.ok) {
    console.log(
      `smoke-site: OK — data-app-ready set, title matches, zero 404s.`,
    );
    return;
  }
  console.error(`smoke-site: FAILED — ${result.errors.length} problem(s):`);
  for (const error of result.errors) console.error(`  - ${error}`);
  process.exit(1);
}

// Direct-execution guard (plan step 16 convention): run `main()` only when
// `node tools/smoke-site.mjs` was used to launch this file, never from tests.
const importedFrom = process.argv[1] ? realpathSync(process.argv[1]) : null;
if (importedFrom === realpathSync(fileURLToPath(import.meta.url))) {
  main();
}
