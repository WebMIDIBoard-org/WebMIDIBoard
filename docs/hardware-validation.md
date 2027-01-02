# Hardware capture and results

Use this guide to read a MIDIBOARD and record what happened. The capture
controls only read the unit. The separate verification page writes scratch records and global master settings.
A full read contains the unit’s settings and can be saved for analysis.

## Before you start

1. Turn on the MIDIBOARD. Note the software version shown at startup.
2. Leave **Memory Protect ON**. Connect the cables in both directions.
   - Interface **MIDI OUT** goes to MIDIBOARD **MIDI IN**.
   - MIDIBOARD **MIDI OUT** goes to interface **MIDI IN**.
3. Open the [capture page](https://webmidiboard-org.github.io/WebMIDIBoard-dev/)
   on the test site in a desktop browser that supports Web MIDI. Note the app
   version and commit shown in the page footer. The test site runs the build
   the WebMIDIBoard-dev repository made from the current `dev` tip.
4. Select the interface under **Input port** and **Output port**. Click
   **Connect** and allow MIDI access if asked. Wait for the page to show the
   unit ID.

If the ports are missing, check the interface and cables. If connection fails,
record the message and stop. Do not change the unit's settings to fix a
connection problem.

## Read and save

1. Enter a short name in **File label**, such as `baseline`.
2. Click **Read all**. Wait for it to finish. A successful read contains
   8192 bytes and passes the page's checksum check.
3. Click **Download .bin**. Find the file in Downloads and save it in a backup folder. This raw image is the full backup used by guarded diagnostic recovery.
4. **Download .syx** saves the image as a SysEx bulk dump; **Download .json**
   saves a versioned JSON copy. Keep either for archival or compatible tools.
   **Download .log** saves the MIDI exchange for troubleshooting. You do not
   need these additional files for a normal check.
5. Click **Disconnect** when finished. If you need a setting capture, stay
   connected and follow the next section first.

If the read fails or the unit gives an unexpected reply, stop and copy the
error into the results below. Check the cables and port choices before trying
again. Use **Read ×3** only to investigate inconsistent reads. The page reports
whether the three reads match and, if they differ, where the first difference
starts. Record that message.

## Capture a specific setting

Only do this when a particular setting needs checking. For a connection check,
skip this section. Changing a setting on the panel and saving it changes the
unit's memory.

1. Complete the backup above. Choose a Setup you can safely change. Write down
   its number and the original setting. Keep the unit idle during reads.
2. Change just that setting on the panel. Save it to the same Setup, then turn
   Memory Protect back ON. Record the value the panel actually shows.
3. On the capture page, enter a descriptive label such as `tempo-before` or
   `tempo-100`. Click **Read all** and **Download .bin**. Keep the file with
   the backup. Use **Download .log** only if the MIDI exchange is needed.
4. Put the original setting back, save to the same Setup and turn Memory Protect
   ON. Read again. Have the maintainer compare the restored file with the
   backup before making another change. If the read or restore fails, stop and
   keep the backup for recovery.

For a Setup parameter, the panel sequence from PLAY is
`SHFT SETUP <Setup number> EDIT`, then `SHFT INS/CH 0 ENTR`.
Confirm the Setup number and the EDIT light before continuing. Press and release
`SHFT` before the next button. Select the parameter with
`SHFT PARAM <parameter number> ENTR`, enter the value and press `ENTR`.
With Memory Protect OFF, press `SHFT SAVE`, wait for the display to flash,
then press `SHFT SAVE` again. Turn Memory Protect ON and use `SHFT QUIT`
to return to PLAY as needed. Stop if the display differs from what you expect.
For example, tempo is parameter 26. Check the displayed tempo after entry,
since the panel may round it.

Instrument settings can affect several Setups, and master settings affect the
whole unit. Use the device manual for those operations. Do not change them
unless the check calls for them and you have a recovery plan.

## Automated hardware verification

Open **Hardware verification** from the test site's main navigation.
Connect only the intended MIDIBOARD to the selected MIDI ports. Keep it idle
and powered on. MIDI writes may bypass Memory Protect. The test temporarily
changes global settings, including the SysEx unit ID.

1. Connect both cables and select the ports. Click **Connect** and allow SysEx.
2. Choose main-bank Setup, Instrument, MIDI-list and arpeggiator-list slots.
   The two list slots must differ. Enter the firmware version if known.
3. Click **Prepare backup**. The page reads the full image twice and checks
   the marker and checksum.
4. Download **test backup .bin** and save it for recovery.
   Open **Options** to change the scratch slots, coverage or firmware version.
   Select **Codec** to compare model encodings against independent expected
   bytes without device writes. Select **Writes** (or **Both**) to exercise
   selected scratch records and guarded master transitions. Boundary coverage
   is recommended; all-sample production coverage can take substantially
   longer. Confirm the backup and, for production writes, the isolated unit
   and global changes before clicking **Run verification**.
5. Wait for the report. Production-write mode tests selected sample values,
   restores each scratch record, then checks MP1 and MP2 and restores the full
   image. Download the report even if the run failed.
6. Save the uniquely named report in `docs/hardware-verification/` without
   renaming it. Keep any recovery receipt alongside it. Include failure traces
   in the report. Backups, dumps and logs may be used for investigation.
   Give the agent the exact report path to review.

The page lists completed reports and receipts under **Downloads this session**.
They remain available during subsequent runs until the page closes. Download
them before leaving and restore the unit after any failed run before testing again.
Each prepared backup also has a unique filename. The report records its backup
filename, and a recovery receipt records the selected backup filename.

### Interrupted runs and recovery

A missing reply can occur after a write has reached the unit. The report
records the failing check and phase. While still connected, the page attempts
to restore known scratch records after an uncertain scratch write and attempts
guarded master restoration after a master failure. A connection loss stops the
run. Reconnect the same isolated unit and use
**Guarded master recovery** on the diagnostic page with the saved test
backup. Confirm the device and click **Recover master settings**. Download the
recovery receipt and retain it with the report.
Recovery eligibility is retained per selected MIDI input/output pair and the
saved backup's unit ID; keep the same ports selected and use the matching backup.

Recovery reads the complete image using the wildcard ID, checks its checksum
and requires all differences to be limited to the test's master values and
checksum. It restores MP1 before MP2 and verifies the full image. The active ID
can differ from the stored MP2 until a panel save or power-up. The page probes
the working ID again after writes. If recovery refuses or cannot be verified,
stop and use the saved backup with an established restore procedure. If the
connection is lost during scratch testing, scratch restoration is not
automatic after reconnect. Never rerun until the unit is restored. A closed
browser cannot finish a report or recover automatically.

The page's **Guarded master recovery** is not a scratch-record restore and
will correctly refuse a full backup when scratch bytes differ. For an
interrupted scratch write, keep the unit isolated and use an owner-approved,
MIDIBOARD-compatible full Setup-memory restore tool with the exact saved
8192-byte `.bin` backup. The capture page exports this raw image but does not
write it back. Follow that tool's documented full-image procedure; do not
improvise SysEx commands or use master recovery for this case. After restoring,
read the full image again and compare it byte-for-byte with the saved backup,
including the valid marker and checksum, before allowing another diagnostic.
If no known-good full-image restore procedure is available, stop and contact
the maintainer or qualified service rather than attempting an unverified
restore.

### Scope and limits

The source-derived catalog checks stored Setup fields and item references,
Instrument fields, MIDI-list fields and arpeggiator-list fields. Codec mode
compares every catalog sample with independently applied expected bytes before
reporting the encoding result. Production-write mode uses the selected
boundary samples or all samples, and the production region-write planner,
acknowledgement and read-back path. The fixed arpeggiator marker is set for
every arp probe and skipped as an independent field. Global MP1 samples cover
the legal channel range and MP2 samples cover unit IDs including the wildcard.
Each master write is followed by a complete image comparison. Reports keep
codec, write, read-back and restoration phases distinct.

The run uses main-bank records and samples values. It does not establish
auxiliary-bank addressing, panel interpretation, runtime MIDI behavior,
physical controls, protect behavior or production editor codec correctness.
Codec correctness is exercised only when that check is selected. The report
records pass, fail and skipped
checks and the build commit. The next agent reviews it with
`npm run review:verification -- <path-to-report.json>` and records the limits
of real hardware evidence. See the [report guide](hardware-verification/README.md).

## Record the result

Copy this into a short report. Fill in only what you observed. Use **Pass**,
**Fail** or **Not run** for the result. Include relevant traces and device bytes when investigating failures.

```text
Date:
Unit software version:
App commit (page footer):
Browser and version:
Interface:
Check: Read all / Read ×3 / specific setting
Result: Pass / Fail / Not run
What happened:
Backup saved: Yes / No
```

For a setting capture, add the Setup number, parameter name, original value,
captured value and whether the restored file matched the backup. If anything
failed, include the error message. Share raw files only with the owner's
permission. A report can be committed after checking that it contains no
personal data.

## Maintainer notes

Run automated tests and compare the firmware routines with
[memory layout](memory-layout.md) first. A fake device can verify app behavior.
Only tag facts observed on a real unit as `hw`. Leave other physical behavior
pending. A successful read does not verify writes or the physical protect switch.

The automated verification page performs the storage and master checks described
above. Bulk restore and physical protect behavior remain separate checks.
Do not rely on Memory Protect to block MIDI writes.

The [session log format](hardware-sessions/log-format.md) is for developers
working with recorded MIDI messages.
