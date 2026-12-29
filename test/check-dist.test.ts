import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { CSP_META_CONTENT } from '../vite.config';
import {
  checkAssetUrls,
  checkCspMeta,
  checkDistTree,
  DEFAULT_BASE,
  decodeAttributeEntities,
  EXPECTED_CSP,
  expectedBasePath,
  extractAssetUrls,
  findExternalHosts,
  normalizeBase,
  walkFiles,
} from '../tools/check-dist.mjs';

/**
 * Build a sample `dist/` tree under a fresh temp dir and register it for
 * cleanup. Keys are relative paths, values are file contents.
 */
function sampleTree(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'webmidiboard-check-dist-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  createdDirs.push(dir);
  return dir;
}

const createdDirs: string[] = [];
afterEach(() => {
  for (const dir of createdDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * Render the CSP meta the way Vite does: tag descriptors are HTML-escaped in
 * the serialized document, so single quotes appear as `&#39;`.
 */
function cspMeta(content: string): string {
  return `<meta http-equiv="Content-Security-Policy" content="${content.replaceAll("'", '&#39;')}">`;
}

function indexHtml(options: { jsUrl?: string; csp?: string | null; stylesheetUrl?: string } = {}): string {
  const jsUrl = options.jsUrl ?? `${DEFAULT_BASE}assets/index-abc123.js`;
  const stylesheetUrl = options.stylesheetUrl ?? `${DEFAULT_BASE}assets/index-def456.css`;
  const meta = options.csp === null ? '' : `    ${cspMeta(options.csp ?? EXPECTED_CSP)}\n`;
  return [
    '<!doctype html>',
    '<html lang="en">',
    '  <head>',
    '    <meta charset="UTF-8" />',
    `    <link rel="stylesheet" href="${stylesheetUrl}">`,
    meta,
    '    <title>WebMIDIBoard</title>',
    '  </head>',
    '  <body>',
    '    <div id="app"></div>',
    `    <script type="module" crossorigin src="${jsUrl}"></script>`,
    '  </body>',
    '</html>',
    '',
  ].join('\n');
}

const goodJs = `console.log("WebMIDIBoard");\n`;
const w3orgJs = `var NS = "http://www.w3.org/2000/svg";\n`;
const externalJs = `fetch("https://cdn.example.com/loader.js");\n`;

describe('tools/check-dist.mjs', () => {
  describe('base path', () => {
    it('defaults to the Pages base path', () => {
      expect(DEFAULT_BASE).toBe('/WebMIDIBoard/');
      expect(expectedBasePath({})).toBe('/WebMIDIBoard/');
      expect(expectedBasePath({ BASE_PATH: '' })).toBe('/WebMIDIBoard/');
    });

    it('respects the BASE_PATH env var and normalizes slashes', () => {
      expect(expectedBasePath({ BASE_PATH: '/custom' })).toBe('/custom/');
      expect(expectedBasePath({ BASE_PATH: '/custom/' })).toBe('/custom/');
      expect(expectedBasePath({ BASE_PATH: 'custom' })).toBe('/custom/');
    });

    it('normalizeBase always yields a leading and trailing slash', () => {
      expect(normalizeBase('/WebMIDIBoard')).toBe('/WebMIDIBoard/');
      expect(normalizeBase('/WebMIDIBoard///')).toBe('/WebMIDIBoard/');
      expect(normalizeBase('WebMIDIBoard')).toBe('/WebMIDIBoard/');
      expect(normalizeBase(undefined)).toBe(DEFAULT_BASE);
    });
  });

  describe('extractAssetUrls', () => {
    it('collects src and href values in both quote styles', () => {
      const html = [
        '<link rel="stylesheet" href="/WebMIDIBoard/assets/style.css">',
        `<script type="module" src='/WebMIDIBoard/assets/index.js'></script>`,
        `<img src="data:image/svg+xml,%3Csvg/%3E">`,
        '<a download="x" href="#">jump</a>',
      ].join('\n');
      expect(extractAssetUrls(html)).toEqual([
        '/WebMIDIBoard/assets/style.css',
        '/WebMIDIBoard/assets/index.js',
        'data:image/svg+xml,%3Csvg/%3E',
        '#',
      ]);
    });
  });

  describe('checkAssetUrls', () => {
    it('accepts base-absolute and data: URLs', () => {
      const html = indexHtml();
      expect(checkAssetUrls(html, DEFAULT_BASE)).toEqual([]);
      expect(checkAssetUrls(`<img src="data:image/png;base64,AAA">`, DEFAULT_BASE)).toEqual([]);
    });

    it('rejects root-absolute URLs outside the base', () => {
      const errors = checkAssetUrls(indexHtml({ jsUrl: '/other/assets/index.js' }), DEFAULT_BASE);
      expect(errors.join('\n')).toContain('/other/assets/index.js');
      expect(errors.join('\n')).toContain(DEFAULT_BASE);
    });

    it('rejects protocol-relative and http(s) URLs', () => {
      const errors = checkAssetUrls(indexHtml({ jsUrl: '//cdn.example.com/x.js' }), DEFAULT_BASE);
      expect(errors.join('\n')).toContain('//cdn.example.com/x.js');
    });

    it('rejects plain-relative URLs (the deployed page must not depend on URL depth)', () => {
      const errors = checkAssetUrls(indexHtml({ jsUrl: 'assets/index.js' }), DEFAULT_BASE);
      expect(errors.join('\n')).toContain('assets/index.js');
    });

    it('honors an overridden base', () => {
      const html = indexHtml({ jsUrl: '/custom/assets/index.js', stylesheetUrl: '/custom/assets/style.css' });
      expect(checkAssetUrls(html, '/custom/')).toEqual([]);
      expect(checkAssetUrls(html, DEFAULT_BASE).join('\n')).toContain('/custom/assets/index.js');
    });
  });

  describe('checkCspMeta', () => {
    it('accepts the expected policy, including Vite&#39;s &#39; escaping', () => {
      const escaped = indexHtml(); // cspMeta() renders &#39;
      expect(escaped).toContain('&#39;self&#39;');
      expect(checkCspMeta(escaped)).toEqual([]);
    });

    it('reports a missing CSP meta', () => {
      const errors = checkCspMeta(indexHtml({ csp: null }));
      expect(errors.length).toBe(1);
      expect(errors[0]).toContain('missing');
    });

    it('reports a drifted policy', () => {
      const drifted = indexHtml({ csp: "default-src 'self'; connect-src 'none'" });
      const errors = checkCspMeta(drifted);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.join('\n')).toContain('expected');
      expect(errors.join('\n')).toContain('found');
    });
  });

  describe('findExternalHosts', () => {
    it('excludes the www.w3.org namespace string and reports other hosts', () => {
      const source = [
        'var svg = "http://www.w3.org/2000/svg";',
        'var rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";',
        'fetch("https://cdn.example.com/loader.js");',
        'link("http://api.example.com:8080/v1");',
      ].join('\n');
      expect(findExternalHosts(source)).toEqual(['api.example.com', 'cdn.example.com']);
    });

    it('is case-insensitive about the allowed host and deduplicates', () => {
      const source = 'a = "HTTP://WWW.W3.org/2000/svg"; b = "https://cdn.example.com/1"; c = "https://cdn.example.com/2";';
      expect(findExternalHosts(source)).toEqual(['cdn.example.com']);
    });

    it('finds nothing in clean output', () => {
      expect(findExternalHosts(goodJs)).toEqual([]);
    });
  });

  describe('checkDistTree', () => {
    it('accepts a good build', () => {
      const dir = sampleTree({
        'index.html': indexHtml(),
        'assets/index-abc123.js': goodJs,
        'assets/index-def456.css': 'body { color: red; }',
      });
      const result = checkDistTree(dir);
      expect(result).toEqual({ ok: true, errors: [] });
    });

    it('fails when index.html is missing', () => {
      const dir = sampleTree({ 'assets/index-abc123.js': goodJs });
      const result = checkDistTree(dir);
      expect(result.ok).toBe(false);
      expect(result.errors.join('\n')).toContain('index.html');
    });

    it('fails on asset URLs outside the base', () => {
      const dir = sampleTree({
        'index.html': indexHtml({ jsUrl: '/wrong/assets/index.js' }),
        'assets/index-abc123.js': goodJs,
      });
      const result = checkDistTree(dir);
      expect(result.ok).toBe(false);
      expect(result.errors.join('\n')).toContain('/wrong/assets/index.js');
    });

    it('fails on a missing CSP meta', () => {
      const dir = sampleTree({ 'index.html': indexHtml({ csp: null }), 'assets/index-abc123.js': goodJs });
      const result = checkDistTree(dir);
      expect(result.ok).toBe(false);
      expect(result.errors.join('\n')).toContain('Content-Security-Policy');
    });

    it('fails on a drifted CSP policy', () => {
      const dir = sampleTree({
        'index.html': indexHtml({ csp: "default-src 'self'" }),
        'assets/index-abc123.js': goodJs,
      });
      const result = checkDistTree(dir);
      expect(result.ok).toBe(false);
      expect(result.errors.join('\n')).toContain('expected');
    });

    it('fails when a built file references an external host', () => {
      const dir = sampleTree({
        'index.html': indexHtml(),
        'assets/index-abc123.js': externalJs,
        'assets/index-def456.css': goodJs,
      });
      const result = checkDistTree(dir);
      expect(result.ok).toBe(false);
      expect(result.errors.join('\n')).toContain('cdn.example.com');
    });

    it('allows www.w3.org namespace strings in built files', () => {
      const dir = sampleTree({
        'index.html': indexHtml(),
        'assets/index-abc123.js': w3orgJs,
        'assets/index-def456.css': '/* xmlns="http://www.w3.org/1998/stylesheet" */',
      });
      const result = checkDistTree(dir);
      expect(result).toEqual({ ok: true, errors: [] });
    });

    it('honors a custom base end to end', () => {
      const dir = sampleTree({
        'index.html': indexHtml({ jsUrl: '/custom/assets/index.js', stylesheetUrl: '/custom/assets/style.css' }),
        'assets/index-abc123.js': goodJs,
      });
      expect(checkDistTree(dir, '/custom/')).toEqual({ ok: true, errors: [] });
      expect(checkDistTree(dir, DEFAULT_BASE).ok).toBe(false);
    });
  });

  describe('walkFiles', () => {
    it('lists every file recursively as sorted relative paths', () => {
      const dir = sampleTree({
        'index.html': 'x',
        'assets/b.js': 'x',
        'assets/a.css': 'x',
        'nested/deep/c.txt': 'x',
      });
      expect(walkFiles(dir)).toEqual(['assets/a.css', 'assets/b.js', 'index.html', 'nested/deep/c.txt']);
    });
  });

  describe('drift guard', () => {
    it('EXPECTED_CSP is byte-identical to the vite.config.ts CSP_META_CONTENT', () => {
      expect(EXPECTED_CSP).toBe(CSP_META_CONTENT);
    });
  });
});

describe('allowed navigation links', () => {
  it('permits only the two exact repository links on github.com', async () => {
    const { findExternalHosts } = await import('../tools/check-dist.mjs');
    expect(findExternalHosts('"https://github.com/WebMIDIBoard-org/WebMIDIBoard/blob/main/LICENSE"')).toEqual([]);
    expect(findExternalHosts('"https://github.com/yukulele/piano-roll"')).toEqual([]);
    expect(findExternalHosts('"https://github.com/someone/else"')).toEqual(['github.com']);
    expect(findExternalHosts('"https://github.com/yukulele/piano-roll-evil"')).toEqual(['github.com']);
  });
});
