import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// The approved dev dependencies (Vite, TypeScript, Vitest) do not include
// `@types/node` (it is an optional peer dependency and stays uninstalled), so
// the minimal shape of the one Node global this file uses is declared locally.
// Do not rely on this from app code in src/ (browser-only).
declare const process: { env: Record<string, string | undefined> };

// The deployed app is a GitHub Pages project site —
// `https://seanrutsch.github.io/WebMIDIBoard/` — so production builds must emit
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
  server: {
    host: 'localhost',
  },
}));
