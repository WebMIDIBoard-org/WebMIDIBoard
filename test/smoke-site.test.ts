import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  checkNotFound,
  checkReadyMarker,
  checkTitle,
  chromeArgs,
  findChromeBin,
  resolveStaticPath,
  runSmokeTest,
  startStaticServer,
} from '../tools/smoke-site.mjs';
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
      const file = sampleTree({ 'index.html': indexHtml, 'assets/example.js': 'example' });
      const route = resolveStaticPath('/WebMIDIBoard/assets/example.js', { root: file });
      expect(route.status).toBe(200);
      expect(route.file).toBe(join(file, 'assets/example.js'));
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
      const route = resolveStaticPath('/other/example.js', context);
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
      const outside = await fetch(site.url('/other/example.js'));
      expect(outside.status).toBe(404);
    });

    it('records every 404 in the ledger, in order, and nothing else', async () => {
      const site = await serveTree(siteFiles);
      await fetch(site.url(`${DEFAULT_BASE}`)); // 200 — not recorded
      await fetch(site.url(`${DEFAULT_BASE}nope.js`));
      await fetch(site.url('/other/example.js'));
      await fetch(site.url(`${DEFAULT_BASE}assets/index-abc123.js`)); // 200 — not recorded
      expect(site.notFound).toEqual([`${DEFAULT_BASE}nope.js`, '/other/example.js']);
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

  describe('headless Chrome plumbing', () => {
    it('builds the spec-mandated flag list', () => {
      expect(chromeArgs('http://127.0.0.1:8080/WebMIDIBoard/')).toEqual([
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--virtual-time-budget=5000',
        '--dump-dom',
        'http://127.0.0.1:8080/WebMIDIBoard/',
      ]);
    });

    it('resolves the Chrome binary from CHROME_BIN, else google-chrome', () => {
      expect(findChromeBin({})).toBe('google-chrome');
      expect(findChromeBin({ CHROME_BIN: '/opt/chrome/chrome' })).toBe('/opt/chrome/chrome');
    });
  });

  describe('assertions (fake runner)', () => {
    const readyDom = [
      '<!doctype html>',
      '<html lang="en">',
      '  <head><title>WebMIDIBoard</title></head>',
      '  <body>',
      '    <div id="app" data-app-ready="true">WebMIDIBoard — editor under construction</div>',
      '  </body>',
      '</html>',
    ].join('\n');

    describe('checkReadyMarker', () => {
      it('accepts a root element carrying data-app-ready="true"', () => {
        expect(checkReadyMarker(readyDom)).toEqual([]);
      });

      it('accepts single-quoted attributes', () => {
        const dom = `<div id='app' data-app-ready='true'></div>`;
        expect(checkReadyMarker(dom)).toEqual([]);
      });

      it('rejects a root element without the marker', () => {
        const dom = readyDom.replace(' data-app-ready="true"', '');
        const errors = checkReadyMarker(dom);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('data-app-ready');
      });

      it('rejects a document with no root element at all', () => {
        const dom = '<html><body><p>nothing</p></body></html>';
        const errors = checkReadyMarker(dom);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('not found');
      });

      it('ignores the marker on non-root elements', () => {
        const dom = '<body><span data-app-ready="true"></span><div id="app">x</div></body>';
        expect(checkReadyMarker(dom).length).toBe(1);
      });
    });

    describe('checkTitle', () => {
      it('accepts a matching title (whitespace-insensitive)', () => {
        const dom = readyDom.replace('<title>WebMIDIBoard</title>', '<title>  WebMIDIBoard </title>');
        expect(checkTitle(dom, 'WebMIDIBoard')).toEqual([]);
      });

      it('rejects a mismatched title', () => {
        const errors = checkTitle(readyDom, 'Something Else');
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('Something Else');
        expect(errors[0]).toContain('WebMIDIBoard');
      });

      it('rejects a document without a title', () => {
        expect(checkTitle('<html><body></body></html>', 'WebMIDIBoard').length).toBe(1);
      });
    });

    describe('checkNotFound', () => {
      it('accepts an empty ledger', () => {
        expect(checkNotFound({ notFound: [] })).toEqual([]);
      });

      it('lists every 404', () => {
        const errors = checkNotFound({ notFound: ['/WebMIDIBoard/a.js', '/WebMIDIBoard/b.css'] });
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('2 request(s)');
        expect(errors[0]).toContain('/WebMIDIBoard/a.js');
      });
    });


  });

  describe('runSmokeTest (fake runner)', () => {
    /**
     * The dumped DOM the "browser" would produce: the marker (set by
     * src/main.ts after init) plus the site title, mirroring index.html.
     */
    function readyDomFor(pageUrl: string): string {
      return [
        '<!doctype html>',
        '<html lang="en">',
        '  <head><title>WebMIDIBoard</title></head>',
        '  <body>',
        '    <div id="app" data-app-ready="true">WebMIDIBoard — editor under construction</div>',
        `    <script type="module" src="${DEFAULT_BASE}assets/index-abc123.js"></script>`,
        `    <link rel="page-url" href="${pageUrl}">`,
        '  </body>',
        '</html>',
      ].join('\n');
    }

    const pageUrls: string[] = [];

    /** Fake browser: records the page URL it was pointed at. */
    function fakeRunner(dom: string) {
      return async (pageUrl: string) => {
        pageUrls.push(pageUrl);
        return dom;
      };
    }

    it('passes a healthy build with zero 404s', async () => {
      const site = await serveTree(siteFiles);
      const result = await runSmokeTest({
        distDir: sampleTreeDirOf(site),
        base: site.base,
        runner: async (pageUrl: string) => {
          // Emulate the module-script request the real browser makes.
          const asset = await fetch(new URL('assets/index-abc123.js', pageUrl).toString());
          if (asset.status !== 200) throw new Error(`asset fetch failed: ${asset.status}`);
          return readyDomFor(pageUrl);
        },
      });
      expect(result.ok).toBe(true);
      expect(result.errors).toEqual([]);
      expect(result.notFound).toEqual([]);
    });

    it('checks the published diagnostic route when requested', async () => {
      const site = await serveTree(siteFiles);
      const result = await runSmokeTest({
        distDir: sampleTreeDirOf(site), verifyNavigation: true,
        runner: (url) => url.endsWith('#/diagnostics')
          ? '<div id="app" data-app-ready="true" data-route="diagnostics">Download verification report</div>'
          : '<title>WebMIDIBoard</title><div id="app" data-app-ready="true"><a href="#/diagnostics">Hardware verification</a></div>',
      });
      expect(result.ok).toBe(true);
      const broken = await runSmokeTest({
        distDir: sampleTreeDirOf(site), verifyNavigation: true,
        runner: () => '<div id="app" data-app-ready="true"></div>',
      });
      expect(broken.errors.join(' ')).toContain('Hardware verification route');
    });

    it('reports a missing data-app-ready marker', async () => {
      const site = await serveTree(siteFiles);
      const dom = readyDomFor('ignored').replace(' data-app-ready="true"', '');
      const result = await runSmokeTest({
        distDir: sampleTreeDirOf(site),
        runner: fakeRunner(dom),
      });
      expect(result.ok).toBe(false);
      expect(result.errors.join('\n')).toContain('data-app-ready');
      // The runner was pointed at the site's root URL under the base path.
      const pageUrl = pageUrls[pageUrls.length - 1];
      expect(pageUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+/);
      expect(pageUrl.endsWith(DEFAULT_BASE)).toBe(true);
    });

    it('reports a title mismatch', async () => {
      const site = await serveTree(siteFiles);
      const dom = readyDomFor('ignored').replace('<title>WebMIDIBoard</title>', '<title>Drifted</title>');
      const result = await runSmokeTest({
        distDir: sampleTreeDirOf(site),
        runner: fakeRunner(dom),
      });
      expect(result.ok).toBe(false);
      expect(result.errors.join('\n')).toContain('Drifted');
    });

    it('fails on any 404 the browser requests', async () => {
      const site = await serveTree(siteFiles);
      const result = await runSmokeTest({
        distDir: sampleTreeDirOf(site),
        runner: async (pageUrl: string) => {
          const asset = await fetch(new URL('assets/missing-asset.js', pageUrl).toString());
          if (asset.status !== 200) throw new Error(`asset fetch failed: ${asset.status}`);
          return readyDomFor(pageUrl);
        },
      });
      expect(result.ok).toBe(false);
      expect(result.notFound).toEqual([`${DEFAULT_BASE}assets/missing-asset.js`]);
      expect(result.errors.join('\n')).toContain('404');
    });

    it('fails when the browser run itself fails', async () => {
      const site = await serveTree(siteFiles);
      const result = await runSmokeTest({
        distDir: sampleTreeDirOf(site),
        runner: async () => {
          throw new Error('boom');
        },
      });
      expect(result.ok).toBe(false);
      expect(result.errors.join('\n')).toContain('browser run failed');
    });

    it('fails without a built index.html', async () => {
      const dir = sampleTree({ 'assets/index-abc123.js': 'console.log(1);\n' });
      const result = await runSmokeTest({
        distDir: dir,
        runner: fakeRunner(readyDomFor('ignored')),
      });
      expect(result.ok).toBe(false);
      expect(result.errors.join('\n')).toContain('npm run build');
    });
  });
});

/**
 * `serveTree` builds its own sample dir; this returns a fresh dir holding the
 * same `siteFiles` contents so `runSmokeTest` (which serves `distDir` itself)
 * gets an identical tree. (Both dirs are cleaned up in `afterEach`.)
 */
function sampleTreeDirOf(site: SmokeSiteServer): string {
  return sampleTree(siteFiles);
}
