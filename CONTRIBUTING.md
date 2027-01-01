# Contributing to WebMIDIBoard

WebMIDIBoard is a browser-based WebMIDI editor for the Kurzweil MIDIBOARD: a TypeScript + Vite app with a vanilla-DOM UI, zero runtime dependencies, and a Vitest test suite. It is published as a static site on [GitHub Pages](https://webmidiboard-org.github.io/WebMIDIBoard/) — end users install nothing, they just open the site.

The read-only Setup, Instrument, and List browsers show compact column headings
and let users select a record by clicking anywhere in its row.
The Master Parameters and Lists pages keep their active editing controls in the
page header. Master Parameters shares its Save changes and Discard changes
actions between global parameters and bin banks. Save-as-new actions for Setups
and Lists select an unreferenced destination and confirm before replacing its contents.
Undo/Redo history dropdown entries identify the category, record, and changed
parameter names without values, making targets easier to identify before
applying a batch. Mixed imports use a stable category and record order.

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

Parameter schema tests compare field ranges and offsets with the layout data
and check independent storage examples, including split Instrument mode and map
flags. Destination tests cover logical CC offsets and special values.
Setup tempo boundaries are also covered.
WebMIDI transport tests cover wildcard and selected-unit probes, while port
memory tests verify the selected unit ID persists alongside the port pair.
App-shell tests cover the Connect dropdown, offline-image creation and closing,
status indicator, and the Connect/Disconnect label before and after a confirmed
connection, including the available recovery action after device loss. Import /
Export tests also assert that offline-image creation and closing stay out of
that page.
Record and full-memory codec tests cover record lengths, stored bytes, round
trips, bin-bank assignments, checksum handling and unchanged-byte preservation.
Offline editor tests create a checksummed starter image, save each editor model
without a MIDI connection, verify no device writes are sent, and cover offline
record imports, bin editing, list-type creation and draft resets when switching
between identical device/offline images. The generated starter is synthetic
and has not been verified on hardware. UI-page regressions cover post-undo
Setup item changes, pending-write Refresh protection, list replacement
confirmations, header action placement, Save-as-new destinations, stale
Master/bin drafts, shared Master/bin save and discard actions, and failure
status tones.
Piano-roll tests cover 40-pixel columns, pointer and mouse hover previews,
opaque edge insertion markers, velocity-label contrast, keyboard focus without
a full-row outline, immediate click-to-velocity editing and deletion on a quick
second press in the velocity input, without hardware.
Backup format tests cover raw binary, SysEx and versioned JSON round trips,
including malformed, truncated, checksum-invalid and unsupported v2 input.
Import/export tests cover record-addressed SysEx, destination remapping,
oversized-list handling, full-memory exports and Arpeggiator Standard MIDI
round trips; these checks remain offline and do not require hardware.
Setup codec tests also cover rejection of invalid item relationships and splits.
Split keyboard tests cover the 20% display enlargement, white-label clearance,
and numeric, sharp, and enharmonic note-name entry at the supported MIDI
boundaries.
Model tests also cover parameter boundaries, banked references and memory shapes.
Cross-field tests cover Setup edits and incomplete deletion context.
Editor controller tests also cover staged writes, explicit apply/discard, and
undo/redo against the mock board without hardware.
Targeted-sync tests verify record-only refreshes and preflight/read-back writes
while preserving unrelated live changes.
The diagnostic catalog remains separate.

The test suite runs with Vitest and **needs no hardware and no MIDI device**. All device-facing behavior is tested through a `FakeTransport` (an in-process stand-in for the WebMIDI transport) and captured replay fixtures, never against a real unit — in unit tests or in CI. `npm test` runs the whole suite once; `npm run test:watch` re-runs it on change.

### Hardware testing

Run source-derived checks and the fake-transport tests first. WebMIDI SysEx
works only from a deployed HTTPS site, so physical behavior is checked on the
[test site](https://webmidiboard-org.github.io/WebMIDIBoard-dev/), which the
**Deploy dev preview** workflow in the
[WebMIDIBoard-dev](https://github.com/WebMIDIBoard-org/WebMIDIBoard-dev)
repository builds from the current `dev` tip.

The test site is the live editor, so it writes to real hardware. Back up the
device before testing there, and finish a pending device recovery on the site
where it started: recovery state is saved per site, so a recovery begun on one
site is not visible from the other.

For physical behavior, follow the [hardware capture guide](docs/hardware-validation.md).
It includes automated record and master verification, guarded recovery and the report location.
Verification uses 256-byte reads and still rejects malformed replies.
Write eligibility and pending recovery are tracked per selected MIDI port pair
and saved unit ID; preserve that connection and matching backup for recovery.
After a hardware run, retain the uniquely named download and use
`npm run review:verification -- <path-to-report.json>` to check that report.
See the [report guide](docs/hardware-verification/README.md) for agent handoff.
Include diagnostic traces with failed hardware reports. Real device dumps and
logs may be committed after checking that they contain no secrets,
credentials, or personal data.

## Deployment

Production ships from `main`. The [Deploy to GitHub Pages](.github/workflows/pages.yml) workflow runs on every push to `main`: it typechecks and runs the test suite, builds the site with the commit stamp, validates the build (`check:dist`), smoke tests it in headless Chrome, and then deploys `dist/` to <https://webmidiboard-org.github.io/WebMIDIBoard/>.

Releases are pull requests from `dev` to `main`, opened and merged only by the release team, always with a merge commit — never squash. For releases, open the dev to main PR and stop. A release team member merges it. Never use --admin. Update the version and `CHANGELOG.md` in `dev` first, then create the tag after the site deploys. Urgent fixes also go through `dev`.

Every push to `dev` automatically updates the [test site](https://webmidiboard-org.github.io/WebMIDIBoard-dev/): the **Update dev site** workflow records the new commit, then the **Deploy dev preview** workflow in the [WebMIDIBoard-dev](https://github.com/WebMIDIBoard-org/WebMIDIBoard-dev) repository builds it. Team members can also force a rebuild manually.

To re-run the deployment manually, use the **Run workflow** button on the workflow's page in the repository's **Actions** tab.

One-time setup (maintainer): the repository's **Settings → Pages → Source** must be set to **GitHub Actions**; until it is, the deploy job cannot publish, even though builds succeed.

## Conventions

### Branches

- `dev` is the working branch and `main` is the release branch. Never push directly to either — changes land only through pull requests.
- Fork the repository and work from `dev`. Open a pull request into `dev` from a feature branch with a descriptive name (maintainer branches use the `work/<short-description>` form; `fix/...` and `feat/...` are equally fine); for a small change you may open it straight from your fork. Pull requests into `dev` are squash-merged.

### Commits

We follow [Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<optional scope>): <short imperative summary>
```

Types in use: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `ci`. Keep one purpose per commit: content, documentation fixes, and `CHANGELOG.md` updates are separate commits.

### Pull requests

Open a pull request against `dev` using the [pull request template](.github/PULL_REQUEST_TEMPLATE.md), and reference related issues with `Closes #<number>`. Before opening (or force-pushing) a pull request, it should:

- [ ] pass `npm run typecheck`
- [ ] pass `npm test`
- [ ] pass `npx markdownlint-cli2 "**/*.md"` (and `actionlint` if you touched `.github/workflows/`)
- [ ] include a `CHANGELOG.md` entry under `[Unreleased]` for any user-visible change
- [ ] update [README.md](README.md), this file, and [AGENTS.md](AGENTS.md) together if a command or behavior changed
- [ ] contain no secrets, credentials, or personal data (a real device dump or log that has none of those may be committed)

Keep pull requests focused on a single change where possible, and respond to review feedback promptly.

## License

WebMIDIBoard is licensed under the [GNU General Public License v3](LICENSE). This is a copyleft license: anything you add to this repository becomes part of the project under the same GPL v3 terms, so contributed code must be GPL v3 compatible. Do not edit `LICENSE`; if a change would require a different license, open an issue and talk to the maintainer first.

## Security issues

Do not open public issues for security vulnerabilities. See [SECURITY.md](SECURITY.md).
