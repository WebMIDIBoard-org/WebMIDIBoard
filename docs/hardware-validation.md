# Hardware capture and results

Use this guide to read a MIDIBOARD and record what happened. The capture page
only reads the unit. A full read contains your settings, so keep the downloaded
files private.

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

For an approved write test, validate the private backup first, use an expendable
scratch slot, read back the change, restore the original and verify it. Stop on
any unexpected reply. Do not rely on Memory Protect to block MIDI writes.
Bulk restore requires the owner's approval and a recovery plan.

The [session log format](hardware-sessions/log-format.md) is for developers
working with recorded MIDI messages.
