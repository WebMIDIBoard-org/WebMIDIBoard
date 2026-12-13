// Application identity, baked in at build time by Vite `define`
// (vite.config.ts): the package version from `package.json`, and the
// `APP_COMMIT` environment variable set at deploy time (`dev` for local
// builds). The deployed site is a static GitHub Pages build with no way to
// update it in place, so the running page reports these to identify the exact
// build a user is on.
export const APP_VERSION = __APP_VERSION__;
export const APP_COMMIT = __APP_COMMIT__;
