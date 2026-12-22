# Hardware capture and results

Use this guide to read a MIDIBOARD and record what happened. The capture
controls only read the unit. The separate verification page writes scratch records. A full read contains your settings, so keep the downloaded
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

## Automated hardware verification

Open the published site and select **Hardware verification** from the main
navigation. The page is included in the same GitHub Pages build as the editor.
The run writes to selected main-bank scratch records. MIDI writes may bypass
Memory Protect. Keep the unit idle and do not disconnect it during the run.

1. Connect the two MIDI cables and select the ports as described above. Click
   **Connect** and allow SysEx access.
2. Choose expendable Setup, Instrument, MIDI-list and arpeggiator-list slots.
   The two list slots must differ. The suggested slots are editable.
   Optionally enter the firmware version shown at startup.
3. Click **Prepare backup**. The page reads the full image twice and checks
   that both reads match and the checksum and v3 marker are valid.
4. Click **Download test backup .bin** and save it privately outside the repo.
   Check **I saved the private backup**, then click **Run verification**.
5. Wait for the result. The page writes sampled values for each documented
   field, reads back the entire scratch record after each write, restores each
   record, and checks the full image at the end. It may take several minutes.
6. Click **Download verification report**. Save the JSON file as
   `docs/hardware-verification/report.json` in the WebMIDIBoard repository.
   Review it for private information before committing. Never commit the
   backup, SysEx dumps or session logs.

The report records pass, fail or skipped for each sample and restoration
check. It includes the build commit and the selected scratch slots. If a
write, reply or comparison fails, the page stops sending writes and produces
a report with remaining tests skipped. A failed or interrupted run can leave
a scratch record changed. Keep the backup, inspect the unit and use an
established recovery procedure before another run. The page does not attempt
automatic recovery after a failure.

### Scope and limits

The source-derived catalog in `src/verification/catalog.ts` covers stored
Setup fields and item references, Instrument fields, MIDI-list fields and
arpeggiator-list fields. Shared bits and split fields are tested in their
record context. Values are representative samples, including tempo boundaries.
The fixed arpeggiator marker is set for every arp probe and reported as
skipped for independent editing.

The global master parameters have no scratch slot and are skipped. Changing
the SysEx ID can interrupt communication. The run uses main-bank records and
does not exercise every slot, auxiliary-bank addressing, panel editing,
runtime MIDI behavior, physical controls, or the protect switch. It checks
storage and transport. The future editor codecs still need independent
source-vector tests and comparison with these probes. A passing read-back
alone cannot establish how the panel interprets a byte.

After the report is saved, the agent reviews it with
`npm run review:verification`, investigates failures and skipped coverage,
and updates the layout evidence and implementation plan. Only real hardware
observations may be tagged `hw`.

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

The automated verification page performs the scratch write checks described
above. Bulk restore and physical protect behavior remain separate checks.
Do not rely on Memory Protect to block MIDI writes.

The [session log format](hardware-sessions/log-format.md) is for developers
working with recorded MIDI messages.
