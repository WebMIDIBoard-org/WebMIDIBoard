/**
 * Type declarations for `./check-dist.mjs` (plain Node.js ESM, no type
 * metadata). Mirrors the runtime exports so `test/check-dist.test.ts` can
 * import them without a runtime dependency on Node's own typings.
 */

/** Base path of the GitHub Pages deployment: `/WebMIDIBoard/`. */
export const DEFAULT_BASE: string;

/** The exact production CSP policy injected into `dist/index.html`. */
export const EXPECTED_CSP: string;

/** Normalize a base path: guarantee leading and trailing slashes. */
export function normalizeBase(base?: string | null): string;

/** The base path for the current build: `BASE_PATH` env when set, else `DEFAULT_BASE`. */
export function expectedBasePath(
  env?: Record<string, string | undefined>
): string;

/** Values of every `src`/`href` attribute in `html`, in order of appearance. */
export function extractAssetUrls(html: string): string[];

/** Decode HTML entities (`&#39;` -> `'`, ...) emitted by Vite in attribute values. */
export function decodeAttributeEntities(value: string): string;

/** Errors for a missing/mismatched production CSP meta in `html` (empty = ok). */
export function checkCspMeta(html: string): string[];

/** Errors for asset URLs in `html` not based on `base` (empty = ok). */
export function checkAssetUrls(html: string, base?: string): string[];

/** Distinct non-allowed (non-www.w3.org) hosts of http(s) URLs in `source`, sorted. */
export function findExternalHosts(source: string): string[];

/** Sorted relative paths of every file under `dir`. */
export function walkFiles(dir: string): string[];

/** Validate a built `dist/` tree; `base` defaults to `expectedBasePath()`. */
export function checkDistTree(
  distDir: string,
  base?: string
): { ok: boolean; errors: string[] };

/** CLI entry: validate `dist/` (or `argv[2]`), exit 1 on failure. */
export function main(): void;
