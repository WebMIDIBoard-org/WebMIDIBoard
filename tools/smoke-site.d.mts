/**
 * Type declarations for `./smoke-site.mjs` (plain Node.js ESM, no type
 * metadata). Mirrors the runtime exports so `test/smoke-site.test.ts` can
 * import them without a runtime dependency on Node's own typings.
 */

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
  /** Drain keep-alive sockets and close the listener. */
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

/** CLI entry: serve `dist/` (or `argv[2]`) and report the 404 ledger. */
export function main(): Promise<void>;
