# file:// Capability Check

The main distribution risk for the app is whether the self-contained
`WebMIDIBoard.html` works when a user **double-clicks it** to open it from
`file://` — no Node.js, no local server. This runbook drives the static probe
page [`public/check.html`](../../public/check.html) in the
maintainer's real browsers and records the results.

The probe page is a single static file with inline JS, no external resources,
and no network access. It cannot be run by an automated agent; it must be opened
in a real desktop browser by the maintainer. It is also served from `public/`
on the dev server and at `check.html` on the deployed site, where the same
checks run against the HTTPS origin.

## Supported browsers

Run the page in each of these desktop browsers:

- **Chrome** (Chromium) — a supported target.
- **Edge** (Chromium) — a supported target.
- **Firefox** — a supported target.
- **Safari** — *not* a supported target. Safari does not implement WebMIDI at
  all, so `webmidi.available` will be `false`. This is expected and is **not**
  a failure; run it there only for completeness.

The current [README](../../README.md) says the app must be served from
`localhost` and warns against opening files via `file://`. This check exists to
confirm whether that restriction can be relaxed for the single-file build. See
[Impact on later steps](#impact-on-later-steps).

## How to run

For **each** supported browser (Chrome, Edge, Firefox), repeat these steps:

1. Open `public/check.html` by **double-clicking** it in the OS file
   manager (or drag it into a new browser tab) so it loads from `file://`. Do
   **not** serve it over a local dev server or any other origin.
2. Under *Environment*, confirm the page shows `protocol: file:`.
3. Click **Request MIDI (SysEx)**. If the browser shows a MIDI permission
   prompt, **accept** it. Read the status line under *WebMIDI* and the JSON in
   *Results*.
4. Click **Run all auto-checks** to run the storage, download and WebMIDI
   checks. For the download, confirm a small
   `webmidiboard-file-origin-probe.txt` lands in your Downloads folder.
5. Click **Choose a file to test**, pick **any** file, and read the line under
   *File picker*.
6. Click **Copy results** and keep the JSON block for that browser (see
   [Recording the results](#recording-the-results)).

The WebMIDI check works with **no** MIDI device attached; the port list may be
empty and that is fine. Do not plug in a MIDIBoard for this check.

## What each result means

| Field | Meaning |
| --- | --- |
| `protocol` | Should be `file:`. Any other value means the page was not opened from a local file (re-open by double-clicking). |
| `origin` | `null` for a local file. |
| `isSecureContext` | `true` = a secure context. WebMIDI is only exposed in secure contexts; `file://` is one in Chromium and Firefox. If `false`, WebMIDI is hidden. |
| `webmidi.available` | Whether `navigator.requestMIDIAccess` exists. `false` in Safari (expected). |
| `webmidi.sysex` | The granted SysEx flag. `true` = permission granted with system-exclusive access. |
| `webmidi.permission` | `granted`, `denied-or-degraded`, `denied`, `blocked-insecure-context`, or `not-implemented`. |
| `webmidi.inputs` / `webmidi.outputs` | Discovered ports. With no device these are empty arrays; an empty list is still a pass for the permission. |
| `storage.local` / `storage.indexeddb` | `ok` true/false. **Optional** — a failure is a warning, not a hard fail (the app is designed to work without local storage). |
| `download` | `ok` true = the Blob/`<a download>` path did not throw. Also confirm the file actually appeared in Downloads. |
| `filePicker` | `ok` true = a user-chosen file was read with `FileReader`. |
| `summary` | Convenience booleans that map directly onto the pass criteria below. |

## Pass criteria

The single-file `file://` build is **feasible** only if **all** hard criteria
hold in **every** supported browser (Chrome, Edge, Firefox):

- **SysEx permission can be granted on `file://`** — `summary.sysexGranted` is
  `true` (i.e. `requestMIDIAccess({ sysex: true })` resolves with
  `access.sysex === true`).
- **Downloads work** — `summary.download` is `true` and the file lands in the
  Downloads folder.
- **File picker works** — `summary.filePicker` is `true` (a chosen file reads
  via `FileReader`).

`summary.secureContext` is implied by the SysEx criterion (WebMIDI requires a
secure context) and need not be checked separately.

Soft criteria — **may fail without blocking distribution** (the app is built to
work without them, and a later step makes the cache/backup path fall back
gracefully):

- `summary.localstorage`
- `summary.indexeddb`

## Recording the results

Paste each browser's JSON block into `status.md` under **Decisions**, in the
*file:// feasibility* area. For each browser, write a heading with the browser
name and version and a one-word verdict, then paste that browser's JSON block
under it. For example:

```markdown
## file:// feasibility (step 14)

### Chrome 131 — verdict: feasible
(paste the Chrome JSON block here)

### Edge 131 — verdict: feasible
(paste the Edge JSON block here)

### Firefox 135 — verdict: not feasible — SysEx denied on file://
(paste the Firefox JSON block here)
```

The three blocks together are the ground-truth record that the single-file
distribution decision (step 16) is based on.

## Impact on later steps

- If **all** hard criteria pass in **all three** supported browsers, the
  single-file `file://` distribution (steps 16–18) can proceed. A later docs
  step should then update the README/CONTRIBUTING browser-support wording to
  allow opening the single-file build from `file://`.
- If **any** hard criterion fails in **any** supported browser, the single-file
  `file://` distribution **cannot proceed**. Later distribution steps (step 16
  and onward) **must stop and ask the maintainer** for a decision (for example
  fall back to a `localhost`-only build or a different delivery mechanism)
  rather than continuing.

## Expected results (hypotheses to confirm)

These are what we expect to find; the recorded results above are the ground
truth. Do not treat these as verified.

- **Chrome / Edge (Chromium):** `file://` is a secure context; WebMIDI is
  exposed; SysEx permission can be granted; storage, download and file picker
  all work.
- **Firefox:** `file://` is a secure context; WebMIDI is exposed; SysEx
  permission can be granted; storage, download and file picker all work.
- **Safari:** `webmidi.available` is `false` (no WebMIDI support at all) —
  expected and not a failure.

## Pass/fail is per-browser

A single failure of a hard criterion in a *supported* browser fails the check
for that browser and blocks the `file://` distribution. Re-run the page after
any browser upgrade and record the new results, since these capabilities can
change with the browser.
