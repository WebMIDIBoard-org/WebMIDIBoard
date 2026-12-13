import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { resolveStaticPath, startStaticServer } from '../tools/smoke-site.mjs';
import type { SmokeSiteServer } from '../tools/smoke-site.mjs';
import { DEFAULT_BASE } from '../tools/check-dist.mjs';

const createdDirs: string[] = [];
const openServers: SmokeSiteServer[] = [];

afterEach(async () => {
  for (const server of openServers.splice(0)) await server.close();
  for (const dir of createdDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * Build a sample `dist/` tree under a fresh temp dir and register it for
 * cleanup. Keys are relative paths, values are file contents.
 */
function sampleTree(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'webmidiboard-smoke-site-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  createdDirs.push(dir);
  return dir;
}

async function serveTree(files: Record<string, string>, base?: string): Promise<SmokeSiteServer> {
  const server = await startStaticServer(sampleTree(files), base);
  openServers.push(server);
  return server;
}

const indexHtml = [
  '<!doctype html>',
  '<html lang="en">',
  '  <head><title>WebMIDIBoard</title></head>',
  '  <body>',
  '    <div id="app"></div>',
  `    <script type="module" src="${DEFAULT_BASE}assets/index-abc123.js"></script>`,
  '  </body>',
  '</html>',
  '',
].join('\n');

const siteFiles: Record<string, string> = {
  'index.html': indexHtml,
  'assets/index-abc123.js': 'console.log("WebMIDIBoard");\n',
  'assets/index-def456.css': 'body { color: red; }\n',
  'check.html': '<!doctype html><html><head><title>Check</title></head><body></body></html>',
};

describe('tools/smoke-site.mjs — static server', () => {
  describe('resolveStaticPath', () => {
    const root = '/builds/dist';
    const context = { root };

    it('404s a well-formed path when the file is missing', () => {
      const route = resolveStaticPath('/WebMIDIBoard/index.html', { root: '/nonexistent/dist' });
      expect(route.status).toBe(404);
      expect(route.reason).toContain('no such file');
    });

    it('routes base-absolute file paths', () => {
      const file = sampleTree({ 'index.html': indexHtml, 'check.html': 'check' });
      const route = resolveStaticPath('/WebMIDIBoard/check.html', { root: file });
      expect(route.status).toBe(200);
      expect(route.file).toBe(join(file, 'check.html'));
    });

    it('ignores query strings and fragments', () => {
      const file = sampleTree({ 'index.html': indexHtml });
      expect(resolveStaticPath('/WebMIDIBoard/index.html?v=1', { root: file }).status).toBe(200);
      expect(resolveStaticPath('/WebMIDIBoard/index.html#top', { root: file }).status).toBe(200);
    });

    it('maps directory paths to their index.html', () => {
      const file = sampleTree({ 'assets/index.html': 'asset index' });
      expect(resolveStaticPath('/WebMIDIBoard/assets/', { root: file }).status).toBe(200);
      expect(resolveStaticPath('/WebMIDIBoard/assets/', { root: sampleTree({}) }).status).toBe(404);
    });

    it('refuses paths outside the base path', () => {
      const route = resolveStaticPath('/other/check.html', context);
      expect(route.status).toBe(404);
      expect(route.reason).toContain('outside the base path');
    });

    it('refuses path traversal', () => {
      const file = sampleTree({ 'secret.txt': 'top secret' });
      const route = resolveStaticPath('/WebMIDIBoard/../secret.txt', { root: file });
      expect(route.status).toBe(404);
      expect(route.reason).toContain('traversal');
    });

    it('404s files that do not exist', () => {
      const file = sampleTree({ 'index.html': indexHtml });
      const route = resolveStaticPath('/WebMIDIBoard/nope.js', { root: file });
      expect(route.status).toBe(404);
      expect(route.reason).toContain('no such file');
    });

    it('honors an overridden base', () => {
      const file = sampleTree({ 'index.html': indexHtml });
      expect(resolveStaticPath('/custom/index.html', { root: file, base: '/custom' }).status).toBe(200);
      expect(resolveStaticPath('/WebMIDIBoard/index.html', { root: file, base: '/custom' }).status).toBe(404);
    });
  });

  describe('startStaticServer', () => {
    it('serves the tree under the base path with the right content types', async () => {
      const site = await serveTree(siteFiles);
      expect(site.base).toBe(DEFAULT_BASE);

      const index = await fetch(site.url(`${DEFAULT_BASE}`));
      expect(index.status).toBe(200);
      expect(index.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(await index.text()).toBe(indexHtml);

      const js = await fetch(site.url(`${DEFAULT_BASE}assets/index-abc123.js`));
      expect(js.status).toBe(200);
      expect(js.headers.get('content-type')).toBe('text/javascript; charset=utf-8');

      const css = await fetch(site.url(`${DEFAULT_BASE}assets/index-def456.css`));
      expect(css.status).toBe(200);
      expect(css.headers.get('content-type')).toBe('text/css; charset=utf-8');
    });

    it('returns 404 for missing and outside-base paths', async () => {
      const site = await serveTree(siteFiles);
      const missing = await fetch(site.url(`${DEFAULT_BASE}nope.js`));
      expect(missing.status).toBe(404);
      const outside = await fetch(site.url('/other/check.html'));
      expect(outside.status).toBe(404);
    });

    it('records every 404 in the ledger, in order, and nothing else', async () => {
      const site = await serveTree(siteFiles);
      await fetch(site.url(`${DEFAULT_BASE}`)); // 200 — not recorded
      await fetch(site.url(`${DEFAULT_BASE}nope.js`));
      await fetch(site.url('/other/check.html'));
      await fetch(site.url(`${DEFAULT_BASE}assets/index-abc123.js`)); // 200 — not recorded
      expect(site.notFound).toEqual([`${DEFAULT_BASE}nope.js`, '/other/check.html']);
    });

    it('refuses path traversal through the live server', async () => {
      const site = await serveTree(siteFiles);
      // fetch() normalizes the URL before sending, so the server sees /
      // /secret.txt (outside the base); the raw `..` form is refused by
      // resolveStaticPath itself (covered above).
      const response = await fetch(site.url(`${DEFAULT_BASE}../secret.txt`));
      expect(response.status).toBe(404);
      expect(await response.text()).toContain('outside the base path');
      expect(site.notFound).toEqual(['/secret.txt']);
    });

    it('serves under an overridden base', async () => {
      const site = await serveTree(siteFiles, '/custom');
      expect(site.base).toBe('/custom/');
      const index = await fetch(site.url('/custom/'));
      expect(index.status).toBe(200);
      const outside = await fetch(site.url(`${DEFAULT_BASE}`));
      expect(outside.status).toBe(404);
    });

    it('closes without hanging after keep-alive fetches', async () => {
      const site = await serveTree(siteFiles);
      await fetch(site.url(`${DEFAULT_BASE}nope.js`));
      await expect(site.close()).resolves.toBeUndefined();
    });
  });
});
