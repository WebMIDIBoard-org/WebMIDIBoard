# AGENTS.md — Guide for AI/LLM Coding Agents

Instructions for autonomous coding agents (Claude Code, Codex, Copilot, and similar) working in this repository.

## Project

WebMIDIBoard is a browser-based WebMIDI editor for the Kurzweil MIDIBoard: a TypeScript + Vite app with a vanilla-DOM UI, zero runtime dependencies, and a Vitest-only test suite. It edits the user's own device over WebMIDI SysEx and is published as a static site on GitHub Pages — <https://webmidiboard-org.github.io/WebMIDIBoard/> (deployed from `main`); users install nothing. Merging to `main` ships the site.

The repository today contains the distribution infrastructure (toolchain, GitHub Pages build and deploy, production-build validation, headless smoke test) plus a minimal starter entry (`index.html`, `src/main.ts`, `src/version.ts`). The device domain core and editor UI are the intended modules listed in the [repository layout](#repository-layout) section below.

## Hard rules

1. **GPL v3.** Never edit `LICENSE`. It is the full GNU GPL v3 text and this is copyleft: anything added to this repository is GPL v3. If a task implies non-GPL-compatible code or a license change, stop and ask the maintainer.
2. **Zero runtime dependencies.** The only approved dependencies are the dev-only toolchain: Vite, TypeScript, Vitest. No new npm package or third-party GitHub Action without explicit maintainer approval; CI sticks to the official `actions/*` set. `markdownlint-cli2` runs via `npx`, not as a project dependency.
3. **Pages-safe code.** The app is served from the `/WebMIDIBoard/` base on GitHub Pages:
   - build asset URLs from `import.meta.env.BASE_URL` or relative paths — never absolute `/...` URLs;
   - make no network requests at runtime — the production build embeds a CSP meta tag with `connect-src 'none'`; no external CDNs, fonts, or analytics;
   - name every browser storage key with `siteStorageKey()` from `src/site-storage-key.ts`; wrap browser storage access (localStorage, IndexedDB) in try/catch; the app must work with storage unavailable;
   - keep `data-app-ready="true"` on the `#app` root element after init — the CI smoke test asserts on it.

## MIDI testing reality

WebMIDI SysEx does not work from `localhost` or `file://` — only from a secure HTTPS origin. So:

- all MIDI behavior is tested in-repo against the `FakeTransport` (intended `src/transport` module) and captured replay logs — never against a real device in unit tests or CI;
- `npm run dev` on localhost is for UI development without MIDI; live SysEx behavior is verified only on a deployed site — team members use the test site at <https://webmidiboard-org.github.io/WebMIDIBoard-dev/>, automatically updated from each `dev` commit by the **Update dev site** workflow and built by the **Deploy dev preview** workflow in `WebMIDIBoard-org/WebMIDIBoard-dev`; it is the live editor and writes to real hardware, so back up the device before testing there;

## Commands

| Task | Command |
| --- | --- |
| Install dependencies | `npm install` |
| Dev server (localhost) | `npm run dev` |
| Production build | `npm run build` |
| Validate the production build for GitHub Pages (base path, CSP meta, asset URLs) | `npm run check:dist` |
| Preview the production build | `npm run preview` |
| Typecheck (`tsc --noEmit`) | `npm run typecheck` |
| Run tests (`vitest run`) | `npm run test` |
| Test watch mode | `npm run test:watch` |
| Smoke test the built site in headless Chrome | `node tools/smoke-site.mjs` (needs `dist/` and a Chrome binary; `CHROME_BIN` overrides it) |
| Lint all Markdown (must pass before committing) | `npx markdownlint-cli2 "**/*.md"` |
| Lint workflow files (if you touch `.github/workflows/`) | `actionlint` (CI runs it; install locally via Homebrew) |

CI (`.github/workflows/ci.yml`) runs the Markdown lint, actionlint, typecheck, tests, build, `check:dist`, and the headless smoke test. `.github/workflows/pages.yml` does the same for this repository on `refs/heads/main` (push or manual dispatch from `main`), then deploys `dist/` to the Pages site; other branches and any other copy of this repository build nothing.

## Repository layout

### Existing

| Path | Purpose |
| --- | --- |
| `src/main.ts` | Entry: chooses the real or development mock transport and starts the app. |
| `src/ui/app.ts`, `src/ui/shell.ts` | Top bar, sidebar, hash routes, connection-status helpers and unload guard; the Connect split button creates or closes offline images, and status distinguishes an offline image from a connected or lost device session. |
| `src/ui/pages/`, `src/ui/components/` | One module per editor page; shared DOM, field and dialog builders, a shared segmented control and download helper, header-level page actions, shared Master/bin save and discard, Save-as-new Setup/List flows, numeric/note-name split entry, the enlarged split keyboard, browser rows selectable from any cell with a keyboard-accessible number button, and the Diagnostic page: a terminal log over Codec, Writes or Both verification checks with guarded master recovery. |
| `src/ui/piano-roll/` | Piano roll (see `third-party/piano-roll/`), 40px grid columns, editable Arp note sequences with text-free hover previews, note-yellow edge insertion markers, immediate click-to-velocity editing with quick second-press deletion, fixed-color slider fill and velocity-aware text contrast, and arpeggio preview engine. |
| `src/ui/backup-restore.ts` | Imported offline image, full backup, guarded restore and recovery controls; image creation and closing live in the top-bar Connect split button. |
| `src/styles/` | Design tokens and layered CSS. Component rules use tokens only; scripts never set `element.style`. |
| `src/import-export.ts` | Validated full-memory, record SysEx and Arpeggiator Standard MIDI import/export, destination mapping, and memory-image merge helpers. |
| `src/ui/import-export.ts` | Import panel: one drop zone, file detection and a write destination table; record imports update an open offline image or are staged into the guarded restore flow. |
| `src/ui/export-panel.ts` | Export panel: a full backup in `.json`, `.syx` or `.bin`, or a checklist of records of any mix exported in one `.syx`, or Arpeggiator lists in a `.mid` file. |
| `src/sysex/` | MIDIBoard SysEx framing: nibble packing, `NVRCSUM` checksum, read/write/Ack builders, write planner, message reassembler, safe-region constants. |
| `src/backup-formats.ts` | Validated import/export for raw binary, SysEx and versioned JSON full-memory backups. |
| `src/transport/` | WebMIDI access (`WebMidiTransport`) with selectable SysEx Unit ID, scripted `MockTransport`, session log + wire tap + replay, per-browser port and unit-ID memory. |
| `src/verification/` | Source-derived record probes, guarded master checks and recovery, backup preparation, acknowledged writes, and report runner. |
| `src/sync/` | Setup-memory sync: chunked full `readAll()`, bounded `readRange()`, record-targeted preflight/write/read-back, and `DeviceSession` (`connect`/`refresh`/`close`, raw 8192 bytes and decoded memory view). |
| `src/model/` | Typed device-memory models and schema-based range validation. |
| `src/codec/` | Setup, Master, Instrument and list record codecs plus full-memory codecs that preserve original bytes, create a synthetic starter image, and validate Setup relationships. |
| `src/validation/` | Cross-field Setup validation and contextual edit checks. |
| `src/schema/` | Shared parameter descriptors and Setup, Instrument, Master and list fields, and logical destination conversions. |
| `src/ui/diagnostics/capture/` | Shared controller (gated editor saves, undo/redo entries naming changed parameters, verification and recovery state) and hardware capture page: connect, read all with progress + hex view, `.bin`/`.syx`/`.json`/`.log` downloads, optional read-×3 stability check; the scripted mock board behind `?mock`. |
| `src/version.ts` | Build-stamped `APP_VERSION` / `APP_COMMIT` and the page version footer. |
| `src/globals.d.ts`, `src/node-shims.d.ts` | Ambient declarations keeping the toolchain free of `@types/node`. |
| `index.html` | SPA shell: `#app` root, self-contained favicon, build-injected CSP meta tag. |
| `tools/check-dist.mjs` | Production-build validator: Pages base path, CSP meta, absolute-URL refusal. |
| `tools/smoke-site.mjs` | Headless-Chrome smoke runner for the built site. |
| `docs/memory-layout.md` | Normative device memory layout and encodings — the source of truth for device facts. |
| `docs/editing-capabilities.md` | What the device can do on its own panel: the design guidance for the editor. |
| `test/` | Vitest suites: the toolchain (`smoke`, `version`, `csp`, `check-dist`, `check-docs`, `smoke-site`) plus one suite per `src/` module. |

### Intended

Do not assume these modules exist:

- `src/memory` — device memory map · `src/cache` — local mirror of device memory · `src/ui` — the editor pages (`src/ui/diagnostics/` already contains the shared capture controller and page).

### Root

`README.md` (newcomer entry point) · `CONTRIBUTING.md` (human workflow) · `CLAUDE.md` (pointer to this file — keep it a pointer) · `CHANGELOG.md` (Keep a Changelog) · `LICENSE`, `CODE_OF_CONDUCT.md`, `SECURITY.md` · `.github/` (issue and PR templates, CI and Pages workflows) · `tsconfig.json`, `vite.config.ts`, `package.json` (`private`, ESM).

## Device and evidence conventions

- Device facts carry a source tag: `hw` (observed on a real unit), `src` (Kurzweil firmware source), `doc` (published documentation). Precedence: **`hw` > `src` > `doc`** — when sources disagree, the higher one wins.
- `docs/memory-layout.md` is the normative device layout; application code must follow it. When hardware or firmware shows the doc wrong, fix the doc in the same change and add a `Discrepancy:` note in the section concerned.
- The Kurzweil firmware lives in the separate read-only reference repository `seanrutsch/MIDIBoard_Source`: mine it with `grep -n` and line ranges (never whole files), and never modify or commit from it.

## Hardware safety

Use the [hardware capture guide](docs/hardware-validation.md) for live checks and results.
Run offline checks first.
Only mark observations from a real unit as `hw`.

Do not assume access to a MIDIBOARD unit — the maintainer has one, agents generally do not. When a unit is attached and being exercised:

- never write to the device without first taking a full backup and validating it;
- offline editor saves must update only the local image; the generated starter image is synthetic and is not hardware-verified;
- discard editor drafts whenever opening or closing an offline workspace; never carry drafts between images or the device;
- restrict test writes to selected scratch records and the guarded master test or recovery flow;
- stop and report on any unexpected device reply — do not retry blindly;
- finish a pending device recovery on the site where it started — recovery state is saved per site, so the test site and the production site do not share it;
- Device memory and diagnostic traces may be included in reports, tests and documentation.

## Workflow

- Work from `dev` on a `work/...` branch and open a pull request into `dev`, which is squash-merged; never commit or push directly to `main` or `dev`.
- `main` is release-only: a release is a `dev` → `main` pull request opened and merged by the release team with a merge commit, never squash. For releases, open the dev to main PR and stop. A release team member merges it. Never use --admin. Update the version and `CHANGELOG.md` in `dev` first, then tag after the site deploys. Urgent fixes also go through `dev`.
- Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, ...) with one purpose per commit, kept small and reviewable; content, doc fixes, and `CHANGELOG.md` updates go in separate commits.
- Update `README.md`, `CONTRIBUTING.md`, this file, and `CHANGELOG.md` (`[Unreleased]`) together whenever commands or behavior change.
- Done = the checks pass: `npm run typecheck`, `npm test`, `npx markdownlint-cli2 "**/*.md"` (and `actionlint` if workflow files were touched); PR bodies use plain Markdown — no raw angle-bracket tags.
- Do not commit secrets, credentials, or personal data (real device names, user settings). Real device dumps and logs may be committed after checking that they contain none of those.

## Verification reports

Ask the maintainer for the specific downloaded report path when it is not
provided. Review it with `npm run review:verification -- <path-to-report.json>`.
Keep each uniquely named report and any associated recovery receipt. Include
failure traces in reports. Review failures and limitations before updating
evidence tags. Match the recorded backup filenames when reviewing recovery.
See [the report guide](docs/hardware-verification/README.md).

Guarded verification uses 256-byte full-image reads; malformed replies must still stop the run.

Master recovery requires the same isolated unit and its saved backup. Pending
write and recovery state is isolated by selected MIDI port pair and saved unit
ID. The diagnostic refuses recovery when unrelated memory differs. Keep recovery
receipts with reports.
