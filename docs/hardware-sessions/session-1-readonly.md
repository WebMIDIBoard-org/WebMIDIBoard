# Session 1 — read-only: baseline and parameter captures

This session reads the unit and captures how its memory image changes as you
set individual front-panel values. Follow the safety rules in
[README.md](README.md) first: back up to `backups/`, keep the protect switch on during reads, and stop
on any unexpected reply. Panel saves and item additions/deletions require
temporarily switching Memory Protect off; see the button instructions below.

## A. Procedure

1. Power the unit up and note the software version from its power-up
   display. Also note the version string in the page footer.
2. Keep Memory Protect ON. Open the deployed capture page —
   <https://webmidiboard-org.github.io/WebMIDIBoard/> — pick the unit's input and
   output ports, click **Connect**, and wait for the unit ID in the status line.
3. Click **Read all**, label the backup, and download `.bin`, `.syx` and
   `.log` into `backups/`. Do not continue until the backup is saved.
4. Click **Read ×3**. The page compares the three reads; they must be
   identical. If they differ, stop and find out why (a loose cable, a unit in
   the middle of saving), then read again until the comparison is identical.
5. Type `s1-baseline` into the label field and click **Download .bin**,
   **Download .syx**, and **Download .log**. These three files are the
   session's baseline.
6. Choose a scratch Setup and an unused scratch Instrument. Instruments can
   be shared by multiple Setups. Select only items whose contents you can
   overwrite and restore. Master parameters affect the whole unit.
7. Fill in the panel truth (part C) from the front panel for those scratch
   items while the memory still matches the baseline. Restore each original
   value after its capture and verify the final state against the backup.
   Keep the backup for recovery.
8. Work through part B, in row order. For each row: type the row's label into
   the label field; make exactly that one front-panel change; click
   **Read all**; download `.bin`, `.syx`, and `.log`; then undo the change
   (back to the part-C value) before the next row. If the parameter is already
   at the row's value, set any other value of the same parameter and note the
   substitution in the report. If a read fails or the unit answers
   unexpectedly, stop: undo the change and record the exchange in the report.
9. After the last row, read once more and save the files as `s1-restored`;
   they must match `s1-baseline` except for anything you deliberately left
   changed.
10. Move every capture file into `test/fixtures/hw/` and commit it (you decide
    what to commit — see the README: the files contain the unit's current
    data). Write the session report under `reports/`: version, captures taken,
    anything unexpected.

## B. Capture list

Tier 1 rows are required; Tier 2 rows are optional and may be skipped (the
analysis then marks those facts unverified). Every row changes exactly one thing
relative to the baseline; type the row's label into the label field before the
read — it names the files you download.

