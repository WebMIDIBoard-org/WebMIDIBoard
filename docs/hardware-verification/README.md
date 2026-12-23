# Hardware verification reports

Save each downloaded `verification-<run-id>.json` in this directory with its
original name. Each run gets a new ID, and downloading the same report again
uses the same name. Browser downloads may add a suffix to duplicate filenames.
The page retains completed downloads for the current session. Save them before
closing or reloading the page.
See [the hardware guide](../hardware-validation.md) for the procedure.

Include diagnostic JSON reports and relevant traces here. Device memory,
backups and SysEx logs may be used as evidence. A mock run is not hardware evidence.

## Reviewing a specific run

Give the agent the exact path, for example
`docs/hardware-verification/verification-20261223T120000000Z-0123456789abcdef0123456789abcdef.json`.
Run the following command with the actual filename in place of the example.

```sh
npm run review:verification -- docs/hardware-verification/verification-20261223T120000000Z-0123456789abcdef0123456789abcdef.json
```

The agent reviews that report, investigates failures and records the limits of
the evidence. The command also accepts the original `report.json` by explicit
path for historical reports. It exits
nonzero for an invalid, incomplete, failed or mock report. A successful
structural check still requires review of the reported scope and skipped tests.

The current v3 report records selected checks, production-write coverage, and
per-result `check` and `phase` fields. `codec` results compare encoded bytes
against independent catalog expectations; `production-write` results use the
guarded write path and include scratch and master restoration. `write`,
`read-back`, and `restore` phases separate transport from verification and
recovery outcomes. Codec-only reports do not claim master coverage.
The hardware report reviewer requires `production-write` for hardware
sign-off; a codec-only hardware report is not a complete hardware validation.
The write gate remains recovery-required throughout a production-write run,
including between acknowledged writes and across page reloads. It clears only
after a full-image comparison verifies restoration. A baseline mismatch before
the first write does not mark the device uncertain. Hardware writes are refused
if the run-level recovery marker cannot be persisted.

The reviewer also accepts historical v1 and v2 reports. A v1 report does not
establish master coverage. Keep any separate
`master-recovery-<run-id>.json` receipt with the report after a recovery
attempt. Recovery has its own ID. New reports and receipts include the backup
filename. Match these names when recording the recovery in review notes.
Keep the matching backup locally for recovery. A receipt documents recovery
only and does not turn a failed test into a pass.

## Historical review of the failed 2026-12-23 report

The saved v2 report identifies hardware mode, firmware 3.0 and deployed
commit `1443cdbc82e93492dee00e9fb30b736e3279447b`. It contains one failure,
422 skipped results and no passes. The review command correctly fails.

| Parameter or check | Sample | Finding |
| --- | --- | --- |
| Setup P1, left split | 21 | Failed with a generic communication or verification error. |
| Remaining P1 samples | 64, 108 | Skipped after the failure. |
| MP1 | 0, 8, 16, 99 | Skipped. |
| MP2 | 0, 1, 64, 127 | Skipped. |
| Scratch and full-image restoration | — | All skipped. |
| Master restoration | — | Skipped. The report says no master recovery was needed because the master tests never started. |

All other samples stopped before execution. The report cannot establish
whether the first write was acknowledged or whether the read-back differed.
The source mapping places P1 at record byte 8 with a value of key number
minus 21, consistent with the probe. Firmware processes write data before
sending its acknowledgement. A missing acknowledgement can therefore leave
the setup scratch record changed. The report contains no wire trace to
establish the cause.

The owner must verify and recover the affected scratch record from the saved
backup before another run. Keep the gate pending until the owner reruns the
diagnostic and supplies a passing report with verified restoration. New reports
distinguish write acknowledgement and read-back timeouts when possible.

The separately supplied master recovery receipt reports a verified hardware
recovery. The report itself says master recovery was not needed and its master
checks were skipped. The receipt does not establish recovery of the Setup
scratch record or a successful full-image comparison for this run. The owner
must confirm scratch recovery against the saved backup before repeating the
verification.

## Investigation of the first failure

The firmware MIDI merge path (`MB_IOSUBS.A`, `MIMRGX3`) forwards incoming
SysEx bytes to MIDI Out before processing them. The write waiter previously
treated that echoed Write Memory frame as an invalid acknowledgement and
failed immediately. This reproduces the report’s generic first-sample failure
with an echoing mock. The waiter now ignores an exact echo and still requires
the device acknowledgement and read-back.

The saved report has no wire trace, so this is a reproduced software failure
mode and a likely explanation. The actual exchange remains unconfirmed.
After the owner verifies scratch recovery, a new hardware run is needed.

Scratch restoration now records whether the write acknowledgement or the
read-back timed out. An unexpected reply while waiting for an acknowledgement
is also reported explicitly. A failed restoration still requires owner recovery.

## Failure traces

New failed results include a `trace` object in the downloaded report. It
records the failing phase, error name and message, and the most recent complete
incoming and outgoing SysEx messages as timestamped hex. Comparison failures
also include the first differing byte offset and the expected and actual bytes.
The wire history is limited to the last 16 messages. Older reports may lack
traces. Use the trace to reproduce the failure and add a regression test.

## Replacement report review, 2026-12-23

The saved v2 report identifies hardware mode, firmware 3.0 and deployed commit
`0ec1b14e534e638fd58ea8e59b9092b491619f08`. The run lasted from
00:34:42 to 00:37:55 UTC. `npm run review:verification` reports
422 passes, zero failures and one skip. The report is owner-supplied evidence
and its hardware origin cannot be authenticated by the review command.

The individual parameter IDs, sample values and outcomes are recorded in
[report.json](report.json). Comparison with the diagnostic catalog confirms
all 408 planned probe results are present. The reviewed coverage is

| Parameters | Samples and outcome |
| --- | --- |
| Setup P1/P2, P10–P14, P20–P30 | 65 passed, including P1/P2 at 21, 64 and 108 |
| Setup item references 1–8 | 1 and 129 passed for each slot |
| Instrument P1–P48 | 134 passed at the catalog samples |
| MIDI list P1–P30 | 90 passed at the catalog samples |
| Arpeggiator list P1, P3–P27 | 102 passed, including separate high and low velocity nibbles |
| Arpeggiator list P2 | Skipped as an independent field, fixed at 99 in every arp probe |
| MP1 | 0, 8, 16 and 99 passed |
| MP2 | 0, 1, 64 and 127 passed |

Setup 99, Instrument 89, MIDI list 9 and arp list 10 were the selected
main-bank scratch slots. All four scratch restorations, the full image
comparison after scratch restoration, master restoration and final full image
comparison passed. The report marks master recovery verified. No failed samples
or failure traces occur in the replacement report.

The earlier Setup P1 sample 21 failure remains a historical failure without a
wire trace. The echo issue was reproduced offline and fixed before this run;
the replacement passes that sample. The original exchange and its precise
cause remain unconfirmed. No further hardware rerun is needed for the reported
sampled storage scope.

The observations establish write/read-back persistence of the supplied bytes
in these slots, including master stored values. They do not independently
establish panel interpretation, editor codecs, runtime MIDI behavior, active
ID change timing, auxiliary banks, every value or slot, physical controls,
protect behavior, list capture or item operations. Those checks remain open.
