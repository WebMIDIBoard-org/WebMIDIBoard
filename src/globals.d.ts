// Build-time globals injected by Vite `define` (vite.config.ts); consumed by
// src/version.ts.
declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;

// The subset of Vite's client environment object the app reads (Vite itself
// is a dev dependency, so the shape is declared here rather than referenced).
// In the dev server `DEV` is `true` and in a production build `false`;
// `src/main.ts` uses it to gate the dev-only mock board (`?mock`) so it is
// tree-shaken out of the shipped page.
interface ImportMetaEnv {
  readonly DEV: boolean;
  readonly PROD: boolean;
  readonly BASE_URL: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