| label | front-panel change (parameter and value) | tier |
| --- | --- | --- |
| `s1-baseline` | no change — the unit as it is now (the part-A read) | 1 |
| `tempo-40` | scratch Setup: tempo (P26) = 40 | 1 |
| `tempo-999` | scratch Setup: tempo (P26) = 999 | 1 |
| `tempo-100` | scratch Setup: tempo (P26) = 100 (a segment boundary) | 1 |
| `tempo-510` | scratch Setup: tempo (P26) = 510 (a segment boundary) | 1 |
| `p21-1` | scratch Setup: P21 latch control source = 1 (right pedal) | 1 |
| `p21-2` | scratch Setup: P21 = 2 (left pedal) | 1 |
| `p21-3` | scratch Setup: P21 = 3 (button 3) | 1 |
| `p21-4` | scratch Setup: P21 = 4 (button 4) | 1 |
| `p30-1` | scratch Setup: P30 shift-limit option = 1 (stop at limit) | 1 |
| `p30-4` | scratch Setup: P30 = 4 (bipolar bounce, hard) | 1 |
| `p30-7` | scratch Setup: P30 = 7 (bipolar bounce, floating) | 1 |
| `p20-0` | scratch Setup: P20 arpeggiator region = 0 (entire keyboard, off) | 1 |
| `p20-7` | scratch Setup: P20 = 7 (entire keyboard, on) | 1 |
| `p22-0` | scratch Setup: P22 latch mode = 0 (latching off) | 1 |
| `p22-4` | scratch Setup: P22 = 4 (automatic) | 1 |
| `dest-lwheel-0` | scratch Instrument: left-wheel destination (P14) = 0 (off) | 1 |
| `dest-lwheel-125` | scratch Instrument: P14 = 125 (pitch bend down) | 1 |
| `dest-btn1-0` | scratch Instrument: button 1 destination (P22) = 0 (off) | 1 |
| `dest-btn1-1` | scratch Instrument: P22 = 1 (sends CC 0) | 1 |
| `dest-btn1-121` | scratch Instrument: P22 = 121 (sends CC 120) | 1 |
| `dest-btn1-122` | scratch Instrument: P22 = 122 (pitch bend) | 1 |
| `dest-btn1-128` | scratch Instrument: P22 = 128 (sequencer stop) | 1 |
| `itemref-bank` | scratch Setup, item 1: replace its reference with the same number in the other Instrument bank | 1 |
| `itemref-number` | scratch Setup, item 1: replace its reference with a different Instrument in the same bank | 1 |
| `itemref-aflag` | scratch Setup, item 1: switch between main and auxiliary bank for the same number (also changes bank) | 1 |
| `split-1` | scratch Setup: move the left split point (P1) a few keys | 1 |
| `slider-1` | scratch Setup: set the attack-velocity slider setting (P10) to any value different from the current one (0–10) | 1 |
| `inst1-chan` | scratch Instrument: set the MIDI channel (P1) to a channel different from the current one | 1 |
| `inst1-transp` | scratch Instrument: set the transposition (P3) to a value different from the current one (−99 to +99) | 1 |
| `master-mp1` | Master: set the MP1 program-change mapping to a value different from the current one (0–16, or 99 for all channels) | 1 |
| `master-mp2` | Master: set the MP2 SysEx unit ID to a value different from the current one (0–127) | 1 |
| `dest-btn1-123` | scratch Instrument: P22 = 123 (channel pressure) | 2 |
| `dest-btn1-124` | scratch Instrument: P22 = 124 (pitch bend up) | 2 |
| `dest-btn1-126` | scratch Instrument: P22 = 126 (sequencer start) | 2 |
| `dest-btn1-127` | scratch Instrument: P22 = 127 (sequencer continue) | 2 |
| `dest-rwheel-0` | scratch Instrument: right-wheel destination (P16) = 0 (off) | 2 |
| `dest-rwheel-125` | scratch Instrument: P16 = 125 (pitch bend down) | 2 |
| `tempo-102` | scratch Setup: tempo (P26) = 102 (a segment boundary) | 2 |
| `tempo-250` | scratch Setup: tempo (P26) = 250 (a segment boundary) | 2 |
| `tempo-255` | scratch Setup: tempo (P26) = 255 (a segment boundary) | 2 |
| `tempo-500` | scratch Setup: tempo (P26) = 500 (a segment boundary) | 2 |
| `p23-order` | scratch Setup: P23 play order — any value different from the current one (0–7) | 2 |
| `p24-gliss` | scratch Setup: P24 glissando — flip it (0 or 1) | 2 |
| `p25-shift` | scratch Setup: P25 note shift — a value different from the current one (−12 to +12) | 2 |
| `p29-limit` | scratch Setup: P29 note-shift limit — a value different from the current one (1–88) | 2 |

Any other parameter may be captured the same way (one change, one read, one
label, undo); parameters never captured stay unverified.

## Panel button instructions for part B

These sequences follow the *Kurzweil MIDIBOARD Musician's Guide*, sections 3–5
(especially printed pp. 46–50, 67–70, 86–88 and 91–93). Printed page numbers
are one less than the PDF page numbers in the supplied scan. The panel displays
are the check on each step. Stop and record any unexpected display or reply.

