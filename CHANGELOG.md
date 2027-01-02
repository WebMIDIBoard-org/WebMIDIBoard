# Changelog

All notable changes to WebMIDIBoard will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html) once releases begin.

## [Unreleased]

- Redesign Import/Export as Import and Export cards: one drop zone that
  recognizes full images, records and arpeggiator MIDI files, a write
  destination for full images, and a mixed-record export checklist.
- Redesign Diagnostic around a timestamped terminal log with a Codec, Writes
  or Both selector.
- Record every unsaved parameter change as its own undo/redo step, keep undo
  and redo working across saves, and list each save as a separate `Save` entry
  (#168).
- Reorder bin bank entries by dragging or with arrow buttons, matching the
  Setup items table, and remove row banding (#166).
- Add Instruments and Lists browsers to the Setup Items card, a holding row for
  picks made when all eight slots are full, and double-click to replace an
  item (#171).
- Treat Setup item add, remove and reorder as draft edits, so Save Setup
  becomes available at once and writes items with parameters (#170).
- Add a slider to the SysEx unit ID control on Master Parameters (#172).
- Combine global Master parameter and bin-bank edits under shared Save changes
  and Discard changes actions (#167).
- Include changed parameter names in undo/redo history entries without showing
  their values; mixed imports keep a stable category and record order.
- Add offline memory image creation to the Connect dropdown and use Disconnect
  to close the active image; show its own status and remove the duplicate
  Import/Export actions (#157).
- Move Master Parameters and Lists editing actions into their page headers, add
  Save as new number for Setups and both list editors, and enlarge the Setup
  split keyboard by 20% (#156).
- Condense the Bin banks editor into a narrow card that shows one bank at a
  time and marks unsaved bins and banks.
- Match piano-roll insertion markers to note yellow, open the velocity editor
  immediately on a single click, allow quick second-press note deletion from
  the velocity text box, and keep slider colors fixed.
- Polish the Undo/Redo split buttons with a subtle delimiter and keep the
  cumulative history preview responsive as the pointer moves (#143).
- Compact the split keyboard and piano-roll columns, position split-point inputs beside their labels,
  and accept MIDI numbers or note names for split points (#144).
- Slightly enlarge the split keyboard and move white-key labels clear of black
  keys (#144 follow-up).
- Fix Arp note sequence hover feedback, make insertion-edge markers visible,
  remove the unused C4 row outline and hover note name, and improve note-label
  contrast for darker velocity shades (#145).
- Display Instrument Program number 0 as "None" and accept "0" or "None" in
  the entry box, keeping the slider and input sized like neighboring controls
  (#146).
- Restore 40px piano-roll columns and keep the gold insertion-edge marker fully
  opaque (#145 follow-up).
- Refine the Lists editor: move the type selector below the title, add piano-roll
  hover previews and edge insertion, clarify velocity interactions, and update
  the Arp note sequence layout and velocity colors (#135).
- Highlight the lower split point key as part of the lower region, so a lower
  split of A0 highlights A0 (#138).
- Refine the Setups page: fixed-rate tempo has no slider, performance slider
  entry boxes keep their size, and the Items card shows its add controls and
  shorter instructions at the top (#133).
- Add read-only browser dialogs that list every stored Setup with its
  instrument slots, split ranges and arpeggiator settings (#126), every
  stored Instrument with its channel, regions and control destinations
  (#127), and every stored MIDI and Arp Note List (#136), opened from a
  button in each page's header.
- Use concise Setup, Instrument, and List browser headings and let any browser row
  cell select its record with row-hover feedback; size browser columns to their
  headings and values (#155).
- Align the Program number entry with the other controls on the Instruments
  page and remove the "Used by Setups" listing from that page (#134).
- Upgrade the Undo and Redo toolbar buttons to split buttons with history
  dropdowns, cumulative hover previews, and batch undo/redo (#104).
- Combine the MIDI List and Arp Note List pages into one Lists page (#120).
- Show the piano roll directly for Arp Note Lists and move the slot editor into
  a pop-up (#112).
- Edit MIDI List message bytes in a two-column table (#113).
- Combine the arpeggiator and note shift cards on the Setups page (#118).
- Add an 88-key keyboard split display with draggable split handles (#103).
- Remove the per-bin Select buttons from the bin bank editor (#115).
- Show note names on every piano roll key (#109) and slot numbers above the
  note list roll (#110).
- Shade note bars by velocity and edit velocity on the roll by clicking
  a note (#111).
- Limit the piano rolls to A0–C8.
- Split the arpeggiator tempo control into a tempo source choice (front panel
  source, external source, or fixed rate) followed by the matching control:
  front panel slider or pedal, an external MIDI clock rate of 96–1 cpb, or a
  BPM entry (#105).
- Add a tap tempo button beside the BPM entry for fixed-rate tempos: tap in
  time to set the tempo, with the tap sequence resetting after a short pause
  and the result clamped to 40–999 bpm (#106).
- Keep the Connect button available until the MIDIBoard confirms its connection (#123).
- Replace the starter page with the production editor interface: a top bar with
  MIDI ports, SysEx unit ID, connection status, undo, redo and immediate or
  staged writing; and sidebar pages for Master Parameters and bin banks, Setups,
  Instruments, MIDI Lists, Arp Note Lists and Import/Export.
- Reorder Setup items by drag and drop or arrow buttons (#87).
- Add an arpeggio preview and note-list piano roll, adapted from
  [Piano-roll](https://github.com/yukulele/piano-roll) by Yukulélé (GPL v3 or
  later).
- Refresh individual Setup, Instrument, Master, MIDI List, and Arpeggiator
  Note List records with bounded reads; record saves preflight and verify the
  selected record while writing only changed bytes. Master saves that change
  the unit ID retain full-image preflight and verification.
- Add offline memory editing: open a saved image or create a starter image,
  edit Master, Setup, Instrument, MIDI List, Arpeggiator Note List and bin
  records without a connected device, and export the edited image. Offline
  record imports update the local image; applying one to hardware still uses
  the guarded restore flow with a fresh backup and explicit confirmation.
  Image switches discard editor drafts; unsaved offline changes warn before
  leaving, and a restore attempt invalidates the device image until refreshed.
- Add editor write controls: saves write immediately by default, with an option
  to stage changes for one explicit guarded write. Undo and redo track successful
  editor saves for the session and use the saved record range for immediate
  undo/redo when possible; staged changes can be written or explicitly discarded
  and are protected from refresh/restore/verification overwrites.
- Protect editor drafts from stale stored data: Setup item edits use current
  stored items while retaining only user-edited parameters, Master and bin
  editors warn before overwriting newer values, and record Refresh is disabled
  while device changes are staged. Offline list-type replacements and Save as
  new number now confirm before discarding existing data; failures use error
  styling rather than success styling.
- Add an Import / export screen for full-memory `.bin`/`.syx`/`.json` backups,
  Master, Setup, Instrument, MIDI List and Arpeggiator Note List SysEx records,
  plus Standard MIDI Arpeggiator exports/imports. Setup exports may include
  their assigned Instruments; imports can keep source numbers or map records to
  recommended unused destinations. Oversized lists can be truncated, edited or
  rejected, and mapped imports still require the existing fresh-backup and
  explicit-confirmation restore flow.
- Scope every browser storage key by the deployment base path
  (`siteStorageKey()` in `src/site-storage-key.ts`): production
  (`/WebMIDIBoard/`) keeps its existing key names unchanged, while other
  copies of the site on the same origin — the `WebMIDIBoard-dev` test site —
  get keys suffixed with their base path, so saved state (port selection,
  write gate, pending recovery) can no longer cross between the two sites.
- Publishing flow: contributors fork and pull from `dev`, opening pull
  requests into `dev` (squash-merged); production ships from `main` through
  release-team `dev`-to-`main` pull requests merged with a merge commit. A
  new `WebMIDIBoard-org/WebMIDIBoard-dev` repository builds the current `dev`
  tip on demand to <https://webmidiboard-org.github.io/WebMIDIBoard-dev/> for
  team hardware testing. CI now runs on `dev` as well, the Pages build runs
  only for this repository on `main`, a new Branch policy check rejects pull
  requests into `main` from any branch but this repository's own `dev`, and
  `CODEOWNERS` routes code review to the `maintainers` team and `.github/` to
  the `release` team. Issue forms label new issues `needs-triage`, and blank
  issues are disabled.
- Add a bin editor to the editor page: three banks of ten Setup pickers
  (1–99) mapped from the unit's current memory snapshot (bins are the first
  30 bytes of the $2000 region, holding 0-origin Setup numbers; the unit adds
  1 for display and selection). Per-bin Select on unit sends the bin's Setup
  as a two-byte Program Change (`C0H + channel − 1`, `setup − 1`) into the
  unit's MIDI IN on the channel its receive-Program-Change setting (MP1)
  maps, or channel 1 when MP1 = 99 (all channels), so the unit selects that
  Setup; a send is reported only as sent — the unit sends no reply to a
  Program Change, so the note asks the user to check the unit's display — and
  is recorded in the session log. Save bins writes all 30 bins in one
  ordinary-save gated write with full-image read-back verification; the save
  refuses before a read has produced a snapshot. Refresh discards unsaved
  edits and re-derives the pickers from the most recent full read (a
  snapshot from a previous connection — after a port change, a device loss,
  or a re-probe — is treated as absent, so the editor asks for another Read
  all). Select on unit is locked when MP1 is disabled (0), the unit is not
  ready, or the app is busy; editing and saving stay available whenever a
  snapshot has been read and the unit is connected. The app saves nothing in
  the browser.
- Add a banked Arpeggiator Note List editor (Main/Aux 90–99) with the documented
  engine limits (`00H` unused or `21–6CH` playable) on the 16 note entries,
  per-note 4-bit velocities with even-high/odd-low nibble pairing, most-recent
  velocity, fixed `99` format marker, engine recall preview, and explicit gated saves.
- Add a banked MIDI List editor (Main/Aux 90–99) with a 28-byte hex grid,
  channel-1 status helpers, channel-modifier recall-stream preview (`0` = none,
  `1–16` applied to channel-1 status bytes `80H`–`E0H` while leaving `F0H`
  unchanged), arp-list slot protection (`P2 = 99`), and explicit gated saves.
- Add a Master editor with receive Program Change guidance, explicit saves,
  unit-ID change confirmation, re-probe and pending power-cycle handling, and
  retained recovery image on failed ID-change writes.
- Let users select a specific SysEx Unit ID (`$01`–`$7F`) alongside MIDI input
  and output ports before probing; Any unit retains the `$00` wildcard. Remember
  the selection per site so multiple MIDIBoards on a shared MIDI path can be
  addressed independently.

- Lock the Arpeggiator Note List and MIDI List editors for the whole save
  operation: both list pickers, every input, the channel-1 status helpers
  and the Save and Discard buttons disable while busy, so an edit or a
  discard made mid-write cannot desynchronize what the unit holds from what
  the page then displays.
- Validate the arpeggiator list in the controller save path with the same
  rules the editor uses; a note count (P1) that disagrees with the stored
  notes is rejected before any write is attempted.

- Add banked Instrument selection and descriptor-driven Core, Controller, and
  Buttons and pedals draft editing. Logical MIDI destinations display shared
  labels. Saves use the ordinary-save gate and full-image verification; saving
  to a new unreferenced number is recommended, and overwrites list affected Setups.
- Add a Setup editor with positional item slots, lowest-gap insertion,
  duplicate/full/last-Instrument validation, Lead Instrument and shared-channel
  indicators, split preview, tempo display and explicit parameter saves through
  the ordinary-save write gate.
- Add a keyboard-labelled shell with Editor, Backup & restore and Hardware
  verification routes, shared connection status and busy-route guarding.
  The backup route supports saved-image import, offline export and guarded
  restore entry points without requiring the app to edit a live connection.
  Restores require a saved, validated pre-restore backup and explicit unit
  confirmation; interrupted restores support rollback or retry recovery.
- Add an explicit, confirmation-required full saved-image restore helper.
  Restore images are rejected unless complete and NVRCSUM-valid, and live
  restore writes use a separate reviewed scope with full read-back verification
  and interruption recovery state. Images that change the SysEx unit ID are
  refused, and an interrupted restore can be rolled back or retried.
- Export raw, SysEx and versioned JSON backups, and add validated import parsing
  with explicit checksum, malformed-input and v2.x errors.
- Use 256-byte full-image reads during guarded verification to reduce exposure to short replies.

- Add separately selectable codec and production-write diagnostics, independent
  expected-byte comparisons, boundary or all-sample coverage, phase-specific
  reports, and guarded scratch restoration after known interrupted writes.
- Allow region writes to compare against an evolving, checksum-valid image while
  retaining the original reviewed backup for gate authorization.
- Add a separately gated diagnostic-recovery scope for scratch restoration.
- Keep diagnostic runs recovery-required between writes and across reloads;
  clear the flag only after full-image restoration is verified, and refuse
  hardware runs when the marker cannot be persisted.
- Preserve failed restoration results after follow-up recovery, leave the gate
  usable after a no-write baseline mismatch, and report codec-only failures
  separately from production-write failures.
- Keep failed scratch-image reads failed after recovery, distinguish pre-write
  read failures from read-back failures, and require production-write coverage
  for hardware report sign-off.

- Require a validated, acknowledged full backup and scoped write eligibility
  before live writes; clear recovery-required state only after reviewed,
  active master recovery succeeds.
- Persist write eligibility and recovery state independently for each selected
  MIDI port pair and saved unit ID.
- Require direct region writes to match the reviewed backup against a fresh
  full-memory read before sending data.

- Add validated, acknowledged, read-back-verified Setup-memory region writes
  with chunk progress and no ordinary live UI entry point.

- Add full-memory codecs for all record groups, preserve wheel-mode flags in
  P14/P16 edits, and expose a decoded session view without mutating the raw
  snapshot.

- Reject Instrument P5/P6 combinations that cannot share their mode-send enable
  without silently losing one mode.

- Reject invalid Setup relationships during record encoding.

- Add Setup and Master record codecs that preserve the stored sign of zero note shifts.

- Validate Setup item relationships, deletion context and split ordering.

- Add typed device-memory models and schema-based range validation.

- Define Setup parameter descriptors, including signed note shift and
  piecewise tempo conversion.
- Complete Instrument descriptors and add logical destination conversions.

- Add Instrument channel, program, region, velocity and primary destination descriptors.

- Add shared parameter descriptors and Master and list schemas. Correct the
  generated offsets for all eight arp velocity-pair bytes.

- Give hardware reports, backups and recovery receipts unique filenames, retain
  completed downloads for the page session, and require an explicit report
  path for review.

- Record the passing sampled hardware storage review and verified restoration, with remaining evidence limits.

- Include wire history, error details and comparison bytes in failed verification reports.

- Preserve write and read-back failure details during scratch restoration.

- Ignore an exact MIDI-thru write echo while waiting for the verification acknowledgement.

- Clarify the deployed commit and the limits of the separate master recovery receipt in the hardware verification review.

- Record the failed hardware verification review and distinguish write and read-back timeouts in future reports.

- Add a published hardware verification route with sampled scratch-record checks, restoration and a downloadable report. Extend it to global master settings with guarded ID-change recovery. Physical behavior remains outside automated coverage.

- Verify tempo, destination and shared setup field encodings against source-derived vectors.

- Check assembler-derived record sizes and bank boundaries against the generated layout and offset helper.

- Verify SysEx framing and checksum vectors against the firmware, correct the address and count nibble descriptions, and distinguish invalid nibbles from unpaired ones in dump errors.

- Verify firmware layout boundaries with synthetic vectors and include the pinned firmware revision in generated layout data.

- Remove the unused browser capability page and its test runbook.

- Put hardware capture steps and a short results template in the [hardware capture guide](docs/hardware-validation.md).

### Changed

- Repository moved to the WebMIDIBoard-org organization; site is now at <https://webmidiboard-org.github.io/WebMIDIBoard/>.

### Added

- Generate machine-readable memory layout data and check it in CI with `npm run check:layout-data`.

- Initial open source repository structure: README, contribution guide, code of conduct, security policy, changelog, issue and pull request templates, CI linting, and AI/LLM agent guidance (AGENTS.md).
- `docs/editing-capabilities.md`: complete reference for the Kurzweil MIDIBoard's onboard editing capabilities — memory model, edit modes, all parameter ranges and defaults, runtime semantics, persistence formats (SysEx), and validation rules — as design guidance for scaffolding the web application.
- `docs/memory-layout.md` (Section 1): byte layout of the battery-backed setup memory derived from the v3.0 firmware source (`seanrutsch/MIDIBoard_Source` @ `2989d47`) — 8192-byte region at `$2000`–$3FFF, per-record offsets and sizes (99 × 18-byte setups; 2 × 89 × 32-byte instruments; 2 × 10 × 30-byte MIDI lists incl. the arpeggiator note-list variant; 2 master params), main/auxiliary bank stacking, setup item-reference encoding, intra-record byte layouts, and index → offset formulas with worked examples.
- `docs/memory-layout.md` (Section 2.1): the tempo (P26) value encoding — the `SATEMPO` code byte maps sources 1–14 (codes 0–13) and fixed tempos on a piecewise scale (code 20–80→40–100, 81–155→102–250, 156–205→255–500, 206–254→510–990; code 255 = internal 1000 bpm displayed as 999), with bidirectional conversion rules (round-half-up encode, error-54 rejection of entry 0 and 15–39, reserved codes 14–19) and a verified round-trip table — derived from the v3.0 firmware source (`ECODTPO`/`DCODTPO`, `INPATPO`, `DISATPO`).
- `docs/memory-layout.md` (Section 2.2): the simple setup-parameter encodings — P20 arpeggiator region and P22 latch mode are raw (panel = stored, confirmed from firmware), P21 latch control source is stored 0–3 (panel = stored + 1: right pedal / left pedal / Button 3 / Button 4), and P30 shift-limit option is stored panel − 1 in `SNSSRTG` bits 4–6 (doubled in the arpeggiator's `ARSHFOP` vector index), each with validation ranges, factory cross-checks, and 3-value round-trip rows — derived from the v3.0 firmware source (`SVALGET`/`SVALSTO`/`SVALVAL`, `MVTOSU`/`MVFRSU`).
- `docs/memory-layout.md` (Section 2.3): the MIDI-destination offset encodings — all 15 destination parameters are Instrument parameters (P12 mono pressure, P14–P20 wheel/slider/gas primary & secondary, P22/P26/P30/P34 buttons, P37/P40 piano pedals; Setup has none); storage is verbatim (stored byte = panel value), with the logical ±1 offset applied at send time below 122 (CC N ↔ destination N+1; CC 121 unreachable), Kurzweil-proprietary values 122–128 stored and sent as-is, runtime send paths (`GCCDEST`/`SWTSEND` incl. the special-value table and the ≥$40 one-shot gate), bidirectional conversion pseudo-code, round-trip rows for both families (continuous 0–125 / discrete 0–128), factory cross-checks, and five doc-vs-firmware discrepancy notes — derived from the v3.0 firmware source (`VALG`/`VALS`/`VALV08`/`VALV10`, `MVFRAI`/`MVTOAI`, `GCCDEST`/`SWTSEND`).
- `docs/memory-layout.md` (Section 2.4): the Layout B encoding sweep and consolidated tables — a 22-row routine-examination log (all round-trip paths: Setup/Instrument/Master/List write, read, save, restore; all `done`), per-parameter encoding classifications with 3-value round-trip tables for every Setup P1–P30, Instrument P1–P48, Master MP1/MP2 and MIDI-list / arpeggiator note-list field (each parameter id exactly once in the consolidated set), and a round-trip index tying together every non-identity encoding in the document — plus three range corrections to `docs/editing-capabilities.md` (Setup P29 shift limit 0–88 → 1–88, Instrument wheel/slider/pedal/secondary destination "…122–128" → editor-capped at 125, Instrument P47 fixed velocity 0–127 → 1–127). All verified against the v3.0 firmware source (`seanrutsch/MIDIBoard_Source` @ `2989d47`).
- `docs/memory-layout.md` (Section 3): the dump checksum (`NVRCSUM`) — a single 16-bit rotate-then-add checksum (initial `$0000`; per byte: `rotl16`, add mod $2^16) covering all 8114 used region bytes and stored at offset 8114 (low byte first), with the algorithm as pseudo-code, its position in the SysEx dump, device verification and failure behavior (power-up error 06 / `"CH SM BAD"` → factory-restore prompt), every regeneration point on write, and two worked examples (ten `$FF` bytes → `$FB04`; factory Setup #1 record, `MB_SETUPS.A:FASETUP` → `$801C`) with full intermediate register values — all derived from the v3.0 firmware source (`seanrutsch/MIDIBoard_Source` @ `2989d47`).
- `docs/memory-layout.md` (Section 3.5): v2.x vs v3 dump detection — the SysEx bulk-dump header is identical in both versions, so data length is the sole discriminator (16384 data nibbles / 8192 bytes = v3 → checksum + parse; exactly half, 8192 nibbles / 4096 bytes = v2.x → detected and refused per the final plan decision, no cross-version import; any other count = malformed → refuse, never write), with per-version message lengths (8198 / 16390 bytes on the wire), what differs structurally between a v2.x image and the v3 region, the firmware's in-place `NVRCVRT` conversion sequence (prompt "CONVERT?"; bins untouched, master params ← factory defaults, setup refs+split points carried with the rest filled, lists/instruments remapped and aux groups filled, "KMSI" marker + `NVRCSUM` regenerated), truncated/oversized behavior, and the device power-up recognition path — all derived from the v3.0 firmware source (`seanrutsch/MIDIBoard_Source` @ `2989d47`) with the v2.x stream note cross-referenced to `docs/editing-capabilities.md` §6.4.
- `docs/memory-layout.md` (Section 4.1): SysEx header and message layouts — the common five-byte header (`F0 07 <MP2> 4D <cmd>` … `F7`) with the unit-ID/MP2 matching rules (a zero on either side matches any unit), the Read `06` request and its Write-framed reply (echoed address/count, two nibbles per byte high-first, ~85%-baud pacing), the Write `05` data layout (immediate store, checksum recalc + Ack on EOX for `$20xx`–`$3Fxx`, truncation corner cases), the complete six-byte Ack `F0 07 <MP2> 4D 7F F7` (no negative Ack exists; every received SysEx byte is echoed on MIDI Out), and the error-reply behavior — `40 err` (Memory Protect) is a panel display only, never sent over MIDI; the device's receive gates (MIDI-IN merge flag off after power-up, 30 s byte-gap timeout) and the `MESTATE` state machine — all with hex examples, derived from the v3.0 firmware source (`seanrutsch/MIDIBoard_Source` @ `2989d47`) and cross-referenced to `docs/editing-capabilities.md` §6.2/§6.4 (whose web-app protect guidance was corrected accordingly).
- `docs/memory-layout.md` (Section 4.2): bulk dump message layout + hex examples both ways, full addressing rules, size/timing limits, recommended 512-byte Write chunk (G2-tunable) — all derived from the v3.0 firmware source (`seanrutsch/MIDIBoard_Source` @ `2989d47`) and doc §6.4.
- Development toolchain: `package.json` (ESM, `private`) with npm scripts — `dev`, `build`, `preview` (Vite), `typecheck` (`tsc --noEmit`), `test` (`vitest run`), `test:watch` (Vitest watch mode) — and dev-only dependencies (Vite, TypeScript, Vitest) with a committed `package-lock.json`. No runtime dependencies. Commands documented in AGENTS.md, CONTRIBUTING.md, and README.md; `node_modules` excluded from the markdownlint-cli2 ignore list.
- Toolchain configuration: strict `tsconfig.json` (ES2022 target/lib with the DOM library — WebMIDI types come from the DOM lib, no `@types` package — plus bundler module resolution and `noEmit`), `vite.config.ts` (dev server bound to `localhost`; plain build, no `base` override or deploy config), a minimal `src/main.ts` entry with an `index.html` host page, and a `test/smoke.test.ts` Vitest smoke test. `npm run typecheck`, `npm test`, and `npm run build` now pass, and `npm run dev` serves a placeholder page on `localhost` until the UI lands.
- CI jobs: `.github/workflows/ci.yml` now runs `typecheck` (`npm ci` + `npm run typecheck`, i.e. `tsc --noEmit`) and `test` (`npm ci` + `npm test`, i.e. `vitest run`) on every push and pull request alongside the existing Markdown and actionlint lint jobs, on Node 22 via the official `actions/checkout`/`actions/setup-node` actions only — no deploy job, no new Actions or dependencies.
- Local development and hardware documentation: README gains a "Running locally" section (Node 22.12+/24/26+; `npm install`, `npm run dev`, open the printed `http://localhost:5173` URL in Chromium or Firefox — Safari unsupported; `dist/` must be served via `npm run preview`, never opened via `file://`) and a "Hardware" section (MIDI interface wiring — interface OUT → unit MIDI IN, unit MIDI OUT → interface IN — the browser's SysEx permission prompt, and read-only sessions with the unit's Memory Protect switch ON), with a pointer to `docs/hardware-sessions/`. Browser support is documented as Chromium + Firefox (Safari unsupported). `.gitignore` now excludes `backups/` (local full-memory backups are never committed), and the retired "no application code yet" warning in AGENTS.md is replaced with a note that the WebMIDI transport, domain core, and editor UI land in later phases.
- GitHub Pages-ready production build: `vite.config.ts` now builds with the `/WebMIDIBoard/` base path (overridable with the `BASE_PATH` environment variable) and a build-only plugin injects a production Content-Security-Policy meta tag into the built `index.html` (`default-src 'self'; connect-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'` — the deployed app page runs with zero network access; dev is unaffected). Build-time `APP_VERSION`/`APP_COMMIT` defines land in `src/version.ts`. `npm run check:dist` (`tools/check-dist.mjs`, zero dependencies) validates a production build for Pages deployment — `index.html` present, every asset URL base-path-prefixed, the expected CSP meta, and no external host references other than the `www.w3.org` namespace string — and exits 1 on any violation.
- Headless smoke test of the production build: the app entry sets `data-app-ready="true"` on its root element after initialization (`src/main.ts`), which a real browser — not just a static check — now verifies. `tools/smoke-site.mjs` (zero dependencies) serves a built `dist/` under the deployment base path (`/WebMIDIBoard/`, `BASE_PATH` to override) on a free `127.0.0.1` port via Node's `http` module, runs headless Chrome against it (`google-chrome --headless=new --no-sandbox --disable-gpu --virtual-time-budget=5000 --dump-dom`; `CHROME_BIN` overrides the binary), and fails on a missing ready marker, a document-title mismatch, any recorded 404 for the browser's requests. CI gains a `site` job (`npm ci`, `npm run build`, `npm run check:dist`, `node tools/smoke-site.mjs`) that runs the smoke with the runner's preinstalled Chrome on every push and pull request; a missing Chrome binary fails the job in CI but is a no-op warning locally.
- GitHub Pages deploy workflow: `.github/workflows/pages.yml` publishes the site to `https://seanrutsch.github.io/WebMIDIBoard/` on every push to `main` and on manual dispatch: it typechecks, runs the test suite, builds with the commit SHA baked in, validates the build (`check:dist`) and smoke-tests it in headless Chrome, then deploys `dist/` through the official `actions/configure-pages`/`actions/upload-pages-artifact`/`actions/deploy-pages` actions in the `github-pages` environment (auto-created on first use) — no other Actions or dependencies. The maintainer must set repository Settings → Pages → Source to "GitHub Actions" before the first deploy.
- Build identity footer: the page footer now shows the package version and the short commit the build was made from (baked in at build time; `dev` for local builds), so a user of the deployed site can identify the exact build they have open.
- Documentation index: `docs/README.md` lists the technical documents and their audiences.
- Documentation link checker: a new zero-dependency `tools/check-docs.mjs`, run with `npm run check:docs`, fails on broken relative Markdown links and on `npm run <script>` mentions whose script is missing from `package.json`; a `docs` CI job runs it on every push and pull request, and `test/check-docs.test.ts` covers the checker against sample inputs.
- `src/sysex/` module: pure, device-independent parsing and encoding of the MIDIBoard's Setup-memory SysEx bulk dump — `packNibbles`/`unpackNibbles` (two 4-bit data bytes per memory byte, high nibble first; `unpack` throws on an odd count or a `>15` nibble), the 16-bit rotate-then-add `NVRCSUM` checksum (`computeNvrsum`/`computeNvrsumRange`/`nvrsumMatches`), and `encodeBulkDump`/`decodeBulkDump` which emit and classify the `F0 07 <MP2> 4D 07 … F7` stream by data length — 16384 data bytes → v3 (checksum verified), 8192 → v2.x (returned as a typed `v2x` result for the caller to refuse, never written), otherwise `malformed` — with an `index.ts` barrel. Verified against the worked examples in `docs/memory-layout.md` §3.1/§3.4/§3.5/§4.2.
- `src/sysex/` SysEx message builders and write planner — `buildRead` (the fixed 14-byte Read request: echoed 16-bit address + count, high nibble first; addresses clamped into the safe region `$2000`–`$3FFF` and counts clamped to the region end), `buildWrite` (the 14 + 2N-byte Write: immediate store, Ack on EOX; refuses writes that would cross the region end and non-8-bit data values rather than truncating a destructive write), `parseAck` (the complete six-byte `F0 07 <MP2> 4D 7F F7` — the only reply to a Write; no negative Ack exists, error 40 Memory Protect is a panel display only, so the wire's only failure signal is a missing Ack), and `planWrites` (splits a region write into consecutive Write messages of a configurable chunk size defaulting to the §4.2.4-recommended 512 bytes — 16 messages for the whole 8192-byte region; chunk size is a documented setting, gate-G2 tunable) — reproducing the hex examples in `docs/memory-layout.md` §4.1/§4.2 byte-for-byte, with the shared safe-region constants and clamping in `region.ts`.
- `src/sysex/` SysEx reassembler for incoming messages — new `reassembler.ts` (re-exported from the barrel): `SysexReassembler`, a pure `F0…F7` accumulator that reconstitutes complete SysEx messages however WebMIDI chunks them (time is injected, so nothing in it touches the DOM, the device, or timers). `push(bytes, time?) → Uint8Array[]` returns every message completed within a chunk, in order, each a copy; `sweep(time?) → boolean` lets a caller's own clock expire a stalled half-message (WebMIDI only fires on data arrival); `reset()` drops the in-flight partial; a `pending` getter reports its buffered byte count. Constructor options: `maxSize` (default `MAX_DEVICE_SYSEX_SIZE` = 14 + 2×65,535 = 131,084 — the largest SysEx the device's own protocol can carry, §4.2.3), `timeoutMs` (default `MAX_DEVICE_GAP_MS` = 30 s — the device's own `MAXWAIT` inter-byte gap limit, §4.2.3 — which is also the moment the device displays “Sy Ec t IME” and resets its receiver; `0` disables the timeout), and `now` (injectable clock, default `Date.now`). Real-time bytes `$F8`–`$FF` are skipped wherever they appear — the firmware routes them to a separate queue and transmits them, keeping them out of the SysEx stream (`MB_IOSUBS.A`), and they deliberately do not feed the gap timer, since the device's timer ticks only on the SysEx stream; a second SOX or any non-real-time status byte landing mid-message drops the incomplete half (the firmware inserts an EOX at that point and acts on it, `MB_IOSUBS.A`); and a message that would exceed `maxSize` is aborted, so a runaway stream cannot grow the buffer without bound. Nothing imports it yet — the transport step wires it into the WebMIDI input path. Verified by `test/reassembler.test.ts` (adversarial splits at every byte boundary of a 14-byte Read and a 526-byte Write, one-byte-per-push feeds, concatenated messages, real-time bytes spliced at every position, and oversize/timeout cases) against the `buildRead`/`buildWrite` builders, §4.1, and §6.4.
- `src/transport/` transport module (part 1) — one live connection between the app and a MIDIBoard: the `MidiTransport` interface (raw bytes out via fire-and-forget `send`, *complete SysEx messages* in via `onMessage` — every implementation feeds raw input through `src/sysex`'s reassembler — an explicit state ladder exposed as `state`/`onState`, and an idempotent `close`; every `on*` returns an unsubscribe function), plus two implementations and the port-choice persistence. `MockTransport` is a scripted test double (request → reply exchanges, `sent`/`unmatched` inspection arrays, starts `ready`); `WebMidiTransport` is the real device: the constructor classifies the host (`insecure` on plain-HTTP pages, `unsupported` without `navigator.requestMIDIAccess`, else `idle`), and `connect()` (call it from a user gesture) drives `requesting → denied | awaiting-ports`, treating a grant with SysEx disabled as `denied`. Port selection is the user's — separate, unfiltered input/output pickers (WebMIDI never exposes manufacturer/product IDs, so the app must not filter by Kurzweil at the port level) — and the choice is remembered per browser via `PortMemory` (`localStoragePortMemory`: every storage touch is try/catch, so blocked storage degrades to “always forgets”, never a crash). Once both selected ports are open the transport probes the selected output with a one-byte, non-destructive Read of the board's MP2 byte (`$201F`, unit `$00` wildcard) and confirms a MIDIBoard from its 16-byte Write-framed reply — the header's unit ID is reported via a `unitId` getter, the reply itself is consumed rather than forwarded, and a timeout (default 2 s) returns to `awaiting-ports`. Plug/unplug is tracked on `access.onstatechange`: a selected port closing cancels any in-flight probe and reports `device-lost`, re-plugging re-probes, and every port change fires `onPorts` so pickers re-list. Nothing in the page imports the module yet — the editor UI (a later phase) is its first consumer. Verified by `test/transport-mock.test.ts`, `test/transport-webmidi.test.ts`, and `test/port-memory.test.ts` against a mocked `MIDIAccess` (permission denied/granted, insecure/unsupported hosts, port selection and persistence, probe success/timeout/foreign-product rejection, plug/unplug/re-plug, and split-message reassembly).
- `src/transport/` transport module (part 2) — session recording and log replay: `session-log.ts` (a session log is the complete wire-level record of a conversation — one `{"t","dir","hex"}` JSON-lines entry per complete raw message in both directions, `t` in integer ms from the session start; `formatSessionLog`/`parseSessionLog` enforce and read the canonical form — uppercase space-separated two-digit hex, one object per line, trailing newline — the parser tolerates blank lines, CRLF, either letter case, and unknown fields, and rejects the rest with the offending line number; plus the shared `bytesToHex`/`hexToBytes` codec) with its format spec in `docs/hardware-sessions/log-format.md` (field table, validation rules, round-trip rule, a constructed example verified against the `buildRead`/`packNibbles` builders, and the treat-logs-as-user-data safety note); `recordTransport` (a wire-tap wrapper over any `MidiTransport`: every `send` is an `out` entry, every delivered message an `in` entry recorded before the app's callback runs, stamped by an injectable clock defaulting to `Date.now`; a send the inner transport rejects is un-logged and rethrown, unsubscribing a callback stops its delivery only, `state`/`onState`/`close` pass through, and it adds `entries` (a copy) and `formatLog()`); and `ReplayTransport` (plays the *device's* side of a log — send the log's next `out` entry byte-exact and it emits the `in` entries that followed it, one per microtask in recorded order; `strict` (default off) throws `ReplayMismatchError` carrying `index`/`t`/`expected`/`actual` on a mismatch or after exhaustion, non-strict records the send in `unmatched` and keeps the cursor waiting so the correct send still matches; optional `fidelity` timing schedules each `in` with an injectable `schedule` at the recorded delay, negative deltas clamped to 0; `in` entries recorded before the first `out` are never emitted, `sent`/`unmatched` expose the wire, and it starts `ready` like `MockTransport`). Nothing in the page imports it yet — the session-log capture page (a later phase) is its first consumer. Verified by `test/session-log.test.ts` (hex-codec round trips over all 256 values, canonical-form enforcement, tolerant parsing, line-numbered errors), `test/record.test.ts` (tap semantics over a scripted `MockTransport` with manual time), and `test/replay.test.ts` (a full record-then-replay of a scripted session with byte-verified sysex vectors, strict/non-strict mismatch and exhaustion, fidelity scheduling with a fake clock, leading-`in` skip, close, and unsubscribe).
- `src/sync/` module: read-only Setup-memory synchronization (`readAll` and `DeviceSession`, raw `Uint8Array(8192)` — no write code and no memory decoding yet). `readAll()` reads `$2000`–`$3FFF` in configurable chunked Read (`06`) requests defaulting to `DEFAULT_READ_CHUNK_SIZE = 512` (layout §4.2.4), reassembles the Write-framed (`05`) replies, detects v2.x memory images/bulk dumps (`SyncV2xError`), verifies `NVRCSUM` (`SyncChecksumError`), and enforces per-chunk timeouts (`SyncTimeoutError`) and disconnect handling (`SyncDisconnectError`). `DeviceSession` wraps a `MidiTransport` with `connect()`, `refresh()` (to re-sync after front-panel edits), `close()`, `raw`, `lastError`, and `state`/`onState` (`disconnected`, `connecting`, `syncing`, `ready`, `error`), verified by `test/sync-read-all.test.ts` and `test/sync-session.test.ts` against `MockTransport`.
- `src/ui/diagnostics/capture/` module: the read-only hardware capture page (plan step 29) — the first UI. The port pickers and Connect drive the real `WebMidiTransport` (one click against the scripted dev `MockBoardTransport` behind `?mock`, which tree-shakes out of production builds); the probe reports the unit ID; Read all streams the full 8192-byte Setup memory in 512-byte chunks through a `recordTransport` wire tap with per-chunk progress and an 8192-byte hex view; a file-label field names the three downloads — `<label>.bin` (the raw read), `<label>.syx` (the same read encoded as a v3 bulk-dump SysEx via `encodeBulkDump`, unit ID from the probe), and `<label>.log` (the recorded wire conversation in the session-log format); and Read ×3 repeats the read and compares the results, reporting the first differing offset or that all reads agree. Nothing on the page writes to the unit. `src/main.ts` now mounts it at the site root (the shell step, plan 63, moves it under Diagnostics). Verified by `test/capture-view-model.test.ts`, `test/capture-controller.test.ts`, and `test/capture-downloads.test.ts`, including the acceptance round trip: a full read of the mock board yields a `.bin` equal to the read, a `.syx` that decodes back to the read bytes with a verified checksum, and a `.log` that parses and replays byte-for-byte under `ReplayTransport`.

### Fixed

- The built page declares a self-contained `data:` URI icon in `index.html`, so the browser no longer requests `favicon.ico` from the origin root — a path outside the deployed site's `/WebMIDIBoard/` base path that would 404 (caught by the site smoke test's zero-404 assertion on the first CI run) — and the browser tab gets an icon.
- `docs/memory-layout.md` §4.2.3 and §4.2.4: the Write message size is corrected from `13 + 2N` to the canonical `14 + 2N` (5 header + 8 address/count + 2N data + 1 EOX per §4.1.3) — the earlier phrasing had dropped the EOX byte — so the recommended 512-byte chunk is 1038 bytes (not 1037), the whole-region 8192-byte transfer is 16,398 bytes each way, and the 65,535-byte maximum is 131,084 bytes; this matches the §4.1 message-size summary and what the `src/sysex` `buildWrite`/`planWrites` builders already implement (flagged for a separate doc fix in PR #32).
