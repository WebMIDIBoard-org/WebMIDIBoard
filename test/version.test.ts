import { describe, expect, it } from 'vitest';
import { APP_COMMIT, APP_VERSION, versionFooterText } from '../src/version';

// Build identity (plan step 18): Vite `define` (vite.config.ts) bakes the
// `package.json` version and the `APP_COMMIT` environment variable into
// src/version.ts — the Pages deploy workflow sets `APP_COMMIT` to the
// GITHUB_SHA, local builds (and this test) get `dev`.
describe('build identity', () => {
  it('bakes a non-empty version from package.json', () => {
    expect(APP_VERSION.length).toBeGreaterThan(0);
  });

  it('bakes a non-empty commit', () => {
    expect(APP_COMMIT.length).toBeGreaterThan(0);
  });

  it('produces a non-empty footer string containing the version and short commit', () => {
    const text = versionFooterText();
    expect(text.length).toBeGreaterThan(0);
    expect(text).toContain(APP_VERSION);
    expect(text).toContain(APP_COMMIT.slice(0, 7));
  });
});