### Before each capture

1. Complete the backup and baseline in part A. Record the original values in
   part C. Select scratch items only after confirming they can be overwritten.
2. Record the original value of each parameter before changing it, including
   values not listed in part C. Use the mode entry below for the row. `SHFT` is a prefix. Press it, release
   it, then press the button whose shifted name is shown. Enter numbers using
   the numeric keypad. Do not hold SHFT down.
3. Make the one change, then save as described below. Switch Memory Protect
   **OFF only for the save or item operation**, then switch it **ON** again
   before reading. The manual requires Protect OFF for these memory changes.
4. In the capture page, enter the row label, click **Read all**, then download
   `.bin`, `.syx` and `.log`. The read covers the whole memory image.
5. Restore the original panel value using the same mode and button sequence,
   save it, and turn Protect ON. Re-enter the mode to verify the original
   value before proceeding. For item references, reverse the add/delete
   operations and verify the original order. Master parameters are global.
   If the read fails or replies unexpectedly, stop and record the exchange.

### Setup parameter mode

- From PLAY: `SHFT SETUP <scratch Setup number> EDIT`. Confirm the Setup
  number and the steady EDIT LED. If needed, use `ENTR` to confirm the
  flashing Setup number before EDIT.
- Enter Setup Parameter Edit: `SHFT INS/CH 0 ENTR`. Instrument 0 selects
  the Setup parameters. The EDIT LED stays lit.
- Use the matching row below. The keypad selection makes VALUE/PROG flash.
  Enter the value and press ENTR. Alternatively use the VALUE/PROG arrows
  and check the displayed value. To save, set Protect OFF, press
  `SHFT SAVE`, wait for the display to flash, then `SHFT SAVE` again.
  Turn Protect ON. Exit with `SHFT QUIT` twice as needed to return to PLAY.
- For `split-1`, the manual also allows selecting P1, pressing
  `SHFT VAL/PG`, striking the desired key, then ENTR. Keep P1 at or below
  P2. The keypad value is a MIDI note number.
- For negative P25 values, use VALUE/PROG arrows to reach the signed value.
  For tempo, check the displayed BPM after entry. The panel rounds to its
  supported steps. Choose a different value and note it if already at target.

### Instrument parameter mode

- From PLAY: `SHFT SETUP 0 ENTR <scratch Instrument number> ENTR EDIT`.
  This selects Setup 0 and then the Instrument. For an auxiliary Instrument,
  use `SHFT BANK 2` while the Instrument number is flashing, before entering
  the number. Confirm the bank and steady EDIT LED. Use `SHFT BANK 1` for
  the main bank if necessary.
- Select the parameter and value using the row below. For a negative P3,
  select P3, press ENTR to leave the value prompt unchanged, then use
  VALUE/PROG decrement to reach the desired negative value. Positive values
  can be entered on the keypad.
- Save back to the **same scratch Instrument** with Protect OFF:
  `SHFT SAVE SHFT SAVE`, waiting for the flashing display between presses.
  Do not enter another Instrument number during the save. Turn Protect ON.
  Saving an Instrument affects every Setup that references it. Use
  `SHFT QUIT` twice if prompted to discard any unsaved edits and exit.

### Master parameter mode

- From PLAY: press `SHFT`, then either the increment or decrement button
  under SETUP. Confirm `MP` in the SETUP display.
- Select P1 or P2 and enter the value using the rows below. With Protect OFF,
  press `SHFT SAVE SHFT SAVE` and wait for the flashing display between
  presses. Turn Protect ON and exit with `SHFT QUIT`.
- MP2 changes the unit ID. Reconnect or probe again if the capture page
  needs the new ID. Record the old ID first and restore it after the capture.

### Button presses by label

