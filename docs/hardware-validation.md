# Hardware capture and results

Use this guide to read a MIDIBOARD and record what happened. The capture
controls only read the unit. The separate verification page writes scratch records and global master settings.
A full read contains your settings, so keep downloaded files private.

## Before you start

1. Turn on the MIDIBOARD. Note the software version shown at startup.
2. Leave **Memory Protect ON**. Connect the cables in both directions.
   - Interface **MIDI OUT** goes to MIDIBOARD **MIDI IN**.
   - MIDIBOARD **MIDI OUT** goes to interface **MIDI IN**.
3. Open the [capture page](https://webmidiboard-org.github.io/WebMIDIBoard/)
   in a desktop browser that supports Web MIDI. Note the app version and commit
   shown in the page footer. The site runs the build deployed from `main`.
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
3. Click **Download .bin**. Find the file in Downloads and move it to a private
   folder outside the repository. This is your full backup.
4. If you need the same data in SysEx format, click **Download .syx**. If you
   need the MIDI exchange to investigate a problem, click **Download .log**.
   Keep both private too. You do not need all three for a normal check.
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

Open **Hardware verification** from the published site's main navigation.
Connect only the intended MIDIBOARD to the selected MIDI ports. Keep it idle
and powered on. MIDI writes may bypass Memory Protect. The test temporarily
changes global settings, including the SysEx unit ID.

1. Connect both cables and select the ports. Click **Connect** and allow SysEx.
2. Choose main-bank Setup, Instrument, MIDI-list and arpeggiator-list slots.
   The two list slots must differ. Enter the firmware version if known.
3. Click **Prepare backup**. The page reads the full image twice and checks
   the marker and checksum.
4. Download **test backup .bin** and save it privately outside the repo.
   Confirm the backup and the isolated unit, then click **Run verification**.
5. Wait for the report. The page checks sampled record values, restores each
   record, then checks MP1 and MP2 and restores the full image. This can take
   several minutes. Download the report even if the run failed.
6. Save the report as `docs/hardware-verification/report.json` in the repo.
   Inspect it for private data before committing. Keep backups, dumps and logs
   outside the repo.

### Interrupted runs and recovery

A missing reply can occur after a write has reached the unit. The report
records whether master recovery was verified or is required. While connected,
the page attempts guarded master restoration after a master failure. A
connection loss stops the run. Reconnect the same isolated unit and use
**Guarded master recovery** on the diagnostic page with the private test
backup. Confirm the device and click **Recover master settings**. Download the
recovery receipt and retain it with the report.

Recovery reads the complete image using the wildcard ID, checks its checksum
and requires all differences to be limited to the test's master values and
checksum. It restores MP1 before MP2 and verifies the full image. The active ID
can differ from the stored MP2 until a panel save or power-up. The page probes
the working ID again after writes. If recovery refuses or cannot be verified,
stop and use the private backup with an established restore procedure. A
failure during a scratch-record test can leave that record changed and needs
separate recovery. Never rerun until the unit is restored. A closed browser
cannot finish a report or recover automatically.

### Scope and limits

The source-derived catalog checks stored Setup fields and item references,
Instrument fields, MIDI-list fields and arpeggiator-list fields. Shared bits
and split fields are checked in record context. The fixed arpeggiator marker
is set for every arp probe and skipped for independent editing. Global MP1
samples cover the legal channel range and all channels. MP2 samples cover
unit IDs including the wildcard. Each master write is followed by a complete
image comparison.

The run uses main-bank records and samples values. It does not establish
auxiliary-bank addressing, panel interpretation, runtime MIDI behavior,
physical controls, protect behavior or production editor codec correctness.
Those require separate evidence. The report records pass, fail and skipped
checks and the build commit. The next agent reviews it with
`npm run review:verification` and records the limits of real hardware evidence.

## Record the result

Copy this into a short report. Fill in only what you observed. Use **Pass**,
**Fail** or **Not run** for the result. Leave private settings and raw files out
of the report.

```text
Date:
Unit software version:
App commit (page footer):
Browser and version:
Interface:
Check: Read all / Read ×3 / specific setting
Result: Pass / Fail / Not run
What happened:
Backup saved privately: Yes / No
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
