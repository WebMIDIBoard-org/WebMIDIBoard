# Hardware verification

Start with [hardware validation](../hardware-validation.md). Verify the byte
layout and algorithms against the pinned firmware and automated tests first.
Use a unit only for behavior that depends on a real device or MIDI interface.

The [read-only check](session-1-readonly.md) is the default session. Write
checks are separate and require a full, validated backup and an explicitly
chosen scratch slot. Keep backups in the gitignored `backups/` directory.
Stop on unexpected replies or failed verification. Preserve the backup and
report the failure before attempting recovery.

Record the unit software version, app commit, checks performed and outcomes in
`docs/hardware-sessions/reports/`. Keep raw dumps and logs private. They can
contain personal settings. A sanitized summary is sufficient for a report.
Share a capture only with the owner's explicit approval.

The deployed [capture page](https://webmidiboard-org.github.io/WebMIDIBoard/)
tracks `main`. Use it for the current deployed build. Test changes only after
deployment or from an explicitly available HTTPS build of the intended
commit. Local automated tests use the fake transport.