The `s1-baseline` row uses part A with no panel edit. Each sequence below
starts in the indicated edit mode above. Replace angle-bracketed values with
your chosen number. Save, capture and restore after **each** row.

| Label | Mode | Button presses |
| --- | --- | --- |
| `tempo-40` | Setup | `SHFT PARAM 2 6 ENTR 4 0 ENTR` |
| `tempo-999` | Setup | `SHFT PARAM 2 6 ENTR 9 9 9 ENTR` |
| `tempo-100` | Setup | `SHFT PARAM 2 6 ENTR 1 0 0 ENTR` |
| `tempo-510` | Setup | `SHFT PARAM 2 6 ENTR 5 1 0 ENTR` |
| `p21-1` | Setup | `SHFT PARAM 2 1 ENTR 1 ENTR` |
| `p21-2` | Setup | `SHFT PARAM 2 1 ENTR 2 ENTR` |
| `p21-3` | Setup | `SHFT PARAM 2 1 ENTR 3 ENTR` |
| `p21-4` | Setup | `SHFT PARAM 2 1 ENTR 4 ENTR` |
| `p30-1` | Setup | `SHFT PARAM 3 0 ENTR 1 ENTR` |
| `p30-4` | Setup | `SHFT PARAM 3 0 ENTR 4 ENTR` |
| `p30-7` | Setup | `SHFT PARAM 3 0 ENTR 7 ENTR` |
| `p20-0` | Setup | `SHFT PARAM 2 0 ENTR 0 ENTR` |
| `p20-7` | Setup | `SHFT PARAM 2 0 ENTR 7 ENTR` |
| `p22-0` | Setup | `SHFT PARAM 2 2 ENTR 0 ENTR` |
| `p22-4` | Setup | `SHFT PARAM 2 2 ENTR 4 ENTR` |
| `split-1` | Setup | `SHFT PARAM 1 ENTR <note number> ENTR` |
| `slider-1` | Setup | `SHFT PARAM 1 0 ENTR <0–10> ENTR` |
| `tempo-102` | Setup | `SHFT PARAM 2 6 ENTR 1 0 2 ENTR` |
| `tempo-250` | Setup | `SHFT PARAM 2 6 ENTR 2 5 0 ENTR` |
| `tempo-255` | Setup | `SHFT PARAM 2 6 ENTR 2 5 5 ENTR` |
| `tempo-500` | Setup | `SHFT PARAM 2 6 ENTR 5 0 0 ENTR` |
| `p23-order` | Setup | `SHFT PARAM 2 3 ENTR <0–7> ENTR` |
| `p24-gliss` | Setup | `SHFT PARAM 2 4 ENTR <opposite of current 0 or 1> ENTR` |
| `p25-shift` | Setup | `SHFT PARAM 2 5 ENTR <different value from 0 to 12> ENTR` |
| `p29-limit` | Setup | `SHFT PARAM 2 9 ENTR <different value from 1 to 88> ENTR` |
| `dest-lwheel-0` | Instrument | `SHFT PARAM 1 4 ENTR 0 ENTR` |
| `dest-lwheel-125` | Instrument | `SHFT PARAM 1 4 ENTR 1 2 5 ENTR` |
| `dest-btn1-0` | Instrument | `SHFT PARAM 2 2 ENTR 0 ENTR` |
| `dest-btn1-1` | Instrument | `SHFT PARAM 2 2 ENTR 1 ENTR` |
| `dest-btn1-121` | Instrument | `SHFT PARAM 2 2 ENTR 1 2 1 ENTR` |
| `dest-btn1-122` | Instrument | `SHFT PARAM 2 2 ENTR 1 2 2 ENTR` |
| `dest-btn1-128` | Instrument | `SHFT PARAM 2 2 ENTR 1 2 8 ENTR` |
| `inst1-chan` | Instrument | `SHFT PARAM 1 ENTR <different channel 1–16> ENTR` |
| `inst1-transp` | Instrument | `SHFT PARAM 3 ENTR <different value from 0 to 99> ENTR` |
| `dest-btn1-123` | Instrument | `SHFT PARAM 2 2 ENTR 1 2 3 ENTR` |
| `dest-btn1-124` | Instrument | `SHFT PARAM 2 2 ENTR 1 2 4 ENTR` |
| `dest-btn1-126` | Instrument | `SHFT PARAM 2 2 ENTR 1 2 6 ENTR` |
| `dest-btn1-127` | Instrument | `SHFT PARAM 2 2 ENTR 1 2 7 ENTR` |
| `dest-rwheel-0` | Instrument | `SHFT PARAM 1 6 ENTR 0 ENTR` |
| `dest-rwheel-125` | Instrument | `SHFT PARAM 1 6 ENTR 1 2 5 ENTR` |
| `master-mp1` | Master | `SHFT PARAM 1 ENTR <different value 0–16 or 99> ENTR` |
| `master-mp2` | Master | `SHFT PARAM 2 ENTR <different ID 0–127> ENTR` |

