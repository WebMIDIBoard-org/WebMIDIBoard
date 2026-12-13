// Application identity, baked in at build time by Vite `define`
// (vite.config.ts): the package version from `package.json`, and the
// `APP_COMMIT` environment variable set at deploy time (`dev` for local
// builds). The deployed site is a static GitHub Pages build with no way to
// update it in place, so the running page reports these in a footer to
// identify the exact build a user is on.
export const APP_VERSION = __APP_VERSION__;
export const APP_COMMIT = __APP_COMMIT__;

/**
 * Footer text identifying the running build: the package version and the
 * short commit the build was made from — the first seven characters of a
 * full SHA, or the value as-is when it is shorter (e.g. `dev` for local
 * builds).
 */
export function versionFooterText(): string {
  const shortCommit = APP_COMMIT.length > 7 ? APP_COMMIT.slice(0, 7) : APP_COMMIT;
  return `WebMIDIBoard ${APP_VERSION} (${shortCommit})`;
}
