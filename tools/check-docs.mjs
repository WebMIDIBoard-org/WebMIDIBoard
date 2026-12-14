#!/usr/bin/env node
/**
 * Documentation link checker (plain Node.js ESM, zero dependencies).
 *
 * Runs from the repository root and fails (exit 1) when either:
 *
 *   1. A **relative** Markdown link points to a file that does not exist.
 *      External URLs (`http:`, `https:`, `mailto:`, ...) and in-page anchors
 *      (`#…`) are skipped, as are links inside fenced code blocks or inline code
 *      spans (those are examples, not navigation).
 *   2. An `npm run <script>` mention names a script that is not defined in
 *      `package.json`.
 *
 * File scope: relative links are checked in Markdown files; `npm run` mentions
 * are checked in Markdown and CI workflow (YAML) files. Application and test
 * source (`.ts`/`.js`/`.mjs`) is not script-scanned, because the same phrase
 * appears there in test fixtures and example strings and would be a false
 * positive. Markdown lint (markdownlint) and workflow lint (actionlint) run as
 * separate CI jobs; this tool only checks documentation links and script
 * references.
 *
 * Every check is an exported function so the test suite
 * (`test/check-docs.test.ts`) can drive it against sample inputs without walking
 * the real repository.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Directory containing this file (`tools/`); the repo root is its parent. */
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(MODULE_DIR, '..');

/** Directories never walked: dependency trees, VCS, build output, local backups. */
const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'backups']);

/** Extensions checked for relative links. */
const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown']);
/**
 * Extensions whose `npm run <script>` mentions are checked: documentation and CI
 * workflows only (source/test code is excluded — see the module header).
 */
const SCRIPT_SCAN_EXTENSIONS = new Set(['.md', '.markdown', '.yml', '.yaml']);

/** A URL scheme (e.g. `https:`, `mailto:`) marks a link as external. */
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** A Markdown inline reference: `[text](target)`. The target holds no `(` or `)`. */
const INLINE_LINK = /\[[^\]]*\]\(([^()]*)\)/g;