### Setup item references

The MIDIBOARD stores Instrument or MIDI-list references in the eight Setup
slots. A reference cannot point to another Setup. The displayed `A` marks
the auxiliary bank, so a bank change and an A-flag change for the same number
produce the same reference change. The three labels remain separate captures
for the existing checklist. Record this limitation in the report.

The manual provides add/delete operations, and these save immediately. Use a
scratch Setup with at least two Instruments so deleting item 1 does not remove
the last Instrument. Record all occupied slots and their order first. Check
that the intended replacement is absent. The first empty slot receives an
added item, so verify the order after every operation.

1. From PLAY press `SHFT SETUP <scratch Setup number> EDIT`. Turn Protect OFF.
2. To delete the original item, press
   `SHFT INS/CH <original number> SHFT DEL`. Select
   `SHFT BANK 1` or `SHFT BANK 2` while the number is flashing if needed,
   before entering the number. The display flashes as a warning. Press
   `SHFT DEL` again to confirm, or `SHFT CANC` to cancel.
3. To add its replacement, press `SHFT INS/CH`, then
   `SHFT BANK 1` or `SHFT BANK 2`, then `<replacement number> ENTR`.
   Confirm the displayed bank and resulting order. Turn Protect ON and exit
   with EDIT or `SHFT QUIT`.
4. For `itemref-bank`, use the original number in the other bank. For
   `itemref-number`, use a different Instrument number in the original bank.
   For `itemref-aflag`, use the same bank-switch sequence as `itemref-bank`.
   Capture each label separately.
5. To restore, repeat the delete/add procedure with replacement and original
   exchanged. Verify the entire slot order. If the slot cannot be reproduced
   with the available free slots, stop and record it rather than changing
   other references without documenting them.

## C. Panel truth

Fill this in from the front panel while the unit is in exactly the state of the
`s1-baseline` read — write down what the panel shows; do not convert or guess.
Copy the finished table into the session report.

| What the panel shows | Value |
| --- | --- |
| Unit software version (power-up display) | |
| Master: MP1 program-change mapping | |
| Master: MP2 SysEx unit ID | |
| Setup (scratch): list item 1 — bank, number, A flag | |
| Setup (scratch): remaining item slots 2–8 — bank, number, A flag, or empty | |
| Setup (scratch): P1 left split point, P2 right split point | |
| Setup (scratch): P10 attack velocity | |
| Setup (scratch): P20–P26, P29–P30 | |
| Instrument (scratch): P1 channel, P2 program, P3 transposition | |
| Instrument (scratch): P22 button 1 destination | |
| Instrument (scratch): P4 mono count, P5 mono/poly, P6 omni, P10 velocity option, P47 fixed velocity | |
| Instrument (scratch): P14/P16 wheel, P17/P18 slider, P19/P20 pedal destinations | |
| Instrument (scratch): P22/P26/P30/P34 button, P37/P40 piano pedal destinations | |
