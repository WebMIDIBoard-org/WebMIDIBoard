# Kurzweil MIDIBoard — Onboard Editing Capabilities

> **Purpose.** Catalog the device's complete onboard editing capabilities as design
> guidance for the WebMIDIBoard editor.
> **Audience.** Maintainers and the authors of the web app's editing features; not
> end users.
> **Status.** Normative reference. Derived from the MIDIBoard v3.0 user manual
> (`doc`) and cross-checked against the v3.0 firmware source (`src`); the firmware
> wins where the two disagree, and each discrepancy is noted in place.

This document catalogs the complete onboard editing capabilities of the original Kurzweil
MIDIBoard, in **design guidance for scaffolding WebMIDIBoard**: what objects exist in
the device's memory, how they are edited on the original panel, every parameter with its
range and default, what the edited values do at runtime, how data is persisted on the
device, and which capabilities map onto which proposed web modules.

**What WebMIDIBoard is (and is not).** WebMIDIBoard is a web application that
**interfaces with the user's own MIDIBoard over WebMIDI and edits its Setups,
Instruments, MIDI lists, and other parameters** — a remote editor for real hardware. It
does *not* re-implement the MIDIBoard in the browser: the user's physical device remains
the controller, and the app talks to it (primarily via SysEx, Section 6.4) to read and
write the device's memory. Everything in this document describes *the device*; each
section closes with how that capability is surfaced to, or handled by, the web app.

**Source.** All facts here come from the MIDIBoard user manual (software version 3.0),
OCR-converted to Markdown. The manual is paraphrased and normalized, not quoted. Parameter
values, defaults, factory contents, and error codes were additionally cross-checked against
the v3.0 firmware source (seanrutsch/MIDIBoard_Source, 65C02 assembly); where the firmware
contradicts the manual — or an OCR artifact misled a manual chart — this document follows
the **firmware** (it defines what a user's actual v3.0 unit does and what a factory restore
must write) and notes each discrepancy at the affected value.

**Scope note.** The MIDIBoard is a standalone master controller. Its onboard editing
always targets its *own* memory (Setups, Instruments, MIDI lists, Master Parameters). It
never edits patches or data on slave devices — slaves only *receive* whatever the edited
objects define. The web app therefore needs no concept of "editing a synth" either: it
edits the MIDIBoard's memory over WebMIDI, and this document also records what those
edited values do when the MIDIBoard itself performs (Sections 5–8).

## 1. Hardware Input Model (What Feeds the Editor)

The original device's entire editing surface is a numeric keypad plus displays:

- **Numeric keypad:** digits 0–9, SHFT, and ENTR. Keypad entry is `SHFT - <function> -
  <value(s)> - ENTR`; the VALUE/PROG display flashes to prompt for input. Pressing ENTR
  with no digits entered confirms the displayed value unchanged.
- **Four display sections** (each with increment/decrement buttons): SETUP, INSTR/CH,
  PARAM, VALUE/PROG. Flashing indicates an editable field; a two-digit code plus "err"
  in the PARAM/VALUE displays indicates an error (Section 7).
- **Function buttons:** EDIT, TO CASS, FROM CASS, IMMED ACC, ARPEGGIATOR, ALL NOTES OFF,
  INST SOLO / MUTE, MIDI MERGE, BANK 1/2/3 (bin banks), plus the MEMORY PROTECT physical
  switch.

Control sources that edited objects can assign (12 assignable outputs, per the manual's
feature list):

| Source | Type | Instrument parameters that configure it |
| --- | --- | --- |
| Button 1–4 (front panel) | Switch, momentary or toggle per Setup | P21/25/29/33 (mode), P22/26/30/34 (destination), on/off values |
| Right pedal / Left pedal | Switch, auto-calibrated at power-up | P37/P40 (destination), on/off values |
| Left wheel / Right wheel | Continuous, up to two simultaneous destinations (dual-dest mode) | P13/P15 (mode), P14/P16 (primary destination), P43/P44 (secondary) |
| Slider A / Slider B | Continuous | P17/P18 (destination); additionally usable by the Arpeggiator's tempo and velocity sources |

The keyboard itself is 88 keys (MIDI notes 21–108, A0–C8) with per-key velocity and
per-key polyphonic pressure. Two split points divide it into lower / middle / upper
regions (Section 4.1). Five front-panel **performance response sliders** — Attack
Velocity, Release Velocity, Touch, Pressure Sensitivity, Retrigger Threshold — are
programmable per Setup (Setup Parameters 10–14) and also serve as real-time controls for
arpeggiator velocity.

The web app cannot drive this panel directly; Section 3.9 maps each of these patterns
onto the conventions its own UI uses instead.

## 2. Memory Model and Object Graph

### 2.1 Setup Memory Contents

The MIDIBoard's user-programmable storage is a fixed **8192-byte, battery-backed** RAM
region ("Setup memory") covered by a global checksum (it protects against power-loss
corruption; see error 05/06 in Section 7). It contains:

| Object | Count | Addressing (as displayed) | Notes |
| --- | --- | --- | --- |
| Setup | 99 | 1–99 | Composite object (Section 2.2) |
| Instrument, main bank | 89 | 1–89 | Fixed 48-parameter record (Section 4.2) |
| Instrument, auxiliary bank | 89 | A1–A89 (via SHFT-BANK2) | Same record format; "A" flashes in the display for auxiliary items |
| MIDI list, main bank | 10 | 90–99 | Fixed 30-parameter record (Section 4.4) |
| MIDI list, auxiliary bank | 10 | A90–A99 (via SHFT-BANK2) | Includes the specialized 27-parameter Arpeggiator note-list format (Section 4.5) |
| Master Parameter | 2 | MP1–MP2 | Receive Program Change map; SysEx unit ID (Section 4.3) |

Because every object is a fixed-size record, the app's mirror of this memory
(Section 2.5) needs no size management — only count limits (99 Setups; 89 Instruments
per bank; 10 lists per bank).

**Memory Protect.** A physical switch must be OFF for *any* write to Setup memory
(adding/deleting items, saving any parameter group). Attempts while ON raise `40 err`.
The web app cannot read or set this physical switch, so it must handle writes that the
device rejects with `40 err` by telling the user to toggle the switch on the unit (and
may keep an optional client-side gate of its own; Sections 6.2 and 7).

### 2.2 Setups

A Setup stores:

1. **Item index** — up to eight slots holding any *combination* of Instruments, MIDI
   lists, and Arpeggiator note lists. Slots are positional (1–8) with gaps allowed;
   newly added items always go into the **lowest free slot**. A Setup must always contain
   at least one Instrument (deleting the last raises `45 err`).
2. **Two split points** — MIDI note numbers 21–108 that define the lower / middle / upper
   keyboard regions. Each split is the *lowest note of the region above it* (e.g. splits
   at 48 and 84 give lower = A0–B2, middle = C3–B5, upper = C6–C8).
3. **Five performance-slider settings** — Setup Parameters 10–14 (Section 4.1).
4. **One Arpeggiator parameter set** — Setup Parameters 20–30 (Section 4.1).

Ordering rules that matter for both the hardware and the web UI:

- The **Lead Instrument** is the item in the lowest-numbered slot. It defines the
  momentary/toggle modes of Buttons 1–4 for *all* Instruments in the Setup (conflicting
  button modes are not allowed). Its pressure map also governs how the Arpeggiator
  interprets mono pressure.
- If several items in one Setup are assigned to the same MIDI channel, conflicting
  parameter values resolve to the **highest-numbered slot** — its data is sent last on
  Setup recall and therefore wins.
- **Setup 0** is not a stored object: it is the entry point for non-Setup editing
  (selecting an Instrument to edit, or entering a MIDI list number).

