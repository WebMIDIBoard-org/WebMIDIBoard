# Contributing to WebMIDIBoard

WebMIDIBoard is a browser-based WebMIDI editor for the Kurzweil MIDIBOARD: a TypeScript + Vite app with a vanilla-DOM UI, zero runtime dependencies, and a Vitest test suite. It is published as a static site on [GitHub Pages](https://webmidiboard-org.github.io/WebMIDIBoard/) — end users install nothing, they just open the site.

If you are an AI/LLM coding agent, read [AGENTS.md](AGENTS.md) before making any changes.

## Ways to contribute

- **Report a bug** — use the [bug report template](.github/ISSUE_TEMPLATE/bug_report.yml) and include your browser, OS, and MIDI device setup.
- **Request a feature** — use the [feature request template](.github/ISSUE_TEMPLATE/feature_request.yml).
- **Open a pull request** — for fixes, small improvements, or documentation. See [Conventions](#conventions) below.
- **Help triage** — confirm or comment on existing issues, especially those labeled `good first issue`.

## Prerequisites

You only need to install anything if you are working on the repository itself. People who just use the app need nothing: they open the [GitHub Pages site](https://webmidiboard-org.github.io/WebMIDIBoard/) in a current browser.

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

## Testing

The test suite runs with Vitest and **needs no hardware and no MIDI device**. All device-facing behavior is tested through a `FakeTransport` (an in-process stand-in for the WebMIDI transport) and captured replay fixtures, never against a real unit — in unit tests or in CI. `npm test` runs the whole suite once; `npm run test:watch` re-runs it on change.

### Hardware testing

WebMIDI SysEx only works from a secure HTTPS origin, so any testing with a real unit happens **on the deployed site, after your changes merge to `main`** — not from `npm run dev` on `localhost`, and not from a local file.

Before you plug anything in:

1. Open the deployed site and run the capability probe: <https://webmidiboard-org.github.io/WebMIDIBoard/check.html> (runbook: [`docs/testing/origin-check.md`](docs/testing/origin-check.md)) — it confirms that your browser and origin support WebMIDI SysEx and local storage.
2. **Back up the unit's full memory first, and validate that backup before writing anything.**
3. Direct any test writes at the scratch item only — never overwrite setups or other user data you care about.
4. Treat the unit's contents as personal data: never paste them into issues, pull requests, or commits.

Recorded hardware sessions (what was run against a real unit and what came back) are kept under `docs/hardware-sessions/` in this repository. The same safety rules are spelled out in [AGENTS.md](AGENTS.md#hardware-safety).

## Deployment

Merging to `main` is what ships the site. The [Deploy to GitHub Pages](.github/workflows/pages.yml) workflow runs on every push to `main`: it typechecks and runs the test suite, builds the site with the commit stamp, validates the build (`check:dist`), smoke tests it in headless Chrome, and then deploys `dist/` to <https://webmidiboard-org.github.io/WebMIDIBoard/>.

To re-run the deployment manually, use the **Run workflow** button on the workflow's page in the repository's **Actions** tab.

One-time setup (maintainer): the repository's **Settings → Pages → Source** must be set to **GitHub Actions**; until it is, the deploy job cannot publish, even though builds succeed.

## Conventions

### Branches

- Never push directly to `main` — a merge deploys the site.
- Create a branch from `main` with a descriptive name. Maintainer branches use the `work/<short-description>` form; `fix/...` and `feat/...` are equally fine from a fork.

### Commits

We follow [Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<optional scope>): <short imperative summary>
```

Types in use: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `ci`. Keep one purpose per commit: content, documentation fixes, and `CHANGELOG.md` updates are separate commits.

### Pull requests

Open a pull request against `main` using the [pull request template](.github/PULL_REQUEST_TEMPLATE.md), and reference related issues with `Closes #<number>`. Before opening (or force-pushing) a pull request, it should:

- [ ] pass `npm run typecheck`
- [ ] pass `npm test`
- [ ] pass `npx markdownlint-cli2 "**/*.md"` (and `actionlint` if you touched `.github/workflows/`)
- [ ] include a `CHANGELOG.md` entry under `[Unreleased]` for any user-visible change
- [ ] update [README.md](README.md), this file, and [AGENTS.md](AGENTS.md) together if a command or behavior changed
- [ ] contain no secrets or personal data, including any real device memory or settings

Keep pull requests focused on a single change where possible, and respond to review feedback promptly.

## License

WebMIDIBoard is licensed under the [GNU General Public License v3](LICENSE). This is a copyleft license: anything you add to this repository becomes part of the project under the same GPL v3 terms, so contributed code must be GPL v3 compatible. Do not edit `LICENSE`; if a change would require a different license, open an issue and talk to the maintainer first.

## Security issues

Do not open public issues for security vulnerabilities. See [SECURITY.md](SECURITY.md).
