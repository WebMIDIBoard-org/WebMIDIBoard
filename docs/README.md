# WebMIDIBoard documentation

An index of the technical documentation in this repository. The root-level files —
`README.md`, `CONTRIBUTING.md`, `AGENTS.md`, `CHANGELOG.md` — are entry points and
workflow guides for newcomers and agents; this index covers the technical
documentation that lives under `docs/`. Every Markdown file under `docs/` is listed
in the table below.

| Document | What it is | Who reads it |
| --- | --- | --- |
| [`editing-capabilities.md`](editing-capabilities.md) | What the MIDIBoard can do on its own panel: the memory model, edit modes, every parameter with its range and default, runtime semantics, on-device persistence (SysEx), and validation rules — the design guidance for the editor. | Maintainers and the authors of the web app's editing features, and anyone reconciling the app against the device. |
| [`memory-layout.md`](memory-layout.md) | The normative byte-level map of the device's battery-backed setup memory: region and records, per-field offsets and sizes, value encodings, the dump checksum, and SysEx framing. The source of truth for device facts; `src/` must follow this file. | Application code authors and maintainers who need the exact layout, encodings, and framing. |
| [`testing/origin-check.md`](testing/origin-check.md) | Runbook for the `public/check.html` capability probe: how to run it against the deployed origin in a real browser, what each result field means, and how to record the results. | Maintainers validating the deployed origin (WebMIDI SysEx, storage, downloads) in a real browser. |
| [`hardware-validation.md`](hardware-validation.md) | Offline evidence and focused live checks for device behavior. | Maintainers validating a release. |
| [`hardware-sessions/log-format.md`](hardware-sessions/log-format.md) | The JSON Lines format of a recorded hardware session (one `{"t", "dir", "hex"}` object per message) — the shape of every record captured under `hardware-sessions/` and the input of `ReplayTransport`. | Authors of the recording/replay code and of the capture page, and anyone reading a session record. |

## What lands here in later phases

These locations are referenced throughout the repository and will be filled as
their phases complete:

- `test/fixtures/` — capture-derived replay test vectors and a README describing
  them; the source of the write-path and cache test data. Does not exist yet.
- `docs/hardware-sessions/` — records of sessions run against a real MIDIBoard
  unit (what was sent and what came back), in the format specified by
  [`hardware-sessions/log-format.md`](hardware-sessions/log-format.md); the session
  records land with the hardware-analysis steps and are governed by the same
  safety rules as `AGENTS.md` (backup-first, scratch-only writes, treat memory
  as user data).
