# Session 1 — read-only: baseline and parameter captures

This session reads the unit and captures how its memory image changes as you
set individual front-panel values. Follow the safety rules in
[README.md](README.md) first: back up to `backups/`, protect switch on, stop
on any unexpected reply.

## A. Procedure

1. Power the unit up and note the software version from its power-up
   display. Also note the version string in the page footer.
2. Back up the unit before anything else: download its current state and
   save the files under `backups/`. Do not continue until the backup is saved.
3. Open the deployed capture page —
   <https://webmidiboard-org.github.io/WebMIDIBoard/> — pick the unit's input and
   output ports, click **Connect**, and wait for the unit ID in the status line.
4. Click **Read ×3**. The page compares the three reads; they must be
   identical. If they differ, stop and find out why (a loose cable, a unit in
   the middle of saving), then read again until the comparison is identical.
5. Type `s1-baseline` into the label field and click **Download .bin**,
   **Download .syx**, and **Download .log**. These three files are the
   session's baseline.
6. Fill in the panel truth (part C) from the front panel, while the unit is
   still in exactly the state you just read.
7. Pick scratch items: one Setup and one Instrument you do not want to keep.
   Every part-B change goes into these, never into an item in use. After the
   session, restore both from the `backups/` files.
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
| `itemref-bank` | scratch Setup, list item 1: change its bank to the other one | 1 |
| `itemref-number` | scratch Setup, list item 1: set its number to a different Setup | 1 |
| `itemref-aflag` | scratch Setup, list item 1: toggle its A flag | 1 |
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
| Setup (scratch): list items 2–30 — bank, number, A flag | |
| Setup (scratch): P1 left split point, P2 right split point | |
| Setup (scratch): P26 tempo | |
| Instrument (scratch): P1 channel, P2 program, P3 transposition | |
| Instrument (scratch): P4 mono count, P5 mono/poly, P6 omni, P10 velocity option, P47 fixed velocity | |
| Instrument (scratch): P14/P16 wheel, P17/P18 slider, P19/P20 pedal destinations | |
| Instrument (scratch): P22/P26/P30/P34 button, P37/P40 piano pedal destinations | |
