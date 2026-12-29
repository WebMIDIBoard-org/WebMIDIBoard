#!/usr/bin/env node
/**
 * Post-build validator for the GitHub Pages production build (plan step 16).
 *
 * Runs after `npm run build` and fails (exit 1) if `dist/` is not ready to be
 * deployed to https://webmidiboard-org.github.io/WebMIDIBoard/:
 *
 *   1. `dist/index.html` exists (otherwise the site is 404/403 on Pages).
 *   2. Every asset URL in `dist/index.html` starts with the base path
 *      (`/WebMIDIBoard/` by default, `BASE_PATH` env to override).
 *   3. `dist/index.html` carries the production Content-Security-Policy meta
 *      with exactly the expected policy (decoded after Vite's HTML escaping).
 *   4. No built HTML/JS/CSS references an http(s):// host other than the
 *      www.w3.org namespace string (the app must run with zero network access).
 *
 * Plain Node.js ESM, zero dependencies. Every check is an exported function so
 * the test suite (`test/check-dist.test.ts`) can drive them against sample
 * trees without running a build.
 */
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Base path of the GitHub Pages deployment: https://webmidiboard-org.github.io/WebMIDIBoard/ */
export const DEFAULT_BASE = '/WebMIDIBoard/';

/**
 * The exact production CSP, byte-for-byte identical to `CSP_META_CONTENT` in
 * `vite.config.ts` (the unit test asserts the two are equal so they cannot
 * drift). Injected as `<meta http-equiv="Content-Security-Policy">` by the
 * build plugin; enforced by the browser on the deployed app page.
 */
export const EXPECTED_CSP =
  "default-src 'self'; connect-src 'none'; img-src 'self' data:; " +
  "style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'";

/** `www.w3.org` is the only allowed external host (XML/SVG namespace strings). */
const ALLOWED_EXTERNAL_HOSTS = new Set(['www.w3.org']);

/**
 * Exact navigation links the app may contain. They are only followed when the
 * user clicks them; the CSP still blocks every runtime request.
 */
const ALLOWED_LINK_PREFIXES = [
  'https://github.com/WebMIDIBoard-org/WebMIDIBoard',
  'https://github.com/yukulele/piano-roll',
];

/**
 * Normalize a base path: strip trailing slashes, guarantee a leading `/`.
 * `normalizeBase('/WebMIDIBoard')` -> `/WebMIDIBoard/`.
 */
export function normalizeBase(base) {
  const trimmed = String(base ?? DEFAULT_BASE).replace(/\/+$/, '');
  return trimmed.startsWith('/') ? `${trimmed}/` : `/${trimmed}/`;
}

/**
 * The base path this build was (or will be) deployed under: the `BASE_PATH`
 * env var when set (e.g. in a future deploy step), else the Pages default.
 */
export function expectedBasePath(env = process.env) {
  const raw = env.BASE_PATH;
  return raw != null && raw !== '' ? normalizeBase(raw) : DEFAULT_BASE;
}

/**
 * Extract the values of every `src` and `href` attribute from a document.
 * Handles single- and double-quoted attributes; order of appearance is kept.
 */
export function extractAssetUrls(html) {
  const urls = [];
  const re = /\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  for (const match of html.matchAll(re)) {
    urls.push(match[1] ?? match[2]);
  }
  return urls;
}

/**
 * Decode the HTML entities Vite emits inside attribute values (single quotes
 * become `&#39;`) before byte-comparing a policy string. `&amp;` is decoded
 * last so already-encoded entities are not decoded twice.
 */
export function decodeAttributeEntities(value) {
  return value
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Check that `html` contains the production CSP meta with exactly
 * `EXPECTED_CSP` (after entity decoding). Returns an error list (empty = ok).
 */
export function checkCspMeta(html) {
  const tag = /<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/i.exec(html);
  if (!tag) {
    return ['index.html is missing the production Content-Security-Policy meta tag'];
  }
  const content = /content\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag[0]);
  if (!content) {
    return [`CSP meta tag has no content attribute: ${tag[0]}`];
  }
  const found = decodeAttributeEntities(content[2] ?? content[3]);
  if (found !== EXPECTED_CSP) {
    return [
      'CSP policy in index.html does not match the expected policy.',
      `      expected: ${EXPECTED_CSP}`,
      `      found:    ${found}`,
    ];
  }
  return [];
}

