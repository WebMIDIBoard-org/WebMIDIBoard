# Origin capability check

Runbook for the [`public/check.html`](../../public/check.html) capability probe:
how to run it against the deployed origin in a real browser, what each result field
means, and how to record the results.

> **Purpose.** Decide whether a given browser and origin can actually run the app —
> whether WebMIDI is exposed and the SysEx permission can be granted, and whether
> local storage, downloads, and the file picker work there.
> **Audience.** Maintainers validating the deployed site in a real desktop browser.
> The probe cannot be driven by an automated agent; a person must open it and click
> the buttons.
> **Status.** The probe ships in `public/` and is served at `check.html` on the
> deployed site; the finding below is confirmed.

## What was learned

WebMIDI is exposed only in a **secure context**, and the browser grants the SysEx
permission only there. The single-file, `file://` distribution that this probe was
first built to test (the step 14 runbook) is **not viable**:

- On `file://` the SysEx request is **refused** — the page cannot drive the device.
- On `localhost` SysEx was likewise **refused** in the browsers that were checked.

So the app is distributed as a static site over **HTTPS** on GitHub Pages
(<https://webmidiboard-org.github.io/WebMIDIBoard/>), and this probe now runs against that
origin rather than a local file. The origin check still needs a real desktop browser,
but **no MIDI device**: an empty port list is a pass, not a failure.

## Supported browsers

Run the page in each of these desktop browsers:

- **Chrome** (Chromium) — a supported target.
- **Edge** (Chromium) — a supported target.
- **Firefox** — a supported target.
- **Safari** — *not* a supported target. Safari does not implement WebMIDI at all, so
  `webmidi.available` will be `false`. This is expected and is **not** a failure; run
  it there only for completeness.

## How to run

For **each** supported browser (Chrome, Edge, Firefox), repeat these steps:

1. Open the probe on the deployed site:
   <https://webmidiboard-org.github.io/WebMIDIBoard/check.html>. The deployed HTTPS origin
   is the only origin that yields a real SysEx verdict. A local `npm run preview`
   serves the same page under `/WebMIDIBoard/`, but that is a non-secure origin, so
   it cannot confirm SysEx — use it only to check storage/downloads.
2. Under *Environment*, confirm the page shows the origin of the deployed site (not
   `file:`).
3. Click **Request MIDI (SysEx)**. If the browser shows a MIDI permission prompt,
   **accept** it. Read the status line under *WebMIDI* and the JSON in *Results*.
4. Click **Run all auto-checks** to run the storage, download, and WebMIDI checks.
   For the download, confirm a small `webmidiboard-file-origin-probe.txt` lands in
   your Downloads folder.
5. Click **Choose a file to test**, pick **any** file, and read the line under
   *File picker*.
6. Click **Copy results** and keep the JSON block for that browser (see
   [Recording the results](#recording-the-results)).

Do **not** plug a MIDIBoard in for this check — it is about the origin, not the
device.

## What each result means

| Field | Meaning |
| --- | --- |
| `protocol` | Should be `https:` on the deployed site. Any other value means the page was not opened from the deployed origin. |
| `origin` | The deployed site origin. |
| `isSecureContext` | `true` = a secure context. WebMIDI is only exposed in secure contexts. If `false`, WebMIDI is hidden. |
| `webmidi.available` | Whether `navigator.requestMIDIAccess` exists. `false` in Safari (expected). |
| `webmidi.sysex` | The granted SysEx flag. `true` = permission granted with system-exclusive access. |
| `webmidi.permission` | `granted`, `denied-or-degraded`, `denied`, `blocked-insecure-context`, or `not-implemented`. |
| `webmidi.inputs` / `webmidi.outputs` | Discovered ports. With no device these are empty arrays; an empty list is still a pass for the permission. |
| `storage.local` / `storage.indexeddb` | `ok` true/false. **Optional** — a failure is a warning, not a hard fail (the app is designed to work without local storage). |
| `download` | `ok` true = the Blob/`<a download>` path did not throw. Also confirm the file actually appeared in Downloads. |
| `filePicker` | `ok` true = a user-chosen file was read with `FileReader`. |
| `summary` | Convenience booleans that map directly onto the pass criteria below. |

## Pass criteria

The app is **runnable** in a browser on the deployed site only if **all** hard
criteria hold in **every** supported browser (Chrome, Edge, Firefox):

- **SysEx permission can be granted on the HTTPS origin** — `summary.sysexGranted` is
  `true` (i.e. `requestMIDIAccess({ sysex: true })` resolves with
  `access.sysex === true`).
- **Downloads work** — `summary.download` is `true` and the file lands in the
  Downloads folder.
- **File picker works** — `summary.filePicker` is `true` (a chosen file reads via
  `FileReader`).

`summary.secureContext` is implied by the SysEx criterion (WebMIDI requires a secure
context) and need not be checked separately.

Soft criteria — **may fail without blocking the app** (it is built to work without
them, and a later step makes the cache/backup path fall back gracefully):

- `summary.localstorage`
- `summary.indexeddb`

## Recording the results

Paste each browser's JSON block into `status.md` under **Decisions**, in the
*origin-check* area. For each browser, write a heading with the browser name and
version and a one-word verdict, then paste that browser's JSON block under it. For
example:

```markdown
## origin-check (step 22)

### Chrome 131 — verdict: passes
(paste the Chrome JSON block here)

### Firefox 135 — verdict: passes
(paste the Firefox JSON block here)
```

The blocks together are the ground-truth record that the deployed origin actually
supports WebMIDI SysEx. Re-run the page after any browser upgrade and record the new
results, since these capabilities can change with the browser. A single failure of a
hard criterion in a *supported* browser fails the check for that browser.