### 2.3 Instruments — Shared Objects

An Instrument is the group of 48 parameters in Section 4.2, stored once and referenced
by any number of Setups. **Editing an Instrument changes every Setup that uses it.** This
asymmetry — Setup parameters are local to one Setup, Instrument parameters are global —
is the single most important mental model for the app's save semantics: a Save in the
UI writes that record into device memory (Section 6.4), and an Instrument save silently
re-affects every Setup that references it, on the user's hardware.

### 2.4 Factory State (Default Content)

- Setups **1–11** ship preprogrammed as demonstrations (one to three Instruments each).
- Setups **12–99** are the documented "default Setup": Instrument 1 only; split points
  C3 (48) and C6 (84); the documented default Arpeggiator parameters; all five
  performance sliders set to "use slider position".
- **Instrument 1** is the "Default Instrument"; its values are the documented defaults
  for all 48 parameters in Section 4.2.

Non-default values of the factory demonstration Setups (the reference data for an app
"factory restore" action, which writes this content to device memory):

| Setup | Contents (only non-default values listed) |
| --- | --- |
| 1 — Default | Splits 48/84; all sliders "use position"; arp P20 = 0, P21 = 4, P22 = 0, P23 = 0, P24 = 0, **P25 = +12**, P26 = 1, P27 = 7, P28 = 1, P29 = 12, **P30 = 3**. Contains Instrument 1 only. The v3.0 factory record differs from the default template (Setups 12–99) only in P25; every other value listed is the documented default. |
| 2 — Three-way split (48/78) | Inst 2: ch 2, +12 transpose, lower region only; left pedal = sustain per v3.0 firmware (the manual's body text says "no sustain" — stale), left wheel off (no pitch bend). Inst 3: middle region. Inst 4: ch 3, −12 transpose, upper region; left pedal = sustain. Arp: P20 = 7 (on, entire kbd), P21 = 4, P22 = 1 (latch with overplay). |
| 3 — Two-way layer (48/84) | Slider A → volume of Inst 5 (ch 2); Slider B → volume of Inst 6 (ch 1); buttons on both = sequencer Start/Stop/Continue. P26 = 380 (fixed tempo). |
| 4 — Breath | Inst 9: P12 = 3 (mono pressure → modulation). Setup pressure-sensitivity slider = 10. |
| 5 — Poly pressure | Inst 10: P11 = 1, P12 = 0. Setup pressure-sensitivity slider = 3. |
| 6 — Pitch bend on pressure | Inst 11 (ch 2): P12 = 125 (= MIDI#124 bend down). Setup pressure-sensitivity slider = 10. |
| 7 — Mono layer | Inst 1 (basic) + Inst 12 (ch 2, mono mode, no sustain pedal). |
| 8–11 — Arpeggiator demos (arp on in each) | S8: P20 = 4 (lower, on), Inst 2 + Inst 8, list #90, P22 = 1 (latch with overplay), P28 = 5 (Slider B), 380 bpm. S9: P20 = 6 (upper, on), Inst 4 (−12) + Inst 7, list #91, P22 = 3 (latch and add), shift +12 / limit 12, P30 = 4 (bounce ±12), P28 = 5 (Slider B), 710 bpm, duration = 1/3 beat. S10: P20 = 7 (entire kbd, on), Inst 1 + list #92 (diminished-7th chord), P22 = 1, shift +3 / limit 12 (one octave) / bidirectional bounce — arpeggiates up and down indefinitely, 710 bpm. S11: P20 = 7 (entire kbd, on), Inst 1 + list #93 (Db major), P22 = 3, shift +12 / limit 36 (three octaves) / stop-at-limit — repeats in octaves for three octaves, then stops; 840 bpm. |

Note: in the manual's Appendix 1 charts, Setups **10 and 11 are transposed** — the
"SETUP 10" chart prints Setup 11's arpeggio values (latch mode, shift, tempo, limit,
limit option) and vice versa. The values above follow the v3.0 firmware factory records,
which agree with the manual's own *body text* (page 145).

### 2.5 App-Side Data Model (Mirror of Device Memory)

The device memory is the source of truth. The app keeps a local mirror with a
TypeScript-shaped model like this (names only — the stack is not chosen yet), synced to
and from the device over SysEx (Section 6.4):

```text
MasterParams   { receiveProgramChange: 0..16|99; sysexUnitId: 0..127 }

MidiList       { bank: 'main' | 'aux'; number: 90..99; kind: 'midi' | 'arpNote';
                 byteCount: 0..28; channelModifier: 0..16; bytes: Hex[28];
                 /* arpNote variant: noteCount, flag(=99), notes[16], lastVelocity,
                    velocityPairs[8] */ }

Instrument     { bank: 'main' | 'aux'; number: 1..89; params48: {...} }   // Section 4.2

Setup          { number: 1..99;
                 items: (InstrumentRef | MidiListRef)[8];   // positional, gapped OK
                 leftSplit: 21..108; rightSplit: 21..108;
                 sliders5: {...};        // P10–P14
                 arp: {...} }            // P20–P30
```

- Banked references should be stored as `{ bank, number }` pairs; display the `A` prefix
  for auxiliary items (mirrors the hardware display behavior).
- The JSON serialization of these objects is the app's *local cache and backup file* —
  a convenience, not storage: the user's work lives in the MIDIBoard. The SysEx binary
  (Section 6.4) is the live sync channel and the round-trip path to hardware.

## 3. Edit Modes and Interaction Model

### 3.1 Mode Overview

| Mode | Entered by (PLAY mode) | What it edits | Save behavior |
| --- | --- | --- | --- |
| SETUP EDIT | SHFT-SETUP, `#`, EDIT | Item index of one Setup (add/delete items) | **Auto-saved** per action; no explicit save step |
| SETUP PARAMETER EDIT | SHFT-SETUP, `#`, EDIT, then 0 + ENTR (or from a selected Setup) | The 25 existing Setup parameters of one Setup | Explicit: SHFT-SAVE twice; **unsaved values are lost on exit** |
| INSTRUMENT EDIT | SHFT-EDIT, 0, select Instrument — or from a selected Setup's displayed Instrument | The 48 parameters of one Instrument (in a buffer) | Explicit: save to same or new number (optional bank switch); buffered, unsaved values lost on exit |
| MASTER PARAMETER EDIT | SHFT + SETUP buttons ("MP" in display) | MP1, MP2 | Explicit: SHFT-SAVE twice; written to battery RAM |
| MIDI LIST EDIT | SHFT-SETUP, 0 + ENTR, then list `#` (90–99 / A90–A99; optional SHFT-BANK2) | The 30 parameters of one MIDI list (or its Arpeggiator note-list variant) | Explicit: SHFT-SAVE twice; SHFT-CANC between saves cancels |

All parameter changes are entered the same way: select the PARAM (increment/decrement
buttons or SHFT-PARAM-`#`-ENTR), then the VALUE/PROG display flashes for the new value
(buttons or keypad).

### 3.2 SETUP EDIT — Add / Delete Items

- **Add:** SHFT INS/CH, instrument or list number (bank switchable with SHFT-BANK1/2
  while the display flashes), ENTR. The new item is placed in the lowest free slot and
  written to memory immediately (Memory Protect must be OFF; a ninth item raises `43 err`,
  adding an already-present instrument raises `42 err`). After the action, the display
  resets to the Lead Instrument number.
- **Delete:** SHFT INS/CH, number, then SHFT DEL — the display flashes as a warning;
  SHFT-CANC aborts, SHFT-DEL confirms. Items not in the Setup raise `44 err`; deleting
  the last Instrument raises `45 err`.
- **Exit:** EDIT or SHFT-QUIT. Nothing else to save.

### 3.3 SETUP PARAMETER EDIT — Buffer with Explicit Save

Changes apply to the displayed values immediately, but **must be saved with
SHFT-SAVE → SHFT-SAVE** (first press flashes the whole display as a warning). Exiting
without saving silently discards changes; reselecting the Setup shows the old values.

### 3.4 INSTRUMENT EDIT — Draft Buffer with Live Compare

On entry, the Instrument's values are **copied into a buffer** and changes take effect
on the connected system in real time, while the stored values stay safe:

- **Compare:** after changing at least one parameter, pressing EDIT toggles the display
  (and the audible system state) between old and new values — a built-in A/B preview.
- **Cancel:** SHFT-QUIT (×2, with a flash warning) returns the unedited values.
- **Save to same number:** replaces the stored Instrument. The editor warns when
  Setups reference that number and lists each affected Setup before confirmation.
- **Save to a new number:** the editor recommends the first unreferenced number in
  the same bank, creating a clone without changing existing Setup references.
- Temporary value changes made outside edit mode are lost on the next Setup select;
  saving always requires entering INSTRUMENT EDIT first.

### 3.5 MASTER PARAMETER / MIDI LIST SAVE FLOWS

- **Master Parameters** (MP display): edit, then SHFT-SAVE → SHFT-SAVE; stored in
  battery RAM. MP2's value also appears in every SysEx message the device sends (Section 6).
- **MIDI lists:** select via Setup 0, edit the 30 parameters (Section 4.4), then
  SHFT-SAVE → SHFT-SAVE (SHFT-CANC between the two presses cancels). Hex bytes are
  entered as keypad digit *pairs* per nibble — the first pair becomes the leftmost hex
  character of the "H"-suffixed display, later pairs shift in from the right; entering
  four consecutive 0s clears a byte.

### 3.6 Arpeggiator Note-List Capture (Special Flow)

Arpeggiator note lists are recorded from *played notes*, not typed in:

1. Arpeggiator ON, then **Arp Immediate Access** (Section 3.8); SHFT-SAVE — the display
   flashes, arming a capture.
2. SHFT-INS/CH → list number (90–99 / A90–A99, display still flashing).
3. Play the notes to latch and activate the latch controller; SHFT-SAVE finishes — up
   to 16 note numbers plus packed velocities are written into the list.

The finished list is then added to a Setup like any other item (Section 3.2). Factory
Setups 8–11 use lists captured this way: if the latch source is on when such a Setup is
selected, arpeggiation starts immediately with the stored list.

### 3.7 Bin Banks (Setup Shortcuts)

Three banks of bin buttons select Setups as one-press shortcuts. To customize (Memory
Protect OFF): SHFT-BANK 1/2/3 → EDIT; select the bin (PARAM display); confirm (ENTR or
SHFT-SETUP); then enter the Setup number to store in that bin (ENTR saves, SHFT-CANC
aborts). Bins hold *Setup numbers only*.

### 3.8 Immediate Access (PLAY-mode "quick edit")

With the arpeggiator **off** and a multi-channel Setup selected, IMMED ACC shows
MIDI channel (1–16) + Program number (1–128) for the current Setup's channels:

- Channel selected via INSTR/CH buttons or SHFT-INS/CH-`#`(1–16)-ENTR; Program via
  VALUE/PROG buttons or SHFT-VAL/PG-`#`(1–128)-ENTR.
- Selecting a new Program sends it immediately on that channel only; selections are
  remembered per channel, and survive exiting Immediate Access.
- **Never persisted:** they are *not* written into the Setup; reselecting the Setup
  restores its original Program assignments. (Illegal channel/program entries raise
  `57` / `58 err`, Section 7.)

With the arpeggiator **on**, IMMED ACC instead shows a subset of Arp parameters — Latch
Mode, Play Order (as SETUP digits), Note Shift, Duration, Tempo. Changes are temporary
(like Immediate Access) until a Setup change or SHFT-SAVE → SHFT-SAVE into the current
Setup.

### 3.9 Web UI Implications

Because the app is a *remote* front-end for the device, its UI should feel like this
panel (Section 1) while every save becomes SysEx traffic to it (Section 6.4). The
device's patterns translate as follows:

| Hardware pattern | Web equivalent |
| --- | --- |
| Flashing display = field in edit; keypad entry then ENTR | Form fields with explicit commit (change event or Enter) |
| Double SHFT-SAVE as the confirm gesture | A single explicit "Save" (confirm dialog for destructive saves such as overwriting an Instrument in use); the write goes to device memory via SysEx |
| Instrument draft buffer + EDIT compare toggle | Draft state with A/B preview: temporarily write original vs. edited values into the device (and restore afterwards) so the user auditions their real chain |
| Auto-saved item add/delete (Setup EDIT) | Immediate write of the Setup's item index to device memory; requires the physical Memory Protect switch OFF on the unit |
| Unsaved values lost on exit (silent) | Unsaved-changes guard: prompt before leaving a parameter screen with uncommitted edits — an *improvement* over the hardware, since silent loss is a UX hazard |
| Memory Protect physical switch | Clear `40 err` handling: pause the write, tell the user to switch Memory Protect OFF on the unit, then retry; an optional client-side gate adds a fail-safe |
| `#NN err` two-digit display | Inline validation messages keyed to the conditions in Section 7 (non-destructive: highlight + explain instead of modal "err") |

## 4. Parameter Reference

Conventions: values are exactly what the keypad displays/enters (the OFFSET rule for
MIDI-destination parameters is covered in Section 5.3). "Default" = the documented
default value, which for Instruments equals factory Instrument 1 and for Setups equals
the default Setup (Setups 12–99). Ranges that looked ambiguous in the OCR manual are
resolved against the v3.0 firmware.

### 4.1 Setup Parameters (25 of 30 exist: P1, P2, P10–P14, P20–P30)

| # | Name | Range (as entered) | Default | Meaning |
| --- | --- | --- | --- | --- |
| 1 | Left split point | 21–108 | 48 (C3) | Lowest note of the middle region |
| 2 | Right split point | 21–108 | 84 (C6) | Lowest note of the upper region; must be ≥ P1, else `56 err` |
| 10 | Attack Velocity slider setting | 0, or 1–10 | 0 | 0 = use physical slider position; otherwise a fixed setting (1 = fully down … 10 = fully up) — slider input ignored |
| 11 | Release Velocity slider setting | 0, or 1–10 | 0 | Same form as P10 |
| 12 | Touch slider setting | 0, or 1–10 | 0 | Same form as P10 |
| 13 | Pressure Sensitivity slider setting | 0, or 1–10 | 0 | Same form as P10 |
| 14 | Retrigger Threshold slider setting | 0, or 1–10 | 0 | Same form as P10 |
| 20 | Arpeggiator region selection | 0–7 | 0 | Which keyboard region the Arp uses, and whether it is on or off when the Setup is selected: 0 entire kbd (off), 1 lower (off), 2 middle (off), 3 upper (off), 4 lower (on), 5 middle (on), 6 upper (on), 7 entire kbd (on) |
| 21 | Latch control source | 1–4 | 4 (Button 4) | Which switch controller latches notes: 1 right pedal, 2 left pedal, 3 Button 3, 4 Button 4. Switching on latches; off unlatches. If the source is in toggle mode (defined by the Lead Instrument), latching persists until toggled off |
| 22 | Latch mode | 0–4 | 0 | See table below |
| 23 | Play order | 0–7 | 0 (as played) | See table below; cycle length: 3 → 2n−2, 4 → 2n (n = latched notes) |
| 24 | Glissando on/off | 0–1 | 0 | When ON, the Arp plays a chromatic run of all notes between successive list notes, at the selected tempo |
| 25 | Note shift (per cycle) | −12…+12, negatives via complement entry (confirmed in firmware; Immediate Access shows the signed range) | **0** (factory Setup 1 uses +12) | Cumulative transpose applied to the whole list each completed cycle; continues until the P29 limit triggers a P30 behavior |
| 26 | Tempo source / rate | 1–14, or fixed 40–999 bpm | 1 (Slider A) | See table below. Fixed-rate scrolling steps: 1 bpm ≤100, 2 bpm to 250, 5 bpm to 500, 10 bpm to 999 |
| 27 | Note duration (arp notes) | 0, 1–9, 10–19 | 7 (1 beat) | See table below; clamped at high internal tempos — see Section 5.5 |
| 28 | Note-on velocity source (arp) | 0–7 | 1 (as played when latched) | See table below |
| 29 | Shift limit | 1–88 (the editor rejects 0) | **12** | Maximum semitone distance of the first cycle note from its original pitch before P30 applies |
| 30 | Limit option (at shift limit) | 1–7 | **3** | See table below |

**P22 Latch modes.** `0` Latching off — notes arpeggiate only while their keys are held;
releasing stops the arp (first key pressed resyncs the internal clock). `1` Latch with
Overplay — notes held when the latch source switches on latch; extra keys play normally
but do not latch or arpeggiate. `2` Latch with Arpeggiation — as 1, but extra keys
arpeggiate without latching. `3` Latch and Add — as 1, but extra keys are added to the
latched set ("how most arpeggiators work"). `4` Automatic — latching begins on the first
key and stays on until no key is held; all played notes latch (you can latch more notes
than you have fingers).

**P23 Play orders.** `0` As played; `1` Up (low to high); `2` Down; `3` Up-down, ends
not repeated — cycle = 2n−2; `4` Up-down, end notes repeated — cycle = 2n; `5` Random
A — equal probability per note, occasional repeats; `6` Random B — no note repeats until
all have played once (much rarer repeats); `7` Random C — random walk, each next note is
the adjacent-higher or adjacent-lower pitch in the cycle.

**P26 Tempo sources.** `1` Slider A (fully down = 40 bpm, fully up = 999); `2` Slider B;
`3` Control Pedal 1 (40–999); `4` Control Pedal 2; `5`–`13` external MIDI clock at
96 / 48 / 24 / 12 / 8 / 6 / 4 / 3 / 2 clocks per beat; `14` external clock, 1 cpb (MIDI
click sync). Values 5–13: a received MIDI **START** resets the internal clock counter to
1 (sequencer sync). `40–999` fixed bpm.

In Setup memory the tempo is stored **coded**, not as displayed bpm (firmware,
`MB_DISPSUBS.A` DISATPO): sources 0–13 (the display adds 1); fixed tempos on a
piecewise byte scale — coded 20–80 → displayed 40–100, 81–155 → 102–250 (step 2),
156–205 → 255–500 (step 5), 206–254 → 510–990 (step 10), 255 → 999. The app must
convert between panel bpm and the stored byte when reading or writing Setup memory
(Section 6.4).

**P27 Note durations.** `0` mono pressure in the active arp region (min pressure = 1/12
beat, max = 4 beats); `1` 1/12 beat; `2` 1/8; `3` 1/6; `4` 1/4; `5` 1/3; `6` 1/2;
`7` 1 beat; `8` 2 beats; `9` 4 beats; `10`–`17` = 50 / 75 / 100 / 150 / 200 / 300 /
500 / 750 ms; `18` 1 s; `19` 2 s.

**P28 Velocity sources.** `0` fixed (from the controlling Instrument's P47); `1` as
played when latched; `2` all arp notes use the most-recently-latched note's velocity;
`3` mono pressure in the active arp region (0–127, interpreted through the Lead
Instrument's P46 pressure map); `4` Slider A (down = 0, up = 127); `5` Slider B;
`6` Control Pedal 1; `7` Control Pedal 2. With values 1 or 2, the front-panel Attack
Velocity slider gives real-time control (the Arp records keystrike force; the slider
scales its interpretation to velocity).

**P30 Limit options.** `1` arpeggiation stops at the limit; `2` reset to zero, then
resume shifting; `3` unipolar bidirectional — bounce between 0 and the limit;
`4` bipolar bidirectional — continue through zero to −limit, bounce between ±limit
(example from the manual: shift 4 / limit 12 → cycles at 0, +4, +8, +12, +8, +4, 0, −4,
−8, −12, …); `5`–`7` floating versions of 2/3/4 — instead of resetting or reversing
exactly at the limit, the device measures how far the first note *overshot* the limit and
re-shifts that amount in the opposite direction (adds slight randomness).

### 4.2 Instrument Parameters (all 48)

| # | Name | Range (as entered) | Default | Meaning / behavior notes |
| --- | --- | --- | --- | --- |
| 1 | MIDI channel | 1–16 | 1 | Channel for this Instrument's traffic |
| 2 | Program number | 0, or 1–128 | 0 | 0 = send no Program Change on Setup select; otherwise sent once per recall |
| 3 | Transposition | −99…+99, negatives via complement entry — confirmed in firmware (`MB_STORAGE.A` ITRANSP "-99 TO +99") | 0 | Applied to all notes routed through this Instrument |
| 4 | Mono-mode channel count ("polyphony") | 1–16 | **1** | In mono mode, notes cycle across this many channels starting at P1; when all are in use the oldest note is dropped |
| 5 | Mono/poly mode | 0 = don't send, 1 = mono, 2 = poly | 2 | Sends the mode message on recall; see P4 for mono behavior |
| 6 | Omni mode | 0 = don't send, 1 = omni off (poly), 2 = omni on | 1 | Sends the corresponding system mode message on recall |
| 7 | Lower region active | 0–1 | 1 | Region gating vs the Setup's split points (Section 5.2) |
| 8 | Middle region active | 0–1 | 1 | Same |
| 9 | Upper region active | 0–1 | 1 | Same |
| 10 | Velocity option | 0–4 | 1 | See table below |
| 11 | Poly pressure (per-key) on/off | 0–1 | 0 | Independent per-key channel pressure, re-sent every 20 ms while a key is held |
| 12 | Mono pressure destination | 0–125 (offset rule applies) | 123 (= MIDI#122 channel pressure) | Key pressure routed to one destination |
| 13 | Left wheel mode | 0–3 | 0 (center = 64, normal) | See wheel-mode table below |
| 14 | Left wheel destination | 0, 1–125 (offset) — the editor caps at 125 | 122 (pitch bend, no offset) | Primary destination of the left wheel |
| 15 | Right wheel mode | 0–3 | 3 (dual destination) | Same set as P13 |
| 16 | Right wheel destination | same as P14 | 2 (= MIDI#1 modulation) | Primary destination of the right wheel (wheel up in factory preset) |
| 17 | Slider A destination | same as P14 | 0 (no response) | |
| 18 | Slider B destination | same as P14 | 0 (no response) | |
| 19 | Control Pedal 1 destination | same as P14 | 0 (no response) | |
| 20 | Control Pedal 2 destination | same as P14 | 0 (no response) | |
| 21 | Button 1 mode | 0 = momentary, 1 = toggle | 0 (factory: momentary soft-pedal-style) | Button modes are enforced per-Setup by the Lead Instrument (Section 2.2) |
| 22 | Button 1 destination | 0, 1–128 (incl. sequencer commands 126–128) | 8 (= MIDI#7 volume) | OFFSET applies to ≤121; 122–128 as-is (Section 5.3) |
| 23 | Button 1 on-value | 0–127 | 88 (≈ two-thirds volume) | Value sent while the button is on/pressed |
| 24 | Button 1 off-value | 0–127 | 127 (full volume) | Value sent on release/toggle-off; with destinations 126–128 the command fires only when this value is 0 — see Section 5.4 |
| 25 | Button 2 mode | 0–1 | 0 (momentary) | |
| 26 | Button 2 destination | same as P22 | 0 (no response) | |
| 27 | Button 2 on-value | 0–127 | 127 | |
| 28 | Button 2 off-value | 0–127 | 0 | |
| 29 | Button 3 mode | 0–1 | 0 (momentary) | |
| 30 | Button 3 destination | same as P22 | 0 (no response) | |
| 31 | Button 3 on-value | 0–127 | 127 | |
| 32 | Button 3 off-value | 0–127 | 0 | |
| 33 | Button 4 mode | 0–1 | **1 (toggle)** — the default arpeggiator latch button (Setup P21 = 4) | |
| 34 | Button 4 destination | same as P22 | 0 (no response) | |
| 35 | Button 4 on-value | 0–127 | 127 | |
| 36 | Button 4 off-value | 0–127 | 0 | |
| 37 | Right pedal destination | same as P14 (offset) | 65 (= MIDI#64 sustain pedal) | Polarity auto-calibrated at power-up; TUNE REQUEST recalibrates |
| 38 | Right pedal on-value | 0–127 | 127 | Values other than 0/127 may behave unpredictably on some slaves |
| 39 | Right pedal off-value | 0–127 | 0 | Same caveat |
| 40 | Left pedal destination | same as P14 (offset) | **67** (= MIDI#66 sostenuto, via offset; v3.0 firmware factory value) | **Corrected in this document (68 → 67):** the manual's body text says 68, but its own Appendix-1 chart and the firmware store **67** |
| 41 | Left pedal on-value | 0–127 | 127 | Same caveat as P38 |
| 42 | Left pedal off-value | 0–127 | 0 | Same caveat as P39 |
| 43 | Left wheel secondary destination | same as P14; active only in mode 3 (dual), engaged on pull-forward | 0 (none) | |
| 44 | Right wheel secondary destination | same as P43 | 3 (= MIDI#2 breath) | |
| 45 | Velocity map (curve for keystrike → velocity) | 1–4 | 1 (linear) | `2` Kurzweil-250 low-emphasis curve; `3` Kurzweil-150 double curve; `4` DX7-style rescale |
| 46 | Pressure map (curve for pressure → value) | 1–2 | 1 | `2` = more finger pressure to initiate, less for full scale. Also used by the Arp's mono-pressure sources |
| 47 | Fixed velocity | 1–127 (the editor rejects 0) | 64 | The velocity used when P10 = 0, or by Arp notes when Setup P28 = 0 |
| 48 | All Notes Off on all-keys-up | 0–1 | 0 | Sends All Notes Off when the last key is released (useful for Roland compatibility) |

**P10 Velocity options** (verified against the v3.0 firmware, `MB_PLAY.A`). A "silent
release" is a zero-velocity Note On; a real release is a true Note Off carrying the
played release velocity.

- `0` Fixed velocity from P47 (no dynamics); silent release.
- `1` Normal curve; real Note Off with the played release velocity — **factory default**
  (the manual's "Send Attack and Release Velocity").
- `2` Normal curve; silent release.
- `3` **Reversed velocity curve** — follows the normal curve up to about 75% keystroke
  force, then folds back toward zero at full force; real Note Off. *(Not an on/off
  swap — the earlier reading of this option was wrong.)*
- `4` Reversed curve; silent release.

The Arpeggiator reuses this option for arpeggio notes (Setup P28 fixed-velocity
path).

**Wheel modes (P13 / P15).** `0` center position = 64, normal direction. `1` center =
64, reversed (up/down swapped). `2` single destination from center: 0 at center to 127
at full deflection. `3` dual destination: the wheel simultaneously drives its primary
destination and, on pull-forward, its secondary destination (P43/P44). *(The v3.0
firmware labels mode 0 "bidirectional"; the manual's wording is used here — same
value.)*

### 4.3 Master Parameters

| # | Name | Range (as entered) | Default | Meaning |
| --- | --- | --- | --- | --- |
| MP1 | Receive Program Change mapping | 0, or 1–16, or 99 (ALL channels) | 0 (disabled) | A Program Change received on the mapped channel (or any channel when 99) selects the corresponding Setup number. Keypad entry of a value > 16 becomes 99 |
| MP2 | SysEx unit ID | 0–127 | 0 | Placed in byte 3 of every SysEx message sent; a receiving device must match it (0 matches any) |

### 4.4 MIDI List Parameters (30 per list)

| # | Name | Range (as entered) | Default | Meaning |
| --- | --- | --- | --- | --- |
| 1 | Byte count | 0–28 | 0 | Only the first N bytes of the list are sent on Setup select — a convenience for shortening/lengthening lists without re-entering bytes |
| 2 | Channel modifier | 0–16, or **99** = Arpeggiator note-list marker (entries 17–99 clamp to 99 — confirmed in firmware) | 0 | A shortcut for channel messages: status bytes whose channel nibble is `0000` (channel-1 form) have this value added as their channel; bytes with any other channel nibble are unaffected. 0 = no effect |
| 3–30 | Message bytes | 00H–FFH each | 00H | Raw bytes sent (up to P1 of them) when a Setup containing the list is selected. Primary use: arbitrary CC/SysEx strings to slave devices |

Channel-1-form status byte values (channel nibble 0) for common channel messages:
Note On `90H`, Note Off `80H`, Key (channel) Pressure `A0H`, Control Change `B0H`,
Program Change `C0H`, Channel Pressure `D0H`, Pitch Bend `E0H`.

### 4.5 Arpeggiator Note List Parameters (27 — specialized MIDI-list variant)

| # | Name | Range / format | Notes |
| --- | --- | --- | --- |
| 1 | Note count | 0–16 (≤ the number of latched notes captured) | Number of entries considered active in P3–18 |
| 2 | Format flag | **must remain 99 — do not change** | Any other value turns the record into a plain MIDI list; changing it can crash slave devices on Setup select |
| 3–18 | Note numbers | hex, unused entries = `00H` | The captured arpeggio pitches |
| 19 | Most-recent velocity | `00H`–`FFH` | Relevant only when Setup P28 = 2 (all arp notes take the most-recently-latched note's velocity) |
| 20–27 | Velocity pairs | one byte = two notes: **left nibble = odd-numbered note (1, 3, 5…), right nibble = even**; `0` = minimum … `F` = maximum velocity | Up to 16 notes pack into the 8 bytes P20–27 |

## 5. Runtime Semantics Driven by Edited Values

### 5.1 Setup Recall (What Happens on Select)

Selecting a Setup transmits, to the MIDI Out:

1. A **Program Change** on each Instrument's channel for every Instrument whose P2 ≠ 0
   (P2 = 0 sends nothing).
2. The **omni/mode messages** implied by each Instrument's P5/P6 (values ≠ 0).
3. **MIDI list bytes** for every list in the Setup — up to each list's P1 count, with
   the channel modifier applied (Section 4.4), in list order. This is how a Setup can
   reconfigure slave devices arbitrarily on one button-press.
4. Performance-slider settings (P10–14 ≠ 0) take effect on the keyboard response.
5. If a captured Arpeggiator note list is in the Setup and its latch source (P21) is
   on, arpeggiation starts immediately with the stored notes. A *running* arp stream can
   delay recall processing — the display dims until the pending work executes.

At power-up the device runs its diagnostics and then sends the currently selected Setup's
information (the same recall traffic).

### 5.2 Note Routing Pipeline (Keyboard → Slaves)

For each key event: determine the region from the Setup's split points; for every
Instrument in the Setup that is active in that region (P7–9), send Note On/Off on its
channel, transposed by P3. Mono-mode Instruments (P5 = 1) cycle their notes across up to
P4 channels starting at P1, dropping the oldest note when all channels are occupied.
Velocity/pressure interpretation follows P45/P46 (per Instrument) and the Setup's five
slider settings. Velocity delivery follows P10; per-key pressure is sent only when P11 =
1 (every 20 ms while held). When the last key is released, Instruments with P48 = 1 send
All Notes Off.

### 5.3 Control-Source Mapping and the OFFSET Rule

Every continuous/switch source can be pointed at a **destination number** (Instrument
parameters in Section 4.2). Two families exist:

- **MIDI Specification destinations (0–121)** — the standard CC numbers, plus 98–121
  unassigned. When assigning one of these, the entered panel value may need **+1** to
  account for an interface offset between the MIDIBoard and slaves: *volume (MIDI#7) →
  enter 8*. The manual lists the affected Instrument parameters as **P12, P14, P16,
  P17–P20, P22, P26, P30, P34, P37, P40, P43, P44**.
- **Kurzweil-proprietary destinations (122–128)** — work without any offset:

| Destination | Function |
| --- | --- |
| 122 | Pitch bend |
| 123 | Channel pressure |
| 124 | (CC) pitch bend up |
| 125 | (CC) pitch bend down |
| 126 | (switch) sequencer Start — one-shot, Section 5.4 |
| 127 | (switch) sequencer Continue — one-shot |
| 128 | (switch) sequencer Stop — one-shot |

Common MIDI destinations for reference: 1 modulation, 2 breath, 5 foot controller
(volume), 6 portamento time, **7 data entry (8-bit quirk — see below)**, 10–13 standard
expressions, **64 sustain**, 65 portamento, **66 sostenuto**, **67 soft pedal (dim.)**.

**Web implication:** the app's data model should store *logical* destination numbers
(MIDI#7, not 8) and apply the +1 offset when encoding records into device memory via
SysEx (Section 6.4) — the memory holds the already-offset panel values, which is why
the hardware defaults look like 65/67/2 instead of 64/66/1. The same stored-vs-displayed
offset applies to some Setup parameters in memory: P21 latch source is stored 0–3 (the
panel adds 1), P20 region and P22 latch mode pass through raw, P30 is a stored field + 1
(7 values), and tempo is coded (Section 4.1 P26 note) — apply these when reading or
writing raw Setup memory (Section 6.4).

**Data-entry quirk (destination MIDI#7):** the device sends 8-bit values for data
entry, and a slave sees the change only after ≥2 increments — very slow slider moves can
appear to jump by two or show only odd/even values on the slave. This is real hardware
behavior the user's own slaves will exhibit; worth a "known device behaviors" note in
the app's help text.

### 5.4 Switch Controllers (Buttons, Pedals)

A switch in **momentary** mode sends its on-value while held and its off-value on
release. In **toggle** mode (mode defined by the Lead Instrument) it sends its on-value
on press and its off-value on the next press. Sequencer-command destinations 126–128
are **one-shot**: the command is transmitted only when the switch outputs ON (127);
nothing is sent for OFF (0). The manual recommends momentary mode for these; a toggle
with both values 127 also works.

### 5.5 Arpeggiator Engine (Complete Rule Set)

- **Latching** follows Setup P21 (source) and P22 (mode, Section 4.1). Latched notes
  populate the internal **Arpeggiator List** (max 16) with their keystrike-force
  velocities.
- **Cycle:** one arpeggiation cycle = n notes (n = latched count), reordered per P23;
  repeated until the latch source switches off.
- **Glissando (P24):** chromatic fill between consecutive list notes, at tempo.
- **Note shift (P25/P29/P30):** after each completed cycle the whole list is transposed
  by P25 (applied to the first note; remaining notes keep their relative spacing, so some
  may move past the limit). Shifting continues while the first note is within ±P29 of
  its original pitch; beyond that, P30's behavior applies (stop / reset / bounce
  unipolar or bipolar / floating variants with overshoot re-shift). Shift resets to zero
  when arpeggiation stops. Transposed notes outside MIDI 21–108 are unplayed (silently
  dropped) but the cycle continues.
- **Tempo (P26):** internal clock (40–999 bpm) driven by a front-panel source, or
  locked to external MIDI clock (P26 = 5–14); START resets the counter for values 5–13.
- **Duration (P27):** per arp note; clamped when the internal clock is fast: at
  ≥250 bpm, durations of 1/8 or 1/12 beat become 1/12; at ≥500 bpm, durations of
  1/4 or shorter become 1/6. Longer durations are unaffected.
- **Velocity (P28):** per Section 4.1; values 1/2 remain real-time-controllable via the
  Attack Velocity slider because the engine stores keystrike force, not MIDI velocity.

### 5.6 Immediate Access (Session-Only Program State)

Per Section 3.8: per-channel program selections are kept in a session table (16
channels × current program) and re-sent on recall of the *same* Setup; they are not part
of Setup memory. For the app this is *device-internal* session state — not something
the editor reads or writes; at most, the UI could offer a per-channel Program Change
*sender* tool over WebMIDI (a convenience mirroring the hardware) with clearly
session-only semantics.

### 5.7 Receiving Side (MIDI In)

- With **MP1 ≠ 0**, received Program Changes on the mapped channel (or all channels if
  MP1 = 99) select Setups — this is the standard way a sequencer drives the MIDIBoard.
- In PLAY mode (including Immediate Access and Arp-on), received Program Changes are
  interpreted as Setup-change commands; MIDI Start/clock events are honored (arp sync);
  all other input is ignored **unless MIDI MERGE is on**, in which case it is merged
  with internally generated output (incoming data takes priority). While an incoming
  SysEx stream is being merged, the device suspends its own output (MERGE LED flickers);
  five seconds of silence aborts the stream with a "Timeout" display.

## 6. Persistence and Device Synchronization

### 6.1 Save Semantics Summary

| Change | Mechanism on the device | Scope of effect |
| --- | --- | --- |
| Add/delete a Setup's items (Instruments, lists) | Auto-saved per action; Memory Protect OFF required | One Setup's item index only — but any *new* Instrument/number created elsewhere is shared (Section 2.3) |
| Setup parameters | SHFT-SAVE ×2; lost if not saved before exit | One Setup |
| Instrument parameters (buffered) | SHFT-SAVE ×2 to same or new number (optional bank switch) | **All Setups using that Instrument** |
| Master Parameters | SHFT-SAVE ×2 → battery RAM | Global (SysEx byte 3; receive mapping) |
| MIDI lists / Arp note lists | SHFT-SAVE ×2 (list edit) or the arp-capture flow (Section 3.6) | One list record; used by any Setup referencing it |

For the web app, every row above holds with *Save = SysEx Write Memory* (Section 6.4):
what is auto, what requires explicit confirmation, and what silently affects other
Setups does not change. Editor saves write immediately by default. The editor page
can disable immediate writes to stage its saved edits in the current session, then
apply them together with **Write changes**. **Undo** and **Redo** step through
successful editor saves; while immediate writes are enabled they use the same
guarded, verified device-write path. Staged changes must be written or explicitly
discarded before refreshing or starting restore/verification work.

### 6.2 Memory Protect

The physical switch gates *all* writes (Section 2.1). `40 err` on attempt: with
Protect OFF + SHFT-CANC the pending change applies; otherwise it is discarded. **Firmware
finding (step 09):** that `40 err` is a *panel display* — v3.01 firmware has no protect
check in the SysEx Write-Memory path and sends **no error message over MIDI** when a
write is refused or unrecognized (see `docs/memory-layout.md` §4.1.5), so a web app can
never observe `40 err` on the wire. The web-app equivalent must therefore be *verify,
not react*: treat a write as successful only when the Ack arrives **and** a follow-up
read-back matches; on mismatch, keep the pending change and tell the user to check the
unit's physical Protect switch (a protected write may be silently uncommitted). An
optional client-side "protect" gate adds a local fail-safe.

### 6.3 Cassette Interface (Legacy — Reference Only)

The original backup path was a cassette recorder: a full 8192-byte Setup-memory dump or
load at ~1600 bps (line out ≈ 0.35 Vrms; input wants 0.7–1.6 Vrms, or ~10 mV through a
220 Ω resistor across the mic input; playback tone flat 500 Hz–5 kHz, no noise
reduction/EQ). Dumps write the entire memory **twice** (header tone G3/G#3; 63 blocks of
130 bytes each). Loads require the input level in the 50–120 window for ~2 s (80–100
ideal), then SYNC. With Memory Protect ON a "load" becomes verify-only ("CASS VRFY").

**WebMIDIBoard has no use for this path** — there is no cassette in a browser, and the
SysEx channel of Section 6.4 replaces it entirely. It is documented so the cassette
concept isn't confused with SysEx, and its "dump-twice + checksum" philosophy remains a
good precedent for robust backup files.

### 6.4 SysEx Wire Format (Manual Appendix 2 — Verified)

Manufacturer ID **$07** (Kurzweil), MIDIBoard product ID **$4D**. Two message groups:

**Bulk Setup Memory Dump/Load** — user-initiated, **no protocol or handshake**.
Byte 3 is Master Parameter 2; it must match between sender and receiver (a zero on
either side matches anything). A full 8192-byte dump takes ≈ 12 s over MIDI.

| Byte | Name | Value (dump) |
| --- | --- | --- |
| 1 | Start of Exclusive | `F0` |
| 2 | Manufacturer ID | `07` |
| 3 | Master Parameter 2 (unit ID) | MP2 value (`00` = matches any) |
| 4 | MIDIBoard product ID | `4D` |
| 5 | Bulk dump command | `07` |
| 6–16389 | Setup memory data, "nybblized" | variable |
| 16390 | End of Exclusive | `F7` |

The "nybblized" data payload works like this: each of the 8192 memory bytes is split
into two 4-bit values, most significant first — **16384 MIDI data bytes on the wire**,
one per nibble. A checksum
is embedded in the data; a load whose checksums don't match displays `CH SM bAd` and prompts a factory restore (the same condition reports error 06 at power-up). A stream
of only 8192 nibbles (half the data) is recognized as a **v2.x dump** and prompts to
convert it to v3 format.

**Setup Memory Edit messages** — for external editors (this is what a web editor talks
to a real device with); require **MIDI MERGE on** and use a simple handshake:

| Message | Byte 5 (command) | Payload after command | Direction / notes |
| --- | --- | --- | --- |
| Read Memory | `06` | memory address (4 nibbles = 16-bit) + byte count (4 nibbles = 16-bit), then `F7` | computer → MIDIBoard; the device replies with a Write Memory message |
| Write Memory | `05` | address (4 nibbles) + byte count (4 nibbles) + data (**2 nibbles per byte**, high first), then `F7` | computer → MIDIBoard (and the device's reply to a Read) |
| Acknowledge | `7F` | none, then `F7` | MIDIBoard → computer; arrives ~0.2 s after a write *into Setup memory* (checksum recalculation), immediately for other locations |

Any continuous run of 1–65,535 bytes can be read/written in one message. **Do not write
outside the Setup memory** — unknown locations can crash the device:

| Address range | Meaning |
| --- | --- |
| `$0000`–`$1FFF` | Operational memory / internal I/O — never write without deep knowledge of the firmware |
| `$2000`–`$3FFF` | **Setup memory** (the only safe region; writes trigger checksum recalculation) |
| `$4000`–`$9FFF` | Undefined — Program ROM, memory fragments, or nothing; differs between board revisions (serial-number dependent) |
| `$A000`–`$FFFF` | Software EPROMs — read-only |

**Web implications.** Live synchronization is the app's core path: over WebMIDI, use
the Read/Write/Acknowledge handshake against `$2000+` — read the full Setup memory at
connect, write edited regions on save by default (or stage edits until **Write changes**
is pressed; MERGE must be ON and allow ~0.2 s for the Setup-memory write ack). The
Setup, Instrument, Master, MIDI List and Arpeggiator Note List editors can refresh
their selected record with one bounded read after the initial full read. Immediate
record saves preflight that record, write only its changed bytes, and read back the
written spans; the device regenerates the region checksum after each Setup-memory
write. Master saves that change the unit ID and image-wide operations use
full-image preflight and verification. If a unit-ID preflight finds changed
memory, refresh the full image with **Refresh from device** on Backup & restore;
Master Refresh reads only the Master record. Immediate undo and redo use the
saved edit's record range when the transition is confined to that record, with
full-image verification as the fallback. The
bulk dump binary (8192-byte memory → 16384-nibble SysEx,
embedded checksum) is the file import/export format: downloadable backup after a
session, uploadable restore (including a stored factory dump for "factory reset").
The live full-image restore path remains separately gated and pending owner approval;
it requires a validated checksum-bearing image, explicit confirmation, and full
read-back equality, while interruption leaves recovery state required.
It refuses an image with a different unit ID. Recovery from an interrupted restore
needs the pre-restore backup and the target image, and writes nothing if device
memory (outside NVRCSUM) matches neither.

### 6.5 App Storage Model (Device Is the Source of Truth)

- **Authoritative storage:** the MIDIBoard's Setup memory. The app is a remote editor,
  not a second copy of the device; after any power loss or unknown activity (another
  editor, a cassette) it must re-read memory rather than trust its cache.
- **Local mirror:** JSON of the object model (Section 2.5), optionally cached in
  localStorage and downloadable as a backup file — validated on load against Section 4
  ranges and Section 7 conditions. A convenience for fast, offline-capable UI; never the
  user's actual storage.
- **Hardware round-trip:** SysEx per Section 6.4 in both directions — live sync plus
  file backup/restore.

## 7. Validation Rules and Error Codes

On the device, an invalid entry shows a two-digit code in PARAM with "err" in
VALUE/PROG; SHFT-CANC acknowledges and reverts to the pre-error state. The programming
conditions (use these directly as web validation rules):

| Code | Condition | Consequence on the device |
| --- | --- | --- |
| 40 | Memory Protect ON while altering memory | Change pending: applies only if Protect is switched OFF before SHFT-CANC; otherwise discarded |
| 42 | Instrument to add is already in the Setup | Insertion cancelled (items must be unique per Setup) |
| 43 | Setup is full — eight items (Instruments + MIDI lists + Arp note lists combined) | Insertion cancelled |
| 44 | Item to delete is not in the Setup | Deletion cancelled |
| 45 | Instrument to delete would be the last in the Setup | Deletion cancelled (a Setup must always keep ≥ 1 Instrument; add-then-delete to replace) |
| 46 | Illegal MIDI list number (valid: 90–99 or A90–A99) | Entry rejected |
| 47 | Illegal MIDI list parameter number (valid: 1–30) | Entry rejected |
| 48 | Illegal MIDI list value — #1: 0–28; #2: 0–16 or **99** (Arpeggiator note-list marker; entries 17–99 clamp to 99); #3–30: `00H`–`FFH` | Entry rejected |
| 50 | Illegal Setup number (valid: 1–99) | Entry rejected |
| 51 | Illegal Instrument number (valid: 1–89 or A1–A89) | Entry rejected |
| 52 | Illegal Instrument parameter number (valid: 1–48) | Entry rejected |
| 53 | Illegal Instrument parameter value (outside that parameter's Section 4.2 range) | Entry rejected — the *ranges* are authoritative from Section 4 (code numbers confirmed against the firmware) |
| 54 | Invalid Setup parameter number (valid: 1, 2, 10–14, 20–30) | Entry rejected — the *ranges* are authoritative from Section 4 (code numbers confirmed against the firmware) |
| 55 | Invalid Setup parameter value (outside that parameter's Section 4.1 range) | Entry rejected — the *ranges* are authoritative from Section 4 (code numbers confirmed against the firmware) |
| 56 | Overlapping regions — right split (P2) must be ≥ left split (P1) | Entry rejected; move the other split first |
| 57 | Illegal channel number in Immediate Access (valid: 1–16) | Entry rejected |
| 58 | Illegal Program number in Immediate Access (valid: 1–128) | Entry rejected |
| 59 | Illegal Master Parameter number (valid: 1, 2) | Entry rejected |
| 60 | Illegal Master Parameter value (MP1: 0–16 or 99; MP2: 0–127) | Entry rejected |

**Power-up error codes (hardware diagnostics — included for completeness).** Codes
below 40 come from the power-up self-test (also re-run after restore/convert operations):
`01` ROM checksum; `02–04` page-zero / stack / scratch RAM tests; `05` Setup memory
corrupt or non-v3 format — prompts "RESTORE?" (factory restore) or "CONVERT?"
(v2→v3); `06` Setup memory checksum error (also raised on a bad SysEx load) — prompts
"RESTORE?"; `07` Setup memory test after restore. **Code 8 is unassigned** — no such
test exists in the v3.0 firmware, so the manual's skip is faithful — followed by `09`
serial I/O chip failure; `10–12` parallel I/O (VIA) register / timer / interrupt tests;
and `13/14` ADC zero-voltage calibration (too high / too low). The manual also prints
codes **41** and **49**, unassigned in the v3.0 firmware (reserved). A "XX LO YY HIG"
pressure-sensor warning auto-clears after two seconds. The web app has no hardware
equivalent, but **`05`/`06` justify a "factory reset / restore defaults" feature** in
the web UI (with the same two-step confirm pattern).

**Web implication:** implement Section 7 as *input-time* validation (disable/flag
out-of-range values with an explanation) so invalid data never round-trips to the
device; for `40`, keep a pending-write state and walk the user through toggling the
physical switch on the unit before retrying.

## 8. Diagnostics and MIDI Inspection (Optional Web Feature)

The manual includes user diagnostics; the one relevant to an editor is **MIDIscope**
(diagnostic no. 5, entered by holding SHFT + TO CASS): it asks four yes/no questions
(show input? show output? buffer display? done) and then displays the most recent **100
events** — scroll with any increment/decrement button (including pedals). SysEx is shown
three messages at a time, up to 127 bytes ("EE" marks end-of-exclusive; longer streams
are truncated with "— —"). Incoming system-real-time messages (status `F8`–`FF`) are
filtered out of the input view; mode-change messages appear as CC with a 3-letter code.

| Code | Meaning |
| --- | --- |
| NO / NF | Note On / Note Off |
| CP / PP | Channel pressure / Poly (key) pressure |
| CC / PC / PB | Control Change / Program Change / Pitch Bend |
| SP / SS | Song Position Pointer / Song Select |
| TU, CL, SR, CN, ST (real-time) | Tune Request / Clock / Start / Continue / Stop |
| AS, RS (real-time) | Active Sensing / Reset |
| SE / EE | SysEx begin / end |

Mode-change (CC) codes: LCN local control, OMO omni on, OMF omni off, PLY poly mode,
MNO mono mode, ANO all notes off.

A WebMIDI-based input/output event inspector (100-event ring buffer, hex + decoded
views) watching the *device's* actual traffic is a natural modern equivalent — and
doubles as the preview/debug surface for edits, since A/B-ing a draft means watching
what the MIDIBoard outputs with it.

## 9. Suggested WebMIDIBoard Module Map

| Original capability (section) | Proposed web module |
| --- | --- |
| Setup memory object model (2) | **Device memory mirror** — typed Setup/Instrument/MIDI-list/Master-Parameter objects, banked references, count limits; JSON cache + backup file (Section 6.5) |
| Factory defaults (2.4, 4) | **Factory presets** — the documented default values; powers a "factory restore" action that writes factory contents to device memory |
| SETUP EDIT mode (3.2) | **Setup editor UI** — 8-slot item list with add/delete, Lead-instrument indicator, same-channel conflict warning; writes to device memory immediately (physical Memory Protect must be OFF) |
| SETUP PARAMETER EDIT (3.3, 4.1) | **Setup parameter panel** — split points with region preview, five sliders, full arpeggiator group; draft + explicit Save (SysEx write) |
| INSTRUMENT EDIT (3.4, 4.2) | **Instrument editor UI** — 48-parameter form, draft buffer with A/B preview via temporary device writes, "save as new number" clone (recommended default) |
| MASTER PARAMETER EDIT (3.5, 4.3) | **Master parameter panel** — receive-PC mapping (with preview of what triggers which Setup), SysEx unit ID |
| MIDI LIST EDIT (3.5, 4.4) | **List editor UI** — hex byte grid with channel-1-form status helpers + modifier; preview of the recall stream the device will send |
| Arp note-list capture (3.6, 4.5) | **Arp list editor** — enter/generate ≤16 notes + velocity nibbles, or record from a connected MIDI input device, into the 27-parameter record; flag-99 guard (the on-device capture flow runs from the MIDIBoard's own keyboard, which a remote app cannot drive) |
| Bin banks (3.7) | **Bin editor** — three banks of ten Setup pickers (1–99); per-bin Select on unit sends that Setup as a Program Change (data byte `setup − 1`) on the unit's receive-Program-Change channel (MP1), or channel 1 when MP1 = 99, session-only; Save bins writes all 30 bins in one guarded, full-image-verified write; Refresh re-derives the pickers from the last full read; Select is locked when MP1 = 0, the unit is not ready, or the app is busy |
| Immediate Access (3.8, 5.6) | No web equivalent — per-channel Immediate Access is session-only program state on the hardware; sending a Program Change is covered by the bin editor's Select on unit |
| Validation rules (7) | **Validation engine** — one place encoding all ranges/conditions; runs in every editor UI and before any device write |
| SysEx formats (6.4) | **SysEx I/O** — the app's core transport: WebMIDI Read/Write/Acknowledge live sync (MERGE on), bulk dump encode/decode + checksum, nybble packing; file backup/restore |
| MIDIscope (8) | **Live monitor** — WebMIDI in/out inspector of the device's traffic, 100-event ring buffer, SysEx window |
| Arp engine semantics (5.5) | Optional **arp preview** — in-browser arpeggiation for quick what-ifs (latch modes, play orders, shift/limit); the user's real device + synth chain is always available for authoritative audition |
| Memory Protect (6.2) | **Protect handling** — `40 err` recovery flow (physical switch on the unit) + optional client-side write gate |

The [2026-12-23 replacement verification review](hardware-verification/README.md)
passed sampled main-bank storage and master checks with verified restoration.
Panel semantics, auxiliary banks and runtime behavior remain unverified by
this test.
