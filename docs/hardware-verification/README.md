# Hardware verification report

Save the downloaded report as `docs/hardware-verification/report.json` after
running the published Hardware verification page. See
[the hardware guide](../hardware-validation.md) for the procedure.

Include diagnostic JSON reports and relevant traces here. Device memory,
backups and SysEx logs may be used as evidence. A mock run is not hardware evidence.

The next agent step reviews the report with `npm run review:verification`,
investigates failures and records the limits of the evidence. The command exits
nonzero for an invalid, incomplete, failed or mock report. A successful
structural check still requires review of the reported scope and skipped tests.

The current report format includes master samples and restoration status. A
legacy v1 report does not establish master coverage. Keep any separate
`master-recovery.json` receipt with the report after a recovery attempt. A
receipt documents recovery only and does not turn a failed test into a pass.

## Review of the 2026-12-23 report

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