/**
 * Check that every asset URL in `html` starts with `base` (the deployment
 * base path, trailing slash included). `data:` and `blob:` URLs are exempt;
 * root-absolute URLs outside the base, protocol-relative URLs, and http(s)
 * URLs are all errors. Returns an error list (empty = ok).
 */
export function checkAssetUrls(html, base = DEFAULT_BASE) {
  const normalized = normalizeBase(base);
  const errors = [];
  for (const url of extractAssetUrls(html)) {
    if (/^(?:data|blob):/i.test(url)) continue;
    if (/^https?:\/\//i.test(url) || url.startsWith('//')) {
      errors.push(`index.html references an external origin, not base-relative to ${normalized}: ${url}`);
    } else if (url.startsWith('/')) {
      if (!url.startsWith(normalized)) {
        errors.push(`index.html asset URL does not start with the base path ${normalized}: ${url}`);
      }
    } else {
      errors.push(
        `index.html asset URL is relative, not base-absolute to ${normalized} (the deployed page must not depend on its URL depth): ${url}`,
      );
    }
  }
  return errors;
}

/**
 * Collect the distinct lowercase hostnames of every http(s) URL in `source`,
 * excluding the allowed namespace hosts (www.w3.org). Sorted, de-duplicated.
 */
export function findExternalHosts(source) {
  const hosts = new Set();
  const re = /https?:\/\/([^/\s"'`<>)\\?#]+)/gi;
  const scanned = ALLOWED_LINK_PREFIXES.reduce(
    (text, prefix) => text.replace(new RegExp(prefix.replace(/[.]/g, '\\.') + '(?![A-Za-z0-9_.-])', 'g'), ''),
    source,
  );
  for (const match of scanned.matchAll(re)) {
    const host = match[1].split('@').pop().split(':')[0].toLowerCase().replace(/\.+$/, '');
    if (!ALLOWED_EXTERNAL_HOSTS.has(host)) hosts.add(host);
  }
  return [...hosts].sort();
}

/**
 * Recursively list every file under `dir` as sorted relative paths
 * (forward slashes, no leading `./`).
 */
export function walkFiles(dir) {
  const out = [];
  const walk = (current, rel) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(join(current, entry.name), relPath);
      else if (entry.isFile()) out.push(relPath);
    }
  };
  walk(dir, '');
  return out.sort();
}

/**
 * Validate a whole `dist/` tree: presence of `index.html`, its asset URLs
 * against `base`, its CSP meta, and external-host references in every built
 * HTML/JS/CSS file. Returns `{ ok, errors }`.
 */
export function checkDistTree(distDir, base = expectedBasePath()) {
  const normalized = normalizeBase(base);
  const indexPath = join(distDir, 'index.html');
  if (!existsSync(indexPath) || !statSync(indexPath).isFile()) {
    return {
      ok: false,
      errors: [`missing index.html in ${distDir} — run \`npm run build\` first (a Pages deployment without index.html 404s)`],
    };
  }

  const indexHtml = readFileSync(indexPath, 'utf8');
  const errors = [...checkAssetUrls(indexHtml, normalized), ...checkCspMeta(indexHtml)];

  for (const rel of walkFiles(distDir)) {
    const ext = rel.toLowerCase().includes('.') ? rel.toLowerCase().split('.').pop() : '';
    if (!['html', 'htm', 'js', 'mjs', 'css'].includes(ext)) continue;
    const source = readFileSync(join(distDir, rel), 'utf8');
    for (const host of findExternalHosts(source)) {
      errors.push(`${rel} references an external host (the deployed app must run with zero network access): ${host}`);
    }
  }

  return { ok: errors.length === 0, errors };
}

/** CLI entry: validate `dist/` (or the dir given as argv[2]) and exit 1 on failure. */
export function main() {
  const distDir = process.argv[2] ?? join(process.cwd(), 'dist');
  const base = expectedBasePath(process.env);
  const { ok, errors } = checkDistTree(distDir, base);
  if (ok) {
    console.log(`check-dist: OK — ${distDir} is Pages-ready (base ${base}).`);
    return;
  }
  console.error(`check-dist: ${distDir} is not Pages-ready (base ${base}, ${errors.length} problem${errors.length === 1 ? '' : 's'}):`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

// Direct-execution guard: run `main()` only when this file was launched by
// `node tools/check-dist.mjs` (or the `check:dist` script), never when it is
// imported by the test suite.
const importedFrom = process.argv[1] ? realpathSync(process.argv[1]) : null;
if (importedFrom === realpathSync(fileURLToPath(import.meta.url))) {
  main();
}
