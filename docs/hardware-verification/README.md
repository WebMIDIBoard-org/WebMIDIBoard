# Hardware verification report

Save the downloaded report as `docs/hardware-verification/report.json` after
running the published Hardware verification page. See
[the hardware guide](../hardware-validation.md) for the procedure.

Only the diagnostic JSON report belongs here. Keep full backups, SysEx dumps,
session logs and device settings private outside the repository. Review the
report before committing it. A mock run is not hardware evidence.

The next agent step reviews the report with `npm run review:verification`,
investigates failures and records the limits of the evidence. The command exits
nonzero for an invalid, incomplete, failed or mock report. A successful
structural check still requires review of the reported scope and skipped tests.
