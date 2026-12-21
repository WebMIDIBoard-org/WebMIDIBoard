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
   <https://seanrutsch.github.io/WebMIDIBoard/> — pick the unit's input and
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
