# Hardware validation

Use firmware analysis and automated tests for deterministic facts. The pinned
firmware and per-field references are in [memory layout](memory-layout.md).
A source-derived result remains `src`; only an observed result earns `hw`.
The fake transport proves application behavior under its model. Physical
behavior remains pending until observed on a unit.

## Verification scope

| Area | Offline evidence | Live check |
| --- | --- | --- |
| Region, records and encodings | Firmware declarations, conversion routines and independent round-trip vectors | Only investigate a specific discrepancy |
| Framing and checksum | Firmware `SENDNBB`, `MIMRGXV`, `NVRCKG0` and `ADDCKSM`; byte-level tests | One full read, successful checksum |
| Browser and MIDI transport | Transport and fake-board tests | Connect and read once |
| Write and restore | Bounds, backup, read-back and failure-path tests | One opt-in scratch-slot write, read-back and restore |
| Timing and protect switch | Firmware control flow and simulated timeouts | Observe one write's Ack time and actual protect behavior only if needed |
| Bulk and factory restore | Image construction and fake-transport tests | Optional explicit destructive session |
| UI and preview | View-model, save and recovery tests | Spot-check a scratch edit; preview recovery only when used |

## Source review

The v3.01 firmware at `2989d478d835519c086bbd2be20bcbd3896b9875`
places the long-board NVRAM at `NVRAM` in `MIDIBORD.A`. The declarations in
`MB_STORAGE.A` define record order and boundaries. `SENDNBB` emits the
high nibble then the low nibble. `NVRCKG0` walks from NVRAM up to
`NVRCSUM`, calling `ADDCKSM` for each byte, and `NVRCKSG` stores the result.
`MIMRGXV` sends a Write-framed read reply. These paths support the
source-derived layout, checksum and framing in the application. They cannot
establish actual interface pacing or the physical effect of Memory Protect.

For each change, compare the cited firmware routine with the implementation,
exercise boundary and known-vector tests, and run `npm run check:layout-data`
and `npm test`. Record unresolved facts and their evidence in the layout doc.
A round trip through the same codec alone does not establish the device format.

## Live checks

Run the [read-only check](hardware-sessions/session-1-readonly.md) once for the
build and interface being validated. For a write check, first save and validate
a full backup privately. Choose an expendable scratch Setup, write one known
change, read it back, restore its original bytes and verify the restore. Stop
on any unexpected reply or failed verification. Keep the backup for recovery.
Do not assume the physical protect switch blocks SysEx writes.

Record the app commit, unit software version, interface, checks and results.
Mark only the behavior actually observed as `verified hw`. Leave other items
pending. Bulk restore and preview interruption checks are optional and require
explicit owner approval, a validated backup and a recovery plan.
