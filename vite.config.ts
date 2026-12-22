import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import type { HtmlTagDescriptor, Plugin } from 'vite';

// The approved dev dependencies (Vite, TypeScript, Vitest) do not include
// `@types/node` (it is an optional peer dependency and stays uninstalled), so
// the minimal shape of the one Node global this file uses is declared locally.
// Do not rely on this from app code in src/ (browser-only).
declare const process: { env: Record<string, string | undefined> };

// The deployed app is a GitHub Pages project site —
// `https://webmidiboard-org.github.io/WebMIDIBoard/` — so production builds must emit
// base-relative asset URLs. Vite runs `vite build` and `vite preview` in
// production mode and `vite dev` in development mode, so `mode` is the
// serve/build discriminator. `BASE_PATH` overrides the production base for
// non-Pages hosts.
//
// The dev server stays local-only: it binds to the localhost interface.
//
// The package version is read here at config-load time so it can be baked into
// the build (see src/version.ts).
const packageJson = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8')
) as { version: string };

export default defineConfig(({ mode }) => ({
  base: mode === 'production' ? process.env.BASE_PATH ?? '/WebMIDIBoard/' : '/',
  define: {
    // Baked into src/version.ts. APP_COMMIT is set at deploy time (by the
    // Pages deploy workflow) so the running page can identify the exact build;
    // local builds report `dev`.
    __APP_VERSION__: JSON.stringify(packageJson.version),
    __APP_COMMIT__: JSON.stringify(process.env.APP_COMMIT ?? 'dev'),
  },
  plugins: [cspPlugin()],
  server: {
    host: 'localhost',
  },
}));

/**
 * Production Content-Security-Policy for the deployed app page (index.html).
 * `connect-src 'none'` enforces the zero-network design; the `unsafe-inline`
 * style allowance covers inline style attributes in the UI. Files in `public/`
 * (e.g. check.html) are copied to `dist/` verbatim, so only index.html gets
 * the meta.
 */
export const CSP_META_CONTENT = [
  "default-src 'self'",
  "connect-src 'none'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/**
 * Injects the CSP meta into the built index.html. Build-only: the dev server
 * needs websockets for HMR, so dev is unaffected.
 */
export function cspPlugin(): Plugin {
  return {
    name: 'webmidiboard:csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler: (): HtmlTagDescriptor[] => [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP_META_CONTENT },
          injectTo: 'head-prepend',
        },
      ],
    },
  };
}
