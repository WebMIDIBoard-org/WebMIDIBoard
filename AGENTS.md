# AGENTS.md — Guide for AI/LLM Coding Agents

Instructions for autonomous coding agents (Claude Code, Codex, Copilot, and similar) working in this repository.

## Project

WebMIDIBoard is a browser-based WebMIDI editor for the Kurzweil MIDIBoard: a TypeScript + Vite app with a vanilla-DOM UI, zero runtime dependencies, and a Vitest-only test suite. It edits the user's own device over WebMIDI SysEx and is published as a static site on GitHub Pages — <https://seanrutsch.github.io/WebMIDIBoard/> (deployed from `main`); users install nothing. Merging to `main` ships the site.

The repository today contains the distribution infrastructure (toolchain, GitHub Pages build and deploy, production-build validation, headless smoke test) plus a minimal starter entry (`index.html`, `src/main.ts`, `src/version.ts`). The device domain core and editor UI are the intended modules listed in the repository layout section below.

## Hard rules

1. **GPL v3.** Never edit `LICENSE`. It is the full GNU GPL v3 text and this is copyleft: anything added to this repository is GPL v3. If a task implies non-GPL-compatible code or a license change, stop and ask the maintainer.
2. **Zero runtime dependencies.** The only approved dependencies are the dev-only toolchain: Vite, TypeScript, Vitest. No new npm package or third-party GitHub Action without explicit maintainer approval; CI sticks to the official `actions/*` set. `markdownlint-cli2` runs via `npx`, not as a project dependency.
3. **Pages-safe code.** The app is served from the `/WebMIDIBoard/` base on GitHub Pages:
   - build asset URLs from `import.meta.env.BASE_URL` or relative paths — never absolute `/...` URLs;
   - make no network requests at runtime — the production build embeds a CSP meta tag with `connect-src 'none'`; no external CDNs, fonts, or analytics;
   - wrap browser storage access (localStorage, IndexedDB) in try/catch; the app must work with storage unavailable;
   - keep `data-app-ready="true"` on the `#app` root element after init — the CI smoke test asserts on it.

## MIDI testing reality

WebMIDI SysEx does not work from `localhost` or `file://` — only from a secure HTTPS origin. So:

- all MIDI behavior is tested in-repo against the `FakeTransport` (intended `src/transport` module) and captured replay logs — never against a real device in unit tests or CI;
- `npm run dev` on localhost is for UI development without MIDI; live SysEx behavior is verified only on the deployed site, which means merging to `main` first;
- `public/check.html` is a hosted capability probe (runbook: `docs/testing/file-origin-check.md`) that reports what the current browser origin permits — use it to diagnose origin and device issues on the deployed site.
