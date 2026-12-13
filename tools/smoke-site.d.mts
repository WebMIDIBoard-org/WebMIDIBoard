/**
 * Type declarations for `./smoke-site.mjs` (plain Node.js ESM, no type
 * metadata). Mirrors the runtime exports so `test/smoke-site.test.ts` can
 * import them without a runtime dependency on Node's own typings.
 */

// Static server

/** Result of a routing attempt: a file to serve, or a 404 with a reason. */
export interface StaticRoute {
  status: number;
  file?: string;
  reason?: string;
}

/** Routing/serving context shared with the request handler. */
export interface SmokeContext {
  root: string;
  base: string;
  notFound: string[];
}

/** The minimum of an HTTP request the handler needs. */
export interface SmokeRequest {
  url: string;
}

/** The minimum of an HTTP response the handler drives. */
export interface SmokeResponse {
  writeHead(status: number, headers: Record<string, string>): void;
  end(body?: string): void;
}

/** Handle of `startStaticServer`: where the tree is served and what 404'd. */
export interface SmokeSiteServer {
  port: number;
  base: string;
  /** Every 404 request URL, in order of arrival. */
  notFound: string[];
  /** Full `http://127.0.0.1:<port>` URL for `path` (default: site base). */
  url(path?: string): string;
  /** Drain keep-alive sockets and close the listener (idempotent). */
  close(): Promise<void>;
}

/**
 * Route one request URL to a file under `root` (base-path check, query/frag
 * stripping, traversal refusal, `/` → `index.html`). `base` defaults to the
 * Pages base path (`/WebMIDIBoard/`).
 */
export function resolveStaticPath(
  reqUrl: string,
  context: { root: string; base?: string }
): StaticRoute;

/** HTTP request handler: route, record 404s in `context.notFound`, serve. */
export function staticHandler(
  req: SmokeRequest,
  res: SmokeResponse,
  context: SmokeContext
): void;

/**
 * Start the static server on a free `127.0.0.1` port; `base` defaults to the
 * Pages base path.
 */
export function startStaticServer(rootDir: string, base?: string): Promise<SmokeSiteServer>;

// Headless Chrome

/** Chrome flags for the smoke run (headless=new, no sandbox/GPU, dump-dom). */
export function chromeArgs(url: string): string[];

/** `CHROME_BIN` when set, else `google-chrome`. */
export function findChromeBin(env?: Record<string, string | undefined>): string;

/** Resolve with `true` when `bin --version` runs successfully. */
export function hasChrome(bin: string): Promise<boolean>;

/**
 * Run headless Chrome against `url`; resolves with the dumped DOM
 * (`--dump-dom` stdout) or rejects on startup failure / non-zero exit / timeout.
 */
export function runChrome(
  url: string,
  options?: { bin?: string; timeoutMs?: number }
): Promise<string>;

// Assertions

/** The `<title>` content of a dumped document (trimmed), or `null`. */
export function extractTitle(dom: string): string | null;

/**
 * Errors unless the dumped document's root element (default `id="app"`)
 * carries `data-app-ready="true"`.
 */
export function checkReadyMarker(dom: string, rootId?: string): string[];

/** Errors unless the dumped document's `<title>` equals `expectedTitle`. */
export function checkTitle(dom: string, expectedTitle: string): string[];

/** Errors unless the site recorded zero 404s. */
export function checkNotFound(site: { notFound: string[] }): string[];

/** Errors unless `url` responds with `expected` status (default 200). */
export function checkUrl(url: string, expected?: number): Promise<string[]>;

/** Outcome of `runSmokeTest`: every assertion's errors, aggregated. */
export interface SmokeResult {
  ok: boolean;
  errors: string[];
  notFound: string[];
}

/**
 * Run the whole smoke flow with a pluggable `runner(url) → dumped DOM`
 * (headless Chrome in CI; a fake in tests). Never throws.
 */
export function runSmokeTest(options: {
  distDir: string;
  base?: string;
  runner: (url: string) => Promise<string> | string;
}): Promise<SmokeResult>;

/** CLI entry: serve + headless-smoke `dist/` (or `argv[2]`). */
export function main(): Promise<void>;
