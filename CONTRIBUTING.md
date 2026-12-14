# Contributing to WebMIDIBoard

WebMIDIBoard is a browser-based WebMIDI editor for the Kurzweil MIDIBOARD: a TypeScript + Vite app with a vanilla-DOM UI, zero runtime dependencies, and a Vitest test suite. It is published as a static site on [GitHub Pages](https://seanrutsch.github.io/WebMIDIBoard/) — end users install nothing, they just open the site.

If you are an AI/LLM coding agent, read [AGENTS.md](AGENTS.md) before making any changes.

## Ways to contribute

- **Report a bug** — use the [bug report template](.github/ISSUE_TEMPLATE/bug_report.yml) and include your browser, OS, and MIDI device setup.
- **Request a feature** — use the [feature request template](.github/ISSUE_TEMPLATE/feature_request.yml).
- **Open a pull request** — for fixes, small improvements, or documentation. See the Conventions section below.
- **Help triage** — confirm or comment on existing issues, especially those labeled `good first issue`.

## Prerequisites

You only need to install anything if you are working on the repository itself. People who just use the app need nothing: they open the [GitHub Pages site](https://seanrutsch.github.io/WebMIDIBoard/) in a current browser.

For development:

- **Node.js 22.12 or newer** — a current LTS release is a safe choice.
- **npm** — ships with Node.
- Optional: a Chromium-based browser (Chrome or Edge) if you want to run the headless site smoke test locally (see below).

## Setup and scripts

```sh
npm install
```

installs the development toolchain — Vite, TypeScript, and Vitest, the project's only dependencies (`package.json` is `private` and the app has no runtime dependencies).

The useful scripts:

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server on `localhost`, for UI work. WebMIDI SysEx does not work on `localhost`, so no MIDI is available here — see the Testing section below. |
| `npm run typecheck` | TypeScript typecheck (`tsc --noEmit`). |
| `npm test` | Run the Vitest suite once. |
| `npm run test:watch` | Run Vitest in watch mode. |
| `npm run build` | Production build into `dist/`. |
| `npm run check:dist` | Validate the production build for GitHub Pages: `/WebMIDIBoard/` base path, CSP meta tag, and asset URLs. |
| `npm run preview` | Serve `dist/` locally (under the `/WebMIDIBoard/` base) to preview the production build. |

CI (`.github/workflows/ci.yml`) runs all of these checks — Markdown and workflow lint, typecheck, the Vitest suite, and a build + `check:dist` + headless smoke test — so keep them green before opening a pull request. To run the same checks locally:

```sh
npx markdownlint-cli2 "**/*.md"        # Markdown lint (no project dependency; configuration in .markdownlint.json)
actionlint                            # workflow lint, if you touched .github/workflows/ (install via Homebrew)
npm run typecheck                     # TypeScript typecheck
npm test                              # Vitest suite
npm run build && npm run check:dist   # production build + GitHub Pages validation
node tools/smoke-site.mjs             # headless Chrome smoke of dist/ (needs a Chrome binary; CHROME_BIN overrides the lookup)
```