/** An opening or closing fenced code block delimiter. */
const FENCE = /^\s*(`{3,}|~{3,})/;

/** An inline code span (single backticks). */
const INLINE_CODE = /`[^`]*`/g;

/**
 * Trim a link target: strip an optional `<…>` wrapper and any trailing link title,
 * returning the first whitespace-delimited token.
 */
function normalizeTarget(raw) {
  let target = String(raw).trim();
  if (target.startsWith('<') && target.includes('>')) {
    target = target.slice(1, target.indexOf('>')).trim();
  }
  return target.split(/\s+/)[0].trim();
}

/**
 * Classify a raw link target.
 *   `empty` — no path after normalization (a pure `#anchor`).
 *   `external` — has a URL scheme (http:, https:, mailto:, …).
 *   `anchor` — starts with `#`.
 *   `relative` — a path that must resolve to a file.
 */
export function classifyLinkTarget(target) {
  const t = normalizeTarget(target);
  if (t === '') return 'empty';
  if (URL_SCHEME.test(t)) return 'external';
  if (t.startsWith('#')) return 'anchor';
  return 'relative';
}

/**
 * Extract the relative link targets from a piece of Markdown, skipping fenced code
 * blocks and inline code spans. Each result is `{ line, target }` where `target` is
 * the path portion (any `#anchor` suffix removed) and `line` is 1-indexed.
 */
export function extractRelativeLinks(content) {
  const links = [];
  const lines = String(content).split(/\r?\n/);
  let inFence = false;
  lines.forEach((rawLine, index) => {
    if (FENCE.test(rawLine)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const line = rawLine.replace(INLINE_CODE, '');
    for (const match of line.matchAll(INLINE_LINK)) {
      const kind = classifyLinkTarget(match[1]);
      if (kind !== 'relative') continue;
      const path = normalizeTarget(match[1]).split('#')[0];
      if (path !== '') links.push({ line: index + 1, target: path });
    }
  });
  return links;
}

/**
 * Extract the `<script>` name from every `npm run <script>` mention in `text`.
 * Flags between `run` and the script (e.g. `npm run -s dev`) are skipped; a bare
 * `npm <script>` (no `run`) is not a mention and is ignored. Duplicates are kept
 * (dedup happens where errors are reported).
 */
export function extractNpmScripts(text) {
  const names = [];
  for (const match of String(text).matchAll(/npm\s+run\b/g)) {
    let i = match.index + match[0].length;
    for (;;) {
      while (i < text.length && /\s/.test(text[i])) i++;
      const flag = text
        .slice(i)
        .match(/^--[A-Za-z][A-Za-z0-9-]*|^-{1,2}[A-Za-z]/);
      if (flag) {
        i += flag[0].length;
        continue;
      }
      break;
    }
    const token = text.slice(i).match(/^[A-Za-z0-9:_][A-Za-z0-9:_-]*/);
    if (token) names.push(token[0]);
  }
  return names;
}

/**
 * Report the links in `links` whose resolved path does not exist. `baseDir` is the
 * directory the links are relative to and `exists(path)` is an injectable
 * predicate (so tests can fake the filesystem). Returns human-readable messages.
 */
export function checkLinks(links, baseDir, exists) {
  const errors = [];
  for (const { line, target } of links) {
    if (!exists(resolve(baseDir, target))) {
      errors.push(`line ${line}: relative link to "${target}" does not exist`);
    }
  }
  return errors;
}

/**
 * Report the `npm run` script names in `mentions` that are not defined in `scripts`.
 * Deduplicated, in first-seen order.
 */
export function checkScriptMentions(mentions, scripts) {
  const valid = new Set(scripts);
  const seen = new Set();
  const errors = [];
  for (const name of mentions) {
    if (!valid.has(name) && !seen.has(name)) {
      seen.add(name);
      errors.push(`"npm run ${name}" references a script not defined in package.json`);
    }
  }
  return errors;
}

/** The names of every script defined in `<rootDir>/package.json`. */
export function readPackageScripts(rootDir) {
  const raw = readFileSync(join(rootDir, 'package.json'), 'utf8');
  const pkg = JSON.parse(raw);
  return Object.keys(pkg.scripts ?? {});
}

/**
 * Check a single file. Markdown files are link-checked; markdown and YAML files
 * are script-checked. Returns `{ file, errors }` where `file` is the path relative
 * to `rootDir` and `errors` are human-readable messages.
 */
export function checkFile(filePath, options = {}) {
  const {
    rootDir = REPO_ROOT,
    exists = existsSync,
    scripts = [],
  } = options;
  const content = readFileSync(filePath, 'utf8');
  const baseDir = dirname(filePath);
  const errors = [];
  const ext = extname(filePath).toLowerCase();
  if (MARKDOWN_EXTENSIONS.has(ext)) {
    errors.push(...checkLinks(extractRelativeLinks(content), baseDir, exists));
  }
  if (SCRIPT_SCAN_EXTENSIONS.has(ext)) {
    errors.push(...checkScriptMentions(extractNpmScripts(content), scripts));
  }
  return { file: relative(rootDir, filePath), errors };
}

/**
 * Sorted relative paths of every file under `dir` that this tool inspects, skipping
 * `IGNORED_DIRS`.
 */
export function walkFiles(dir) {
  const out = [];
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      out.push(...walkFiles(path));
    } else if (entry.isFile()) {
      out.push(path);
    }
  }
  return out.sort();
}

/**
 * Check the whole repository. By default reads the scripts from `<rootDir>/package.json`
 * and uses the real filesystem; both are injectable for tests. Returns
 * `{ ok, files, errors }` where `errors` is `{ file, message }` pairs.
 */
export function checkRepo(rootDir = REPO_ROOT, options = {}) {
  const exists = options.exists ?? existsSync;
  const scripts = options.scripts ?? readPackageScripts(rootDir);
  const files = walkFiles(rootDir).filter((path) => {
    const ext = extname(path).toLowerCase();
    return MARKDOWN_EXTENSIONS.has(ext) || SCRIPT_SCAN_EXTENSIONS.has(ext);
  });
  const errors = files
    .map((path) => checkFile(path, { rootDir, exists, scripts }))
    .flatMap(({ file, errors: fileErrors }) =>
      fileErrors.map((message) => ({ file, message })),
    );
  return { ok: errors.length === 0, files: files.length, errors };
}

/** CLI entry: check the repository root and exit 1 on any problem. */
export function main() {
  const { ok, files, errors } = checkRepo(REPO_ROOT);
  for (const { file, message } of errors) {
    console.error(`${file}: ${message}`);
  }
  if (!ok) {
    console.error(
      `\ncheck-docs: ${errors.length} problem(s) across ${files} file(s).`,
    );
    process.exit(1);
  }
  console.log(
    `check-docs: ${files} file(s) checked, no broken links or missing scripts.`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
