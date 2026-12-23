# MIDIBoard memory layout

> **Purpose.** The normative byte-level map of the device's battery-backed setup
> memory — region and records, per-field offsets and sizes, value encodings, the dump
> checksum, and SysEx framing. The source of truth for device facts; `src/` must
> follow it.
> **Audience.** Application code authors and maintainers; not end users.
> **Status.** Normative. Every fact carries an evidence tag — `hw` (sampled storage only), `src`
> (v3.01 firmware), `doc` (manuals) — with `hw` > `src` > `doc` precedence. Write-path evidence is limited to the sampled storage review below.

Byte-level map of the MIDIBoard's battery-backed setup memory, derived from the v3.01
firmware source: local clone of `seanrutsch/MIDIBoard_Source`, commit
`2989d478d835519c086bbd2be20bcbd3896b9875` (v3.01). Offsets are relative to the region
base `$2000` unless labeled "absolute" ($2000 + offset).

Every fact carries one evidence tag (plan index, "Evidence levels"):

| Tag | Meaning here |
| --- | --- |
| `hw` | Confirmed on a real unit within the stated scope |
| `src` | Derived from the v3.01 firmware source at the commit above (file + label cited per row) |
| `doc` | Stated only in `docs/editing-capabilities.md` or the manuals |

Firmware source overrides docs; discrepancies are logged in §1.7. Section 1 (this step)
covers region and records only — bit-level value encodings, the checksum algorithm, and
SysEx framing are owned by plan steps 03–10 (§2, §3 and §4 below).

## 1. Region and records (step 02)

### 1.1 The region and its boundaries

| Fact | Value | Tag | Firmware ref (commit `2989d47`) / doc ref |
| --- | --- | --- | --- |
| Region base (`NVRAM`) | `$2000` (long logic board, the shipped variant) | `src`+`doc` | `MIDIBORD.A:407`; doc §2.1 "8192-byte, battery-backed" |
| Region size / end | 8192 bytes, `$2000`–$3FFF inclusive | `src`+`doc` | `MB_IOSUBS.A:MIDUMP,MILOAD`; doc §2.1 |
| Firmware end marker (`ENVRAM`) | `$3FFD`, exclusive — assembler overflow guard and NVRAM self-test bound | `src` | `MIDIBORD.A:408`; `.IFGT *,ENVRAM` in `MB_STORAGE.A`; `MB_DIAGS.A:NVRWTST` |
| Short logic board variant | same layout at base `$4000`, `ENVRAM` `$5FFD`; not shipped (`SHORT = 0`) | `src` | `MIDIBORD.A:219,404-405` |
| v3.x SysEx dump/load | transfers the full 8192 bytes from `NVRAM`; v3 load verified by "exactly NVRAM+8192 written" | `src` | `MB_IOSUBS.A:MIDUMP,MILOAD:176` (framing is step 05) |
| Legacy v2.x SysEx load path | 4096 bytes from `NVRAM`, converted in-firmware to v3.x | `src` | `MB_IOSUBS.A:MLOAD3:188` (refused by the app, step 01 decisions) |
| Legacy cassette dump/reload | 8190 bytes from `NVRAM` (63 records × 130, up to `$3FFD`) | `src` | comment in `MB_STORAGE.A`; `MIDIBORD.A:CRECSIZ` (reference only) |
| Factory marker `"KMSI"` (`KMSIID`) | written by factory restore (diag #9) | `src` | `MB_STORAGE.A:KMSIID`; `MB_DIAGS.A:RESTORC` (offset in §1.2) |
| Checksum (`NVRCSUM`) | circular carry sum of all region bytes before it; algorithm in §3.1 (step 07) | `src` | `MB_STORAGE.A:NVRCSUM`; `MB_MISCSUBS.A:NVRCKSG` (offset in §1.2) |
| Unused tail (no firmware owner) | 76 bytes after the checksum; transmitted by SysEx, not covered by the checksum (`NVRCKG0` stops at `NVRCSUM`) | `src` | §1.2 arithmetic; `MB_MISCSUBS.A:NVRCKG0` |

The firmware's `ENVRAM = $3FFD` is an exclusive end used by the assembler guard and the
self-test; the SysEx path and doc §2.1 use the full 8192-byte page $2000–$3FFF. All real
data ends at `$3FB3`, so every boundary is satisfied (§1.7).

### 1.2 Records: offsets and sizes (one row per fact)

Record sizes are the assembler deltas in `MB_STORAGE.A` (e.g. `SETUPE - SETUPS = 18`);
counts are constants in `MIDIBORD.A`. Sections stack in declaration order.

| Item | Start offset from $2000 | Absolute start | Size | Tag | Firmware ref (commit `2989d47`) / doc ref |
| --- | --- | --- | --- | --- | --- |
| Bin bank 1 (10 setup numbers) | $0000 (0) | $2000 | 10 | `src`+`doc` | `MB_STORAGE.A:BANKS`; `MB_EDIT.A:BINADR,1380` |
| Bin bank 2 | $000A (10) | $200A | 10 | `src`+`doc` | as above (bank stride 10) |
| Bin bank 3 | $0014 (20) | $2014 | 10 | `src`+`doc` | as above; doc §3.7 |
| Master param MP1 (`MRSCHAN`, remote setup-change channel) | $001E (30) | $201E | 1 | `src`+`doc` | `MB_STORAGE.A:MRSCHAN`; doc §4.3 |
| Master param MP2 (`MSYSXID`, SysEx unit ID) | $001F (31) | $201F | 1 | `src`+`doc` | `MB_STORAGE.A:MSYSXID`; doc §4.3 |
| Setups (99 records of 18 bytes) | $0020 (32) | $2020 | 99 × 18 = 1782, ends $2715 | `src`+`doc` | `MB_STORAGE.A:SETUPS..SETUPE`; `MIDIBORD.A:NSETUPS` |
| MIDI lists, main bank (10 records of 30 bytes) | $0716 (1814) | $2716 | 300, ends $2841 | `src`+`doc` | `MB_STORAGE.A:MLISTS..MLISTE`; `MIDIBORD.A:NMLISTS,NMLBYTS` |
| MIDI lists, auxiliary "A" bank (10) | $0842 (2114) | $2842 | 300, ends $296D | `src`+`doc` | second group after the first in `MB_STORAGE.A`; doc §2.1 |
| Arpeggiator note lists (specialized MIDI-list variant) | same offsets as their list slot, main $2716 or aux $2842 | — | 30 (27 used fields, §1.5) | `src`+`doc` | `MB_ARPPEG.A:ARCAPTR`; doc §4.5 (distinguished by MLCHAN = 99) |
| Instruments, main bank (89 records of 32 bytes) | $096E (2414) | $296E | 89 × 32 = 2848, ends $348D | `src`+`doc` | `MB_STORAGE.A:INSTRS..INSTRE`; `MIDIBORD.A:NINSTR` |
| Instruments, auxiliary "A" bank (89) | $148E (5262) | $348E | 2848, ends $3FAD | `src`+`doc` | second group after the first in `MB_STORAGE.A`; doc §2.1 |
| Factory marker `KMSIID` ("KMSI") | $1FAE (8110) | $3FAE | 4, ends $3FB1 | `src` | `MB_STORAGE.A:KMSIID` |
| Checksum `NVRCSUM` (covers all bytes before it) | $1FB2 (8114) | $3FB2 | 2, ends $3FB3 | `src` | `MB_STORAGE.A:NVRCSUM`; `MB_MISCSUBS.A:NVRCKSG` |
| Unused tail (no label in firmware) | $1FB4 (8116) | $3FB4 | 76, ends $3FFF | `src` | §1.2 arithmetic; no reference in source |

Arithmetic: 30 + 2 + 1782 + 300 + 300 + 2848 + 2848 + 4 + 2 = **8116** used bytes;
unused tail = 8192 − 8116 = **76**; total = 8192, exactly the region (§1.1). Cross-checks:
last used byte `$3FB3 < ENVRAM $3FFD` (assembler guard passes); the cassette range
(`NVRAM..$3FFD`, 8190 bytes) is a superset of all data; SysEx covers the whole page.

The doc's "48-parameter" instrument and "30-parameter / 27 arp fields" list records
(doc §2.1) count *logical* parameters; the byte sizes above (32 / 30 bytes) are what the
firmware stores and are authoritative.

### 1.3 Bank layout (main vs auxiliary "A")

Instruments and MIDI lists each exist in **two identical-format groups**: main (no
prefix) and auxiliary (display prefix "A", selected with SHFT-BANK2; doc §2.1). Each
group is one contiguous block of records, with the auxiliary block immediately after the
main one:

- Instruments: main @ $296E, auxiliary @ $348E (each 89 × 32).
- MIDI lists: main @ $2716, auxiliary @ $2842 (each 10 × 30).

The firmware treats both groups as one number space: `MB_MISCSUBS.A:SETIADR` re-maps an
auxiliary instrument number by subtracting `#129-90` (so 1–89 and A1–A89 become
contiguous indices 0–177) before multiplying by the record size; `SETLADR` does the
same for lists (`#90`, then auxiliary `#118`). The bank is carried in the setup's
item-reference byte (bit 7, §1.4) and in the display ("A" prefix).
Both address routines multiply the sequential index by the record size and add
the group base. The last main record ends at the first auxiliary record, and the
last auxiliary record ends at the next stored section. The boundary vectors
check these source-derived positions against the generated layout.

Separate from these groups are the **bin banks** at the start of the region (§1.2):
bank *b* (displayed 1–3), bin *j* (0–9) is one byte at `$2000 + (b−1)×10 + j`, holding a
0-origin setup number (the display adds 1; `MB_EDIT.A:BINADR, BNKEFB`). Bin bytes are
setup shortcuts only — no parameters.

Padding / unused bytes: the only padding in the region is the 76-byte tail after
`NVRCSUM` ($3FB4..$3FFF, §1.2). There is no inter-record padding — every section starts
where the previous one ends.

The replacement hardware report samples storage in main-bank scratch records
and the two master bytes. It does not verify auxiliary-bank addressing or every
record slot. See the [replacement review](hardware-verification/README.md#replacement-report-review-2026-12-23)
for the observed scope and restoration results.

### 1.4 Setup item-reference encoding (bank + number + A flag)

Each setup's `SINSTRS` field holds 8 reference bytes, one per positional item slot
(doc §2.2). Encoding (`MB_STORAGE.A:SINSTRS` comment + `MB_MISCSUBS.A:INSCLSS`):

| Bits | Meaning |
| --- | --- |
| whole byte `0x00` | empty slot (NULL) |
| bit 7 | bank: `1` = auxiliary "A" group, `0` = main |
| bits 6–0 = 1..89 | instrument (A-prefixed if bit 7 set: A1–A89 = `$81..$D9`) |
| bits 6–0 = 90..99 | MIDI list (A-prefixed if bit 7 set: A90–A99 = `$DA..$E3`) |

`INSCLSS` classifies a non-zero byte: bit 7 selects the group, then `<90` = instrument
else list (the auxiliary thresholds `218`/`227` are the bit-7 forms of 90/99). The
display number is `value & $7F`. Value *ranges* (e.g. channel 0–origin) are step 03;
only the classification structure is documented here.

### 1.5 Intra-record byte layouts (field offsets within each record)

Byte field names/offsets only; bit-level value encodings are step 03.

**Setup (18 bytes)** — `MB_STORAGE.A:SETUPS..SETUPE`:

| Offset | Field (firmware label) | Contents |
| --- | --- | --- |
| +0..+7 | `SINSTRS` | 8 item references (§1.4) |
| +8 | `SLOSPLT` | low split point (scan-sequence key number) |
| +9 | `SHISPLT` | high split point |
| +10 | `SATKREL` | nibble-packed: attack (high), release (low) — sliders P10/P11 |
| +11 | `STOUPRS` | nibble-packed: touch (high), pressure-sens (low) — P12/P13 |
| +12 | `SNSSRTG` | note-shift sign/option (bits 4–7), retrigger setting (P14, bits 0–3) |
| +13 | `SNSAGAS` | gliss (bit 7), play order, note-shift magnitude — arp params |
| +14 | `SREGLCM` | latch control source, latch mode, region — arp params |
| +15 | `SATEMPO` | arpeggiator tempo source/rate — arp param |
| +16 | `SDURVEL` | note duration (bits 0–4), velocity source (bits 5–7) — arp params |
| +17 | `SSHFLMT` | note-shift limit (bits 0–6) — arp param |

**Instrument (32 bytes)** — `MB_STORAGE.A:INSTRS..INSTRE`:

| Offset | Field (firmware label) | Contents |
| --- | --- | --- |
| +0 | `IMCHAN` | MIDI channel (bits 0–3) + number of channels, mono mode (bits 4–7) |
| +1 | `IPROG` | program (patch) number, 0 = none |
| +2 | `ITRANSP` | transpose value (−99..+99) |
| +3 | `IVELWMD` | wheel modes (bits 0–3) + velocity option (bits 4–6) |
| +4 | `IFXDVEL` | fixed velocity (bits 0–6) + poly pressure flag (bit 7) |
| +5 | `IMONOPD` | mono pressure destination (bits 0–6) + A-N-O flag (bit 7) |
| +6..+9 | `ILWHLPD`, `IRWHLPD`, `ILWHLSD`, `IRWHLSD` | left/right wheel primary/secondary destinations + mode flags, 1 byte each |
| +10..+13 | `ISLDRA`, `ISLDRB`, `IGASA`, `IGASB` | slider A/B, gas pedal A/B destinations + region flags, 1 byte each |
| +14..+17 | `IBDEST` | buttons 1–4 destinations, 1 byte each |
| +18..+21 | `IBOFVAL` | buttons 1–4 off values + mode bits, 1 byte each |
| +22..+25 | `IBONVAL` | buttons 1–4 on values + flag bits, 1 byte each |
| +26..+31 | `ILPDEST`, `ILPVOFV`, `ILPVONV`, `IRPDEST`, `IRPVOFP`, `IRPVONP` | left/right piano pedal destination, off value, on value (velocity/pressure map bits), 1 byte each |

**MIDI list (30 bytes)** — `MB_STORAGE.A:MLISTS..MLISTE`:

| Offset | Field (firmware label) | Contents |
| --- | --- | --- |
| +0 | `MLCOUNT` | count of active bytes/notes in the list, 0 = empty |
| +1 | `MLCHAN` | channel modifier 0–16, **or 99 = arpeggiator note list** |
| +2..+29 | `MLBYTS` (28) | MIDI message bytes, or arp note-list payload below |

**Arpeggiator note list variant (`MLCHAN` = 99)** — `MB_ARPPEG.A:ARCAPTR`:

| Offset | Contents |
| --- | --- |
| +0 | number of currently active notes (latched and unlatched) |
| +1 | `99` (note-list designator) |
| +2..+17 | 16 MIDI key numbers (scan-sequence key # + 21) if active, else 0 |
| +18 | most recent velocity (`ARMRVEL`) |
| +19..+26 | raw key velocities, 2 keys per byte (left nibble first) |
| +27..+29 | not used (zeroed on save) |

That is the doc §4.5 "27 fields" (1 + 1 + 16 + 1 + 8); the remaining 3 bytes are
unused. A normal list keeps `MLCOUNT` active message bytes in `+2..`; the payload
*encodings* are step 03.

### 1.6 Index → offset formulas and worked examples

All offsets from the region base `$2000`; record strides are §1.2 sizes (setup 18,
instrument 32, list 30).

- Setup *n* (1–99): `offset = $0020 + (n−1)×18`
- Instrument *k* main (1–89): `offset = $096E + (k−1)×32`; auxiliary A*k*: `offset = $148E + (k−1)×32`
- MIDI list *m* main (90–99): `offset = $0716 + (m−90)×30`; auxiliary A*m*: `offset = $0842 + (m−90)×30`
- Master params: MP1 @ $201E, MP2 @ $201F (fixed)
- Bin bank *b* (1–3), bin *j* (0–9): `offset = (b−1)×10 + j`

Worked examples (absolute offsets):

| Record | Formula evaluation | Absolute start | Absolute span |
| --- | --- | --- | --- |
| Setup 1 | $2020 + 0×18 | $2020 | $2020..$2031 |
| Setup 99 | $2020 + 98×18 = $2020+$06E4 | $2704 | $2704..$2715 |
| Instrument 1 (main) | $296E + 0×32 | $296E | $296E..$298D |
| Instrument 89 (main) | $296E + 88×32 = $296E+$0B00 | $346E | $346E..$348D |
| Instrument A89 (aux) | $348E + 88×32 = $348E+$0B00 | $3F8E | $3F8E..$3FAD |
| List 1 (number 90, main) | $2716 + 0×30 | $2716 | $2716..$2733 |
| List 99 (main) | $2716 + 9×30 = $2716+$010E | $2824 | $2824..$2841 |
| List A99 (aux) | $2842 + 9×30 = $2842+$010E | $2950 | $2950..$296D |

### 1.7 Discrepancy log (doc vs source)

- **Setup record is 18 bytes, not the 17 suggested by the scratch buffer.**
  `SETUPE - SETUPS = 8 + 10 = 18` (`MB_STORAGE.A`); every stride use — copy loops in
  `MB_XPCMSUBS.A:MVTOSU/MVFRSU`, restore loop in `MB_DIAGS.A:RESTOR6` — and the factory
  ROM data (`MB_SETUPS.A:FASETUP/FLSETUP`, 18 bytes per entry) confirm 18. The scratch
  working copy `SETUP0` is declared `*=*+ 17` (`MB_STORAGE.A:289`) with a "17 BYTE
  SETUP" comment, and `MVTOSU` functionally writes byte +17 (`SSHFLMT`) at
  `SETUP0+17`, overlapping the first byte of `INSTR0` — an off-by-one in the
  firmware's *scratch* declarations only. The NVRAM record is unambiguously 18 bytes;
  nothing in this document depends on the scratch size.
- **Region end: `$3FFD` vs $3FFF.** Firmware `ENVRAM = $3FFD` (exclusive end for the
  assembler guard and self-test) vs doc §2.1 "8192-byte region $2000–$3FFF". The v3.x
  SysEx path transfers exactly 8192 bytes, so the doc's statement is correct for what
  the app will read/write; `ENVRAM` is a conservative firmware boundary. Both are
  recorded in §1.1; not a contradiction.
- **A bad SysEx load shows `"CH SM BAD"`, not numeric `06 err`.** doc §6.4/§7 describe
  a checksum-mismatched load as displaying `06 err`; the v3.01 firmware instead flashes
  the text message `"CH SM BAD"` (`MCSMBAD`, `MB_DISPSUBS.A:496`) and then prompts a
  factory restore (`RESTOR`). Numeric code `06` is displayed only by the power-up
  self-test (`MB_DIAGS.A:149-153`). Same failure, same recovery — the manual is
  paraphrasing; §3.2 follows the firmware.

## 2. Stored-vs-panel encodings (steps 03–06)

Section 1 fixed *where* each record and field lives; section 2 fixes what the bytes
mean. Each subsection documents one parameter's value encoding: stored range, panel
(display/entry) range, and the conversion in both directions. Tempo (P26) is specified
in §2.1; the simple parameters P20/P21/P22/P30 in §2.2; the MIDI-destination offsets
(step 05) and the consolidated sweep/round-trip table (step 06) follow.

### 2.1 Tempo (P26): Setup record byte +15, `SATEMPO`

Setup parameter P26 (arpeggiator tempo source / rate) is the one setup field whose
stored byte is a **code** rather than the displayed value: sources 1–14 and fixed
tempos 40–999 bpm all map into one byte, the fixed part on a piecewise scale. Setup
record offset +15 (§1.5), field label `SATEMPO` (`MB_STORAGE.A:502`).

**Storage flow.** The code byte is stored verbatim — no nibble packing, unlike the
neighboring arp fields (§1.5): save writes it as-is (`MB_XPCMSUBS.A:MVTOSU`,
`LDA ARTEMPO; STA SATEMPO`) and recall loads it as-is (`MVFRSU`). Conversion to/from
bpm happens only at the panel boundary: display via `DISATPO`
(`MB_DISPSUBS.A:129`), keypad entry via `INPATPO` (`MB_MATHSUBS.A:118`).

| Fact | Value | Tag | Firmware ref (commit `2989d47`) / doc ref |
| --- | --- | --- | --- |
| Stored byte | one full byte holding the code; sources and fixed tempos share it | `src`+`doc` | `MB_STORAGE.A:SATEMPO`; doc §4.1 P26 |
| Editable codes | 0–13 (sources) and 20–255 (fixed); 14–19 reserved, never written by the editor | `src`+`doc` | `MB_LDSTSUBS.A:SVLV18`; doc §4.1 "1–14, or fixed 40–999 bpm" |
| Fixed scale | piecewise: code 20–80→40–100 (×1), 81–155→102–250 (×2), 156–205→255–500 (×5), 206–254→510–990 (×10), 255→shown as 999 | `src`+`doc` | `MB_MATHSUBS.A:592-595`; doc §4.1 tempo note |
| Top code | 255 = internal 1000 bpm, displayed as 999 | `src`+`doc` | `MB_MATHSUBS.A:ECODTPO`; doc §4.1 "999" |

**Piecewise scale.** The firmware table behind both directions
(`MB_MATHSUBS.A:592-595`): coded breakpoints `DCODTT1 = 20,80,155,205`, base tempos
`DCODTT2/3 = 40,100,250,500` bpm, step multiples `DCODTT4 = 1,2,5,10`.

| Segment | Coded byte range | Panel bpm (decoded) | Decode formula | Tag |
| --- | --- | --- | --- | --- |
| Sources | 0–13 | — (panel shows source number = code + 1: Slider A, Slider B, Pedal 1/2, MIDI clock) | `panel = code + 1` (no bpm; sources are dynamic) | `src`+`doc` |
| Reserved | 14–19 | — (editor cannot produce; display would show code + 1 = 15–20) | — (never decoded as a tempo or source by the editor path) | `src` |
| F1 | 20–80 | 40–100, step 1 | `bpm = 40 + (code − 20) × 1` | `src`+`doc` |
| F2 | 81–155 | 102–250, step 2 | `bpm = 100 + (code − 80) × 2` | `src`+`doc` |
| F3 | 156–205 | 255–500, step 5 | `bpm = 250 + (code − 155) × 5` | `src`+`doc` |
| F4 | 206–255 | 510–990, step 10; code 255 shown as 999 | `bpm = 500 + (code − 205) × 10` (code 255 → internal 1000, shown as 999) | `src`+`doc` |

Source *semantics* (panel 1–4 = Slider A, Slider B, Pedal 1/2 — dynamic; panel 5–13
= external MIDI clock at 96/48/24/12/8/6/4/3/2 clocks per beat; 14 = external clock,
1 cpb) is runtime behavior, not part of the stored encoding: sources store no bpm at
all. Tag `src` (`MB_ARPPEG.A:ARCTPO`, table `ARCTMT7`) + doc §4.1 P26 sources.

**Decode (coded byte → panel).** `DCODTPO` (`MB_MATHSUBS.A:560`) plus the display
special case in `DISATPO`:

```text
decode(code):                                     # code = SATEMPO byte, 0-255
    if code < 20:                                # sources (and the reserved 14-19)
        return source = code + 1                 # panel shows 1-20; 15-20 are reserved
    i = largest index with code >= [20, 80, 155, 205][i]    # table search
    bpm = [40, 100, 250, 500][i] + (code - [20, 80, 155, 205][i]) * [1, 2, 5, 10][i]
    return 999 if bpm == 1000 else bpm           # code 255 is internally 1000
```

`DCODTPO`'s table search assumes its input is 20–255 and underflows below 20, so the
firmware never calls it for codes < 20; an app decoding a dump must special-case
codes 14–19 as reserved/invalid rather than presenting them as sources 15–20.

**Encode (panel entry → coded byte).** `INPATPO` + `ECODTPO`
(`MB_MATHSUBS.A:528`):

```text
encode(entry):                                   # entry = keypad value, 0-999 (DECI16)
    if entry < 15:                              # tempo sources
        return entry - 1 if entry >= 1 else error(54)    # 1-14 -> code 0-13; 0 rejected
    if entry < 40:                              # 15-39 (15-19 reserved; 20-39 below minimum)
        error(54)                               # invalid setup parameter, re-enter
    i = largest index with entry >= [40, 100, 250, 500][i]
    n = entry - [40, 100, 250, 500][i]
    step = [1, 2, 5, 10][i]
    return [20, 80, 155, 205][i] + floor((n + step/2) / step)    # round-half-up
```

Rounding is half-**up**: `ECODTPO` adds ½ the step (integer) before integer-dividing,
so a value exactly midway between two representable tempos rounds to the *higher*
one. The display then re-shows the rounded value: entering 101 stores code 81 and
shows 102; entering 995–999 stores code 255 and shows 999. Only representable panel
values (integers 40–100; even 102–250; multiples of 5 in 255–495 plus the boundary
values 100/250/500; multiples of 10 in 510–990; and 999) round-trip exactly.

**Boundary and out-of-range behavior.**

- **Decode:** every code 20–255 decodes; the only displayed-vs-internal mismatch is
  code 255 (1000 → shown as 999). Codes 14–19 are reserved: the panel would show
  them as "sources" 15–20, but the editor can never write them — an app must report a
  stored 14–19 as invalid/reserved, not as a source. Tag `src` (`DISATPO`,
  `DCODTPO`).
- **Encode (keypad entry):** 0 → error 54; 1–14 → source codes 0–13 exactly;
  15–39 → error 54 (re-enter); 40–999 → the rounded code above. Tag `src`
  (`INPATPO`).
- **± buttons:** increment/decrement the *coded byte* (setup-parameter-edit
  `MB_EDIT.A:SUPEVI`; immediate-access `MB_IMMEDACC.A:AIMTMD`/`AIMTMI`), validated by
  `SVLV18`, which accepts only 0–13 ∪ 20–255 — so stepping up from source 14 (code
  13) lands on code 20 = 40 bpm, and stepping down from 40 bpm lands back on source
  14. Within a fixed segment, ±1 code moves the tempo by that segment's step
  (1/2/5/10 bpm) — the "scrolling steps" of doc §4.1. Tag `src`+`doc`.

**Round-trip table.** Every row satisfies both pseudocodes above (verified across the
full code/entry space); hex is the stored byte.

| Panel | Coded (dec) | Coded (hex) | Segment / note |
| --- | --- | --- | --- |
| 1 (source, Slider A — factory default) | 0 | $00 | sources: min |
| 5 (source, MIDI clock 96 cpb) | 4 | $04 | sources: interior |
| 14 (source, MIDI clock 1 cpb) | 13 | $0D | sources: max |
| — (reserved; editor rejects entry 15–39) | 14–19 | $0E–$13 | reserved gap |
| 40 | 20 | $14 | F1 min (exact) |
| 60 | 40 | $28 | F1 interior (exact) |
| 100 | 80 | $50 | F1 max (boundary; exact) |
| 102 | 81 | $51 | F2 min (boundary; exact) |
| 150 | 105 | $69 | F2 interior (exact) |
| 250 | 155 | $9B | F2 max (boundary; exact) |
| 255 | 156 | $9C | F3 min (boundary; exact) |
| 400 | 185 | $B9 | F3 interior (exact) |
| 500 | 205 | $CD | F3 max (boundary; exact) |
| 510 | 206 | $CE | F4 min (boundary; exact) |
| 800 | 235 | $EB | F4 interior (exact) |
| 990 | 254 | $FE | F4 max below top code (exact) |
| 999 (shown; internal 1000) | 255 | $FF | top code: max |

Rounding examples (panel entry → stored byte → re-shown panel): 101 → 81 ($51) →
102; 249 → 155 ($9B) → 250; 498 → 205 ($CD) → 500; 991–994 → 254 ($FE) → 990;
995–999 → 255 ($FF) → 999. Tag `src` (each row is the output of
`ECODTPO`/`DCODTPO`).

**Cross-check.** Factory Setup 1 stores tempo byte $00 (`MB_SETUPS.A:FASETUP`) =
source 1 (Slider A), the doc §4.1 default. Tag `src`+`doc`.

**Runtime note.** The arpeggiator clock does *not* use `DCODTPO`: `ARCTPO`
(`MB_ARPPEG.A:1806`) maps codes 14–255 directly to timer counts via its own breakpoint
table (treating the code as a "position" on a ≈34–1000 bpm scale), and codes 4–13
select external MIDI clock rates. The stored byte is an opaque code to the timing
engine; the app must preserve it verbatim in memory and convert only at the panel
boundary. Tag `src`.

**Discrepancy (feeds §5 audit, step 13).** Three stale comments — `MB_STORAGE.A:103`
(ARTEMPO), `MB_EDIT.A:740`, `MB_ARPPEG.A:64` — say tempo is "displayed as 1-16,
40-406". The live `ECODTPO`/`DCODTPO` tables (1–14 sources; 40–999 displayed) and
doc §4.1 contradict them; the code tables win (they are what v3.01 executes). Tag
`src`.

The offline encoding review compares the documented mappings in both directions
with source-derived vectors. Reserved values remain explicit and physical
behavior remains unverified.

### 2.2 Simple setup parameters (P20/P21/P22/P30)

These four are the "simple" setup parameters: small integers with no piecewise scale.
P20/P21/P22 share one record byte, `SREGLCM` (+14); P30 shares `SNSSRTG` (+12)
(§1.5). Every panel boundary passes through the same three services
(`MB_LDSTSUBS.A`): `SVALGET` (value in display units), `SVALSTO` (store from display
units — its header notes "EXCEPT FOR #26 [TEMPO]"), and `SVALVAL` (validate; header:
"CODED UNITS (=DISPLAY UNITS EXCEPT FOR PARAMETER #26)"). The ±-button path `SUPEVI`
(`MB_EDIT.A:812`) is get → ±1 → validate → store in display units; the
immediate-access buttons instead manipulate the working variables directly (e.g.
`AIMLCM` cycles latch mode 0–4 with wrap, `MB_IMMEDACC.A:386`). All facts below are
tagged against firmware commit `2989d47`.

**Shared byte `SREGLCM` (setup +14).** Label: "BITS 6-7=LATCH CONTROL SOURCE, 3-5=
LATCH MODE, 0-2=REGION SELECTOR" (`MB_STORAGE.A:500`). Save packs
`(ARLTCHC << 6) | (ARLTCHM << 3) | ARREGON` (`MB_XPCMSUBS.A:MVTOSU:87`); recall
unpacks in reverse (`MVFRSU:242-252`): `ARREGON = byte & $07`,
`ARLTCHM = (byte >> 3) & $07`, `ARLTCHC = byte >> 6`.

**Shared byte `SNSSRTG` (setup +12).** Label: "BIT 7=SIGN OF NOTE SHIFT AMOUNT,
4-6=NOTE SHIFT OPTION, 0-3=RETRIG SETTING" (`MB_STORAGE.A:496`) — the P30 field is
bits 4–6; bit 7 (shift sign) and the retrigger nibble belong to other parameters.
Save first stores sign|retrigger, then ORs in `ARSHFOP` shifted left 3 bits
(`MVTOSU:58-65`) — the option is kept *doubled* in VRAM (field in bits 1–3), so the
shift lands a single field value in bits 4–6. Recall is the reverse: `LSRN #3`,
`AND #$0E` (`MVFRSU:231-235`).

#### 2.2.1 P20 — Arpeggiator region selection (`SREGLCM` bits 0–2, `ARREGON`)

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | `SREGLCM` bits 0–2 (setup +14) | `src` | `MB_STORAGE.A:500`; §1.5 |
| Stored range | 3-bit field, values 0–7; the editor can write every value | `src` | `MVTOSU:87`/`MVFRSU:243`; `SVALCAT` "(0-7)" |
| Panel range | 0–7, **raw — panel = stored** (no transform; confirmed, not assumed) | `src`+`doc` | `SVLG06`/`SVLS06` both as-is; doc §4.1 P20 "0–7" |
| Validation | 0–7 in display units (fail above 7) | `src` | `SVLV06`, `MB_LDSTSUBS.A:756` |
| Panel semantics | 0 entire kbd (off); 1/4 lower; 2/5 middle; 3/6 upper; 7 entire kbd (on) — bit 2 selects arp on/off at recall | `src`+`doc` | region mask table `ARPPGT1 = $07,$01,$02,$04,$01,$02,$04,$07` (`MB_ARPPEG.A:191`); `MVFRSU:268-270`; doc §4.1 P20 |
| Factory cross-check | FASETUP Setup 1 `SREGLCM` = $C0 → region field 0 (entire kbd, off) | `src`+`doc` | `MB_SETUPS.A:42`; doc §4.1 default 0 |

Conversion both ways is the identity: `panel = field; field = panel`.

| Panel | Field (dec) | Field (hex) | Segment / note |
| --- | --- | --- | --- |
| 0 (entire kbd, off — factory default) | 0 | $0 | min: raw |
| 4 (lower, on) | 4 | $4 | interior: raw |
| 7 (entire kbd, on) | 7 | $7 | max: raw |

#### 2.2.2 P21 — Latch control source (`SREGLCM` bits 6–7, `ARLTCHC`)

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | `SREGLCM` bits 6–7 (setup +14) | `src` | `MB_STORAGE.A:500`; §1.5 |
| Stored range | 2-bit field, values 0–3 — **stored = panel − 1** (display adds 1; store subtracts 1) | `src`+`doc` | `SVLG08` (`INC A`); `SVLS08` (`DEC A`); doc §4.1 P21 "1–4" |
| Panel↔controller mapping | panel 1 = right pedal (stored 0); 2 = left pedal (1); 3 = Button 3 (2); 4 = Button 4 (3) | `src`+`doc` | latch-controller tables `ARPPGT2 = PEDALS0,PEDALS0,BLEDOLD,BLEDOLD`, `ARPPGT3 = $40,$80,$04,$02` (`MB_ARPPEG.A:192-193`); doc §4.1 P21 |
| Validation | 1–4 in display units (fail on zero or above 4) | `src` | `SVLV08`, `MB_LDSTSUBS.A:759` |
| Factory cross-check | FASETUP Setup 1 `SREGLCM` = $C0 → stored 3 = panel 4 (Button 4) | `src`+`doc` | `MB_SETUPS.A:42`; doc §4.1 default 4 |

Decode (stored → panel): `panel = stored + 1` (`SVLG08`). Encode (panel → stored):
`stored = panel − 1` (`SVLS08`).

| Panel | Stored (dec) | SREGLCM high bits (hex) | Segment / note |
| --- | --- | --- | --- |
| 1 (right pedal) | 0 | $00 | min: stored = panel − 1 |
| 3 (Button 3) | 2 | $80 | interior: stored = panel − 1 |
| 4 (Button 4 — factory default) | 3 | $C0 | max: stored = panel − 1 |

#### 2.2.3 P22 — Latch mode (`SREGLCM` bits 3–5, `ARLTCHM`)

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | `SREGLCM` bits 3–5 (setup +14) | `src` | `MB_STORAGE.A:500`; §1.5 |
| Stored range | 3-bit field; the editor writes only 0–4 — values 5–7 are unreachable from any panel path (validator caps at 4) | `src` | `SVLV10`; `AIMLCM`; `SVALCAT` "(0-4)" |
| Panel range | 0–4, **raw — panel = stored** (confirmed: display and store are both as-is) | `src`+`doc` | `SVLG10`/`SVLS10`; doc §4.1 P22 "0–4" |
| Validation | 0–4 in display units (fail above 4) | `src` | `SVLV10`, `MB_LDSTSUBS.A:760` |
| Panel semantics | 0 latching off; 1 latch + overplay; 2 latch + arpeggiation; 3 latch and add; 4 automatic | `src`+`doc` | mode-4 special case (`ARPPEG3`, `MB_ARPPEG.A:168`); doc §4.1 P22 table |
| Factory cross-check | FASETUP Setup 1 `SREGLCM` = $C0 → mode 0 (factory default); Setup 2 $CF → mode 1 | `src`+`doc` | `MB_SETUPS.A:42,55`; doc §4.1 default 0 |

Conversion both ways is the identity: `panel = field; field = panel` (field limited
to 0–4 by the validator even though it is a 3-bit field).

| Panel | Field (dec) | Segment / note |
| --- | --- | --- |
| 0 (latching off — factory default) | 0 | min: raw |
| 3 (latch and add) | 3 | interior: raw |
| 4 (automatic — editor maximum) | 4 | max: raw; field could hold 5–7 in a corrupted dump, but no editor path can write them |

#### 2.2.4 P30 — Limit option at shift limit (`SNSSRTG` bits 4–6, `ARSHFOP`)

P30 has **three** representations. The record field is `SNSSRTG` bits 4–6; the VRAM
working value `ARSHFOP` keeps it *doubled* (field in bits 1–3, so the engine can use
it directly as an even vector index); the panel shows field + 1.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | `SNSSRTG` bits 4–6 (setup +12) | `src` | `MB_STORAGE.A:496`; §1.5 |
| Stored range (record field) | 3-bit field, values 0–6 — **stored = panel − 1** (see discrepancy below) | `src`+`doc` | `MVTOSU:58-65`; `MVFRSU:231-235`; doc §4.1 P30 "1–7" |
| VRAM representation | `ARSHFOP = field << 1` — even values $00–$0C; `LDX ARSHFOP; JMP (ARNOCYT),X` indexes the 7-entry behavior table with this even value | `src` | `MB_STORAGE.A:107`; `MB_ARPPEG.A:ARNOCYC/ARNOCYT` (823-836) |
| Panel range | 1–7, **stored = panel − 1** (display halves then adds 1; store subtracts 1 then doubles) | `src`+`doc` | `SVLG24` (`LSR A; INC A`); `SVLS24` (`DEC A; ASL A`) |
| Validation | 1–7 in display units (fail on zero or above 7) | `src` | `SVLV24`, `MB_LDSTSUBS.A:788` |
| Panel semantics (engine table) | 1 stop at limit; 2 reset to zero, resume shifting; 3 unipolar bounce (hard); 4 bipolar bounce (hard); 5–7 the soft/floating versions of 2/3/4 | `src`+`doc` | table comments at `ARNOCYT` (`MB_ARPPEG.A:830-836`: ONCE, UNIDIR HARD/BOUNCE HARD/BIDIR BOUNCE HARD, then SOFT variants) — entry numbers equal panel values; doc §4.1 P30 table |
| Factory cross-check | FASETUP Setup 1 `SNSSRTG` = $20 → field 2 = panel 3 (unipolar bounce) | `src`+`doc` | `MB_SETUPS.A:40`; doc §4.1 default **3** |

Decode (stored → panel): `panel = field + 1`, equivalently `(ARSHFOP >> 1) + 1`
(`SVLG24`). Encode (panel → stored): `field = panel − 1` — the editor stores
`(panel − 1) << 1` in `ARSHFOP` (`SVLS24`: `DEC A; ASL A`), and save then shifts the
field into record bits 4–6 (`MVTOSU: ASLN A,3`).

| Panel | Field bits 4–6 (dec) | `ARSHFOP` VRAM (hex) | Engine entry | Segment / note |
| --- | --- | --- | --- | --- |
| 1 (stop at limit) | 0 | $00 | `ARNOC1` ONCE | min: stored = panel − 1 |
| 3 (unipolar bounce — factory default) | 2 | $04 | `ARNOC3` UNIDIR BOUNCE HARD | interior: stored = panel − 1 |
| 7 (bipolar bounce, floating) | 6 | $0C | `ARNOC7` BIDIR BOUNCE SOFT | max: stored = panel − 1 |

**Discrepancy notes (feeds the §5 audit, step 13).**

- **P30 direction is inverted in the step brief.** The step 04 instructions said "stored
  value is panel + 1"; the firmware does the opposite — `SVLS24` is `DEC A; ASL A`
  (stored field = panel − 1) and `SVLG24` is `LSR A; INC A` (display = stored/2 + 1).
  Per the ground rules the firmware source wins. Doc §4.1 (panel 1–7) is consistent
  with stored = panel − 1, so no doc change is needed — only the brief's hint was
  inverted. Tag `src`.
- **Stale comment:** `MB_STORAGE.A:107` labels `ARSHFOP` "(0,2,4,6)" — the valid
  doubled values are $00–$0C (options 1–7 → field 0–6); the comment lists only half
  of them. Tag `src`.
- **Stale comment:** `MB_LDSTSUBS.A:711` (the `SVALVAJ` category-8 entry) reads
  "LATCH CONTROLLER, NOTE SHIFT OPTION" — `SVALCAT` maps P30 to category 24
  (`SVLV24`), so the note-shift-option reference on category 8 is a copy-paste leftover;
  only P21 uses category 8. Tag `src`.

### 2.3 MIDI-destination offset encodings (Instrument P12, P14–P20, P22/P26/P30/P34, P37/P40, P43/P44)

Every continuous source (wheels, sliders, gas pedals, mono pressure) and every switch
source (buttons, piano pedals) can be aimed at a **MIDI-destination parameter**
(doc §5.3, §4.2). All 15 such parameters are **Instrument** parameters; **no Setup
parameter is a MIDI destination** — `SVALCAT` (`MB_LDSTSUBS.A:674`) assigns no
destination category to any of the 30 Setup parameters, matching doc §4.1 (the
Setup's stored-vs-panel offsets are P21/P30 and the coded tempo, §2.1/§2.2).
All facts below are tagged against firmware commit `2989d47`.

Two distinct facts, kept separate throughout this section:

1. **Storage is verbatim.** The editor's get/store services are identity maps and the
   save/recall routines copy bytes as-is, so **stored byte = panel value exactly**
   (doc §5.3: "the memory holds the already-offset panel values").
2. **The ±1 is a logical offset** between the MIDI CC number a user thinks in and
   the stored destination number. The firmware applies it at *send* time: a stored
   value < 122 sends CC `stored − 1`; the Kurzweil-proprietary values 122–128 send
   their special messages with no offset; stored `0` disables the source.

#### 2.3.1 The parameters (all 15, all Instrument)

| Param | Name (doc §4.2) | Record field (§1.5) | Bit 7 of packed byte | VRAM working var (`MB_STORAGE.A`) | Family / editor range |
| --- | --- | --- | --- | --- | --- |
| P12 | Mono pressure destination | `IMONOPD` +5, bits 0–6 | All Notes Off flag (P48) | `AMPDEST` (:375, "0-125") | continuous / 0–125 |
| P14 | Left wheel primary destination | `ILWHLPD` +6, bits 0–6 | mode-send enable (P5/P6) | `ALWPDST` (:376, "0-125") | continuous / 0–125 |
| P16 | Right wheel primary destination | `IRWHLPD` +7, bits 0–6 | mono/poly (P5) | `ARWPDST` (:377, "0-125") | continuous / 0–125 |
| P43 | Left wheel secondary destination | `ILWHLSD` +8, bits 0–6 | omni on (P6) | `ALWSDST` (:378, "0-125") | continuous / 0–125 |
| P44 | Right wheel secondary destination | `IRWHLSD` +9, bits 0–6 | upper region (P9) | `ARWSDST` (:379, "0-125") | continuous / 0–125 |
| P17 | Slider A destination | `ISLDRA` +10, bits 0–6 | middle region (P8) | `ASLDRA` (:380, "0-125") | continuous / 0–125 |
| P18 | Slider B destination | `ISLDRB` +11, bits 0–6 | lower region (P7) | `ASLDRB` (:381, "0-125") | continuous / 0–125 |
| P19 | Control pedal 1 destination (gas A) | `IGASA` +12, bits 0–6 | unused | `AGASA` (:382, "0-125") | continuous / 0–125 |
| P20 | Control pedal 2 destination (gas B) | `IGASB` +13, bits 0–6 | unused | `AGASB` (:383, "0-125") | continuous / 0–125 |
| P22 | Button 1 destination | `IBDEST` +14, whole byte | n/a (whole byte) | `AB1DEST` (:384, "0-128") | discrete / 0–128 |
| P26 | Button 2 destination | `IBDEST` +15, whole byte | n/a (whole byte) | `AB2DEST` (:385, "0-128") | discrete / 0–128 |
| P30 | Button 3 destination | `IBDEST` +16, whole byte | n/a (whole byte) | `AB3DEST` (:386, "0-128") | discrete / 0–128 |
| P34 | Button 4 destination | `IBDEST` +17, whole byte | n/a (whole byte) | `AB4DEST` (:387, "0-128") | discrete / 0–128 |
| P37 | Right piano pedal destination | `IRPDEST` +29, whole byte | n/a (whole byte) | `ARPDEST` (:396, "0-128") | discrete / 0–128 |
| P40 | Left piano pedal destination | `ILPDEST` +26, whole byte | n/a (whole byte) | `ALPDEST` (:397, "0-128") | discrete / 0–128 |

Field labels (bit-7 meanings, "0-6=…" 7-bit fields): `MB_STORAGE.A:534–549`; the
family split and editor ranges come from `VALCAT` (`MB_LDSTSUBS.A:51–90`) — category
8 (P12, P14–P20) and category 10 (P22/P26/P30/P34, P37/P40) — with the same split
the doc lists in §5.3. Tag `src`.

#### 2.3.2 Storage path is verbatim (no transform)

- **Editor get/store.** `VALG08`/`VALS08` (continuous, `MB_LDSTSUBS.A:307/541`) and
  `VALG10`/`VALS10` (discrete, :315/550) return/store the working variable
  **untransformed** — header: "UNITS OF VALUE TO BE STORED ARE DISPLAY (USER) UNITS".
  No ±1 anywhere at the panel boundary. Tag `src`.
- **Validators.** `VALV08` (:173) accepts 0–125 (category 8); `VALV10` (:177)
  accepts 0–128 (category 10). Tag `src`.
- **Save.** `MVFRAI` (`MB_XPCMSUBS.A:459`) copies the working vars `AFXDVEL`–`AGASB`
  into record bytes `IFXDVEL`–`IGASB`, OR-ing in bit-7 flag bits — destination bits
  0–6 pass through **as-is**; the four button destinations are copied "AS-IS (RANGE
  0-128)"; pedal destinations likewise. Tag `src`.
- **Recall.** `MVTOAI` (:291) is the exact inverse (strips bit 7, restores working
  vars verbatim). Tag `src`.

#### 2.3.3 Offset rules and conversion (both ways)

The logical destination space, against the stored byte:

- `0` = **off** — source disabled; every send path skips zero (`BEQ` in the
  per-source scans `MB_PLAY.A:OC08–OC12`, `PPSEND`/`BUSEND`).
- `1–121` = plain control change; sent CC number = **stored − 1** (`GCCDEST`:
  `TXA; DEC A`, "CONVERT TO TRUE MIDI CONTROL NUMBER, 0-120"). E.g. volume (CC 7)
  is stored 8 — the doc §5.3 "enter 8" rule.
- `122–125` = Kurzweil channel messages, **no offset** (§2.3.4 table).
- `126–128` = Kurzweil system-real-time one-shots, **no offset** — reachable on the
  discrete family only (the editor caps continuous sources at 125).
- Plain CC **121 is unreachable**: stored 122 is pitch bend, so no destination
  sends CC 121 (GCCDEST/SWTSEND headers: "CAN'T SEND 121"). Tag `src`+`doc`.

```text
encode(logical):   # app model -> stored byte (family: continuous max 125, discrete max 128)
    if logical == OFF:          return 0            # source disabled, nothing sent
    if 122 <= logical <= 128:   return logical      # Kurzweil special, stored as-is
    if 0 <= logical <= 120:     return logical + 1 # CC N is stored as destination N+1
    if family == continuous:    invalid             # 126-128 not writable on continuous sources

decode(stored):    # stored byte -> app model (family as above)
    if stored == 0:             return OFF
    if family == continuous:    assert stored <= 125   # editor cap; reject 126-127 found in dumps
    if family == discrete:      assert stored <= 128
    if 122 <= stored <= 128:    return stored         # Kurzweil special, as-is
    if 1 <= stored <= 121:      return stored - 1   # sends CC stored-1
```

#### 2.3.4 Runtime send paths (what the stored value means on the wire)

**Continuous sources** — `GCCDEST` (`MB_SENDSUBS.A:214`). Stored < 122 sends one CC
message (status `$B0|ch`, data byte = source value >> 1, `LSR A`). Pots are native
8-bit (0–255), so the shift yields the full 7-bit CC range. Destination **7 (data
entry)** additionally sends a second byte carrying the value's LSB — the doc §5.3
"8-bit quirk": slaves see a change only after ≥2 increments. Tag `src`+`doc`.

**Switch sources** — `SWTSEND` (:389). Stored ≥ 126 → system-real-time one-shot
(§5.3/§5.4); stored ≤ 125 → value doubled first (`ASL A`) then `GCCDEST`, so a
0–127 on/off value round-trips unchanged. Pedals scan active instruments in
`PPSEND` (:310), buttons in `BUSEND` (:340); both skip stored 0. Tag `src`.

**Special values (no offset):**

| Stored | Function | Message sent (per `GCCDEST`/`SWTSEND` header comments) |
| --- | --- | --- |
| 122 | Pitch bend (bipolar) | `$E0` + LSB/MSB remapped: comment lists raw 0 → $00:$00, 128 → center $40:$00, 255 → $7F:$80 (actual code `MB_SENDSUBS.A:246-253` masks LSB `& $40`, sending `$40` then `$7F`) |
| 123 | Channel pressure | `$D0` + 7-bit `raw >> 1` (`LSR A` at `MB_SENDSUBS.A:262`) |
| 124 | Pitch bend up (unipolar) | `$E0` remapped: raw 0 → $40:$00, 128 → $60:$00 |
| 125 | Pitch bend down (unipolar) | `$E0` remapped: raw 0 → $40:$00, 128 → $20:$00 |
| 126–128 | Sequencer Start / Continue / Stop — **switch destinations only** | system-real-time `$FA`/`$FB`/`$FC`, sent **only if value ≥ $40** ("on"); nothing when the value is "off" |

Tag `src`.

#### 2.3.5 Round-trip rows (one table per distinct rule)

Two rules exist: **Rule A** — continuous family, editor range 0–125 (P12, P14–P20,
P43/P44); **Rule B** — discrete family, editor range 0–128 (P22/P26/P30/P34,
P37/P40). Both share the same conversion (stored = panel verbatim; logical ±1 below
122); they differ only in which special values are reachable.

##### Rule A — continuous destinations (stored 0–125)

| Panel | Stored (dec) | Logical / what is sent | Segment / note |
| --- | --- | --- | --- |
| 0 (no response — factory for sliders/gas) | 0 | off; nothing sent | min: verbatim, no offset |
| 8 (volume) | 8 | CC 7; sent value = pot position >> 1 | interior: logical CC N ↔ stored N+1 |
| 123 (channel pressure) | 123 | channel pressure, no offset | special: Kurzweil as-is |
| 125 (editor maximum) | 125 | pitch bend down, no offset | max: special value is the editor maximum |

##### Rule B — discrete destinations (stored 0–128)

| Panel | Stored (dec) | Logical / what is sent | Segment / note |
| --- | --- | --- | --- |
| 0 (no response — factory for buttons 2–4) | 0 | off; nothing sent | min: verbatim, no offset |
| 65 (sustain pedal) | 65 | CC 64; on/off value (0–127) round-trips unchanged | interior: logical CC N ↔ stored N+1 |
| 128 (sequencer Stop) | 128 | `$FC` one-shot if value ≥ $40; nothing otherwise | max: special, as-is (reachable on this family only) |

#### 2.3.6 Factory cross-checks (factory instrument #1, `FAINSTR`, `MB_SETUPS.A:202`)

| Param | Stored (factory, with source comment) | Sent / logical | Doc §4.2 default |
| --- | --- | --- | --- |
| P12 mono pressure | 123 (`$00+123`, "MONO PRESSURE TO CHANNEL PRESSURE") | channel pressure (no offset) | 123 ✓ |
| P14 left wheel | 122 (`$80+122`, "LEFT WHEEL TO PITCH BEND") | pitch bend (no offset) | 122 ✓ |
| P16 right wheel | 2 (`$80+2`, "RIGHT WHEEL TO MIDI 1 (MODULATION)") | CC 1 modulation (= stored − 1) | 2 ✓ |
| P43 left wheel secondary | 0 (`$00+0`) | off | 0 ✓ |
| P44 right wheel secondary | 3 (`$80+3`, "RIGHT WHEEL SECONDARY=BREATH") | CC 2 breath (= stored − 1) | 3 ✓ |
| P17/P18 sliders, P19/P20 gas pedals | 0 (`$80+0` / `0`) | off | 0 ✓ |
| P22 Button 1 | 8 ("BUTTON 1=VOLUME") | CC 7 volume (= stored − 1) | 8 ✓ |
| P26/P30/P34 Buttons 2–4 | 0 | off | 0 ✓ |
| P37 right pedal | 65 ("RIGHT PEDAL TO MIDI 64 (SUSTAIN)") | CC 64 sustain (= stored − 1) | 65 ✓ |
| P40 left pedal | 67 ("LEFT PEDAL TO MIDI 66 (SOSTENUDO)") | CC 66 sostenuto (= stored − 1) | 67 ✓ (doc's correction of the manual's 68) |

Every nonzero factory destination satisfies *sent CC = stored − 1*; the two
Kurzweil defaults (122, 123) confirm the no-offset special range. Tag `src`+`doc`.

**Discrepancy notes (feeds the §5 audit, step 13).**

- **Doc §4.2 P14 overstates the continuous range.** It lists "0, 1–125 (offset) +
  Kurzweil-proprietary 122–128", but the editor validator for continuous destinations
  is `VALV08` (accepts 0–125, `MB_LDSTSUBS.A:173`): values 126–128 (sequencer
  one-shots) are unreachable on wheels/sliders/gas/mono-pressure. Only the discrete
  family (buttons, pedals) can store 126–128; for continuous sources the reachable
  Kurzweil specials are 122–125. Tag `src`.
- **Doc §5.3 "MIDI Specification destinations (0–121)" vs CC 121.** Plain control
  changes reachable are CC 0–120 only: `GCCDEST` decrements to "TRUE MIDI CONTROL
  NUMBER, 0-120" and the SWTSEND header marks destinations 97–121 "UNDEFINED …
  (CAN'T SEND 121)" — stored 122 is pitch bend, so CC 121 has no destination.
  Tag `src`.
- **Doc §5.3 "may need +1" is never optional in v3.** Every stored value < 122
  sends `stored − 1` (`GCCDEST`: `DEC A`); no path exists that sends CC = stored
  for a plain destination. The +1 applies to all of destinations 1–121. Tag `src`.
- **Record field labels allow up to 127.** Continuous destination fields are labeled
  "0-6=" (7-bit, `MB_STORAGE.A:534–542`) while the editor writes 0–125 and the VRAM
  comments say "0-125": a corrupted or hand-edited SysEx dump could hold 126–127 in
  a continuous field (or any byte in a pedal/button field). The app should validate
  on read against the per-family editor range (≤125 continuous / ≤128 discrete)
  and reject the rest. Tag `src`.
- **Doc §4.2 P37/P40 "same as P14" conflates the two editor ranges.** Pedals use
  category 10 (`VALV10`, 0–128 incl. sequencer one-shots); wheels use category 8
  (`VALV08`, 0–125). The pedal range matches P14's *documented* text (which lists
  122–128) but not P14's *editor* range. Tag `src`.

### 2.4 Sweep and consolidated table (step 06)

This section sweeps every firmware routine that **loads or stores** a Setup,
Instrument, Master, or list record — looking for stored-vs-panel transforms not
already documented in §2.1–§2.3 — then consolidates the result into
per-group transform subsections, a single consolidated encoding table that
covers every parameter id exactly once (Pass C), and a master round-trip
index (Pass D). All firmware references are to commit `2989d47` of
`MIDIBoard_Source/src/`.

**Scope.** In scope: the record compress/expand pair (`MB_XPCMSUBS.A`), the
panel parameter layer (`MB_LDSTSUBS.A`: `VAL*` instrument, `SVL*` setup),
addressing (`MB_MISCSUBS.A`), the edit/save flows (`MB_EDIT.A`,
`MB_IMMEDACC.A`), power-up init (`MB_INIT.A`), the SysEx bulk paths
(`MB_IOSUBS.A`), factory restore (`MB_DIAGS.A:RESTOR*`), the arpeggiator
note-list capture (`MB_ARPPEG.A:ARCAPTR`), and the legacy cassette path
(`MB_CASSETTE.A`). Out of scope: playback/VRAM consumers (`MB_PLAY.A`,
`MB_TOUCHC.A`, `MB_SENDSUBS.A`) which decode already-loaded values rather
than records; the NVRAM checksum (`NVRCKSG`/`NVRCKSC`) owned by step 07; and
the v2.x→v3.x converter `MLOAD3`/`NVRCVRT` owned by step 08 (it is noted in
the log row but not transformed here). Factory ROM data (`MB_SETUPS.A`:
`FASETUP`/`FLSETUP`/`FAINSTR`/`FLINSTR`) is the *source* of §1.5 field
contents, not a load/store routine.

#### 2.4.1 Sweep log

One row per routine, grouped into batches of ≤3; each batch is examined in one
carry-over commit. "Touched" names the record kind(s) and direction at the
NVRAM or panel boundary. Status: `todo` → `done (note)` as each batch is
examined (§2.4.1 is updated in place; see §2.4.2 for the resulting transforms).

| # | routine / file:lines | records touched | status |
| --- | --- | --- | --- |
| — | **Batch 1 — Setup record core** (`MB_XPCMSUBS.A`) | — | — |
| 1 | `MVTOSU` — `MB_XPCMSUBS.A:35–135` | Setup (write: compress VRAM → record) | done — nibble/packing only, no value transform: `SLOSPLT`/`SHISPLT` ← splits verbatim; `SATKREL` = attack hi / release lo nibble (4-bit each); `STOUPRS` = touch hi / pressure lo; `SNSSRTG` = shift sign bit 7 \| retrigger nibble \| shift option field bits 4–6 (VRAM keeps option doubled); `SNSAGAS` = gliss flag bit 7 \| play-order bits 4–6 (3-bit) \| shift *magnitude* bits 0–3 (`ABS` of signed `ARSHIFT`); `SREGLCM`/`SATEMPO` as §2.1–§2.2; `SDURVEL` = velocity source bits 5–7 \| note duration bits 0–4; `SSHFLMT` verbatim |
| 2 | `MVFRSU` + `LDSETU1–7` — `MB_XPCMSUBS.A:136–289` | Setup (read: expand record → VRAM, retransmit) | done — exact inverse of row 1 (splits verbatim; nibbles unpacked to `ATTWRK`/`RELWRK`/`TCHWRK`/`PRSWRK` via `MVTOWRK`, a plain store, `MB_TOUCHC.A:28`; shift reassembled as two's complement from magnitude + sign bit; region bit 2 sets arp on/off — runtime, not encoding). No transform beyond row 1's packing |
| — | **Batch 2 — Instrument record core** (`MB_XPCMSUBS.A`) | — | — |
| 3 | `MVTOAI` — `MB_XPCMSUBS.A:291–458` | Instrument (read: record → active control block) | done — `IMCHAN`: ch byte = channel−1 (bits 0–3, 0-origin) \| mono count−1 (bits 4–7); `IPROG` verbatim (wire −1 at send, `XMITAI`); `ITRANSP` verbatim signed (VRAM adds +21 key bias — runtime); `IVELWMD` = vel option bits 4–6 \| right wheel mode bits 2–3 \| left wheel mode bits 0–1; bit-7s of `IFXDVEL`–`ISLDRB` → runtime flag byte (poly-press / mode-enable / mono-poly / omni / 3 region bits); velocity map rebuilt from `ILPVOFV`/`ILPVONV` bit 7s (MSB/LSB) → `AVMAP` = map×2; pressure map likewise from right pedal bit 7s; all other values copied with bit 7 stripped |
| 4 | `MVFRAI` — `MB_XPCMSUBS.A:459–628` | Instrument (write: active control block → record) | done — exact inverse of row 3, plus zero-fills the record first (undefined bits = 0); pedal ON/OFF value bytes keep bit 7 for the map MSB/LSB (values are 7-bit), button OFF bytes keep bit 7 for mode; continuous/button destinations OR'd with their flag bits (as §2.3). No value transforms beyond rows 1–4's packing |
| — | **Batch 3 — Setup panel layer** (`MB_LDSTSUBS.A`) | — | — |
| 5 | `SVALCAT` + `SVLV00–26` / `SVALVAL` — `MB_LDSTSUBS.A:668–805` | Setup (validate, panel units) | done — category table (`MB_LDSTSUBS.A:674`) and all 13 validators read; display-unit ranges confirmed for every existing setup param: splits 21–108 (±21 test + mutual-overlap check `SVLV00/02`); sliders 0–10; region 0–7; latch src 1–4 (zero fails); latch mode 0–4; play order / velocity source 0–7 (shared cat 12); gliss 0/1; shift ±12 two's complement; tempo raw byte (accepts 0–13, 20–255 — consistent with §2.1); duration 0–19; **shift limit 1–88 in firmware vs doc "0–88" (discrepancy, §2.4.7)**; option 1–7 |
| 6 | `SVLG00–24` / `SVALGET` — `MB_LDSTSUBS.A:807–895` | Setup (read, panel units) | done — the only non-identity getters: splits `AD #21` (±21), latch src `INC A` (+1, §2.2.2), gliss bit-7→bit-0 double roll, option `LSR; INC` (÷2+1, §2.2.4); every other setup getter returns the working value as-is (sliders, region, latch mode, play order, velocity source — `ARNTVEL` is the 3-bit field, shift two's complement as-is, tempo/duration/limit raw bytes) |
| 7 | `SVLS00–24` / `SVALSTO` — `MB_LDSTSUBS.A:897–975` | Setup (write, panel units) | done — exact inverses of row 6 (`SB #21`, `DEC A`, bit-0→bit-7, `DEC; ASL`); region store also rebuilds the runtime region mask (`ARPPGT1,X → ARRNMS`), tempo/duration stores trigger `UPDATPO` work-value recompute when the arp is on — both runtime, not encoding. No transform beyond rows 5–6 |
| — | **Batch 4 — Instrument panel layer** (`MB_LDSTSUBS.A`) | — | — |
| 8 | `VALCAT` + `VALV00–26` / `VALVAL` — `MB_LDSTSUBS.A:30–145` | Instrument (validate, panel units) | done — 13 categories cover all 48 params; display-unit ranges: channel/count 1–16 (zero fails); program **0** or 1–128; transpose −99…+99 (two's complement); bit flags 0/1; continuous dests **0–125** (CMP #126 — doc's "122–128" for P14/P43/P44 is not writable above 125, discrepancy); discrete dests (button + pedal) **0–128**; button/pedal values: continuous dest → 0–127, sequencer dest (≥126) → **only 0 or 127**; vel map 1–4; pressure map 1–2; vel option 0–4; wheel mode 0–3; fixed velocity **1–127** (zero fails — doc says 0–127, discrepancy); MIDI modes 0–2 |
| 9 | `VALG00–26` / `VALGET` — `MB_LDSTSUBS.A:147–268` | Instrument (read, panel units) | done — header: "UNITS OF FETCHED VALUE ARE DISPLAY (USER) UNITS, NOT STORED UNITS"; non-identity getters: P1 = channel byte + 1 (mute flag bit stripped); P3 = `SB #21` (cancels MVTOAI key bias → display equals record); P5/P6 three-state decode (enable bit clear → 0, else direction set → 2 / clear → 1); P45 = `AVMAP/2 + 1` (LSR; INC); P46 = `APMAP + 1`; everything else as-is (count, program, vel option / wheel modes, all destinations incl. secondaries, button/pedal 7-bit values, fixed velocity) |
| 10 | `VALS00–26` / `VALSTO` — `MB_LDSTSUBS.A:305–664` | Instrument (write, panel units) | done — exact inverses of row 9: P1 −1 (mute bit preserved from old value), P3 +21, P45 `DEC; ASL` (×2 into AVMAP), P46 `DEC`; three-state store sets enable bit + direction per param; button/pedal/dest/values plain stores. Also found: pedal **on/off** values write to `ARPON`/`ARPOFF` (pedal **destinations** live in `ARPDEST`) — the SVAL-section label is ambiguous, but the pedal *destination* getters/stores (row 9/10 dest paths) confirm `ARPDEST` holds destinations |
| — | **Batch 5 — Addressing and master** | — | — |
| 11 | `SETIADR`/`SETLADR` (+`INSCLSS`) — `MB_MISCSUBS.A:110–152` | Instrument + list (index → address, A-bank re-map) | done — pure index→address math, no value encoding: `SETIADR` 0 → scratch `INSTR0`; main (1–89) = −1×32 + `INSTRS`; group B (129–217) re-mapped contiguous first (`SB #(129−90)`); `SETLADR` 90–99 (bit-7 = auxiliary) → −90, group B `SB #118`, ×(NMLBYTS+2) = **30** + `MLISTS` — stride 30 = 28 message bytes (`NMLBYTS`, `MIDIBORD.A:270`) + 2 header bytes (`MLCOUNT`/`MLCHAN`, `MB_STORAGE.A:513-516`), matching §1.6; `INSCLSS` is a class test only (Z/C flags, no data) |
| 12 | `CALCSUA` — `MB_MISCSUBS.A:413–430` | Setup (index → address) | done — `DEC A` (setup number −1, 0-origin) × 18 + `SETUPS`; pure addressing exactly matching the §1.6 formula, no value encoding |
| 13 | `MASTRS` save + `MSTRVAL` — `MB_EDIT.A:1528–1680` | Master (write + validate) | done — both master params are **raw/identity**: power-up recall `MOV MRSCHAN,RSCCHAN` / `MOV MSYSXID,SYSEXID` as-is (`MB_INIT.A:101-102`), save is the inverse plain `MOV`; only non-identity behavior is write-path editor normalization of P1: keypad entry 17–99 is **clamped to 99** (`MSTRVAL` `LDA #99`) and decrement-stepping from 98 jumps to 16 (`MASTRVD`) — legal stored values are 0–16 or 99, P2 is raw 0–127 (`BPL`). No storage transform; defaults 0/0 (doc §4.3) |
| — | **Batch 6 — Edit-flow record I/O** (`MB_EDIT.A`) | — | — |
| 14 | `INEOSV0–3` instrument save — `MB_EDIT.A:368–412` | Instrument (write, 32-byte copy of INSTR0) | done — **raw identity**: save loop copies all 32 bytes of `INSTR0` verbatim (`LDA INSTR0,Y; STA (U0),Y`, `LDY #INSTRE-INSTRS-1`, `BPL` loop) to the NVRAM address from `SETIADR`, then checksum; no transform anywhere in the write path — the working buffer already holds panel units (rows 9–10) |
| 15 | `SUEOAD`/`SUEODL*` setup item add/delete — `MB_EDIT.A:530–720` | Setup item refs (write, direct byte edit) | done — **raw identity**: the 8 item bytes store panel numbers verbatim (main instruments 1–89 / lists 90–99, auxiliary bit-7 = 129–217 / 218–227, 0 = null slot). Add: scan for duplicate (err 42), write number as-is into first zero slot (full → err 43); delete: `STA #0` the found slot (err 45 if it would leave zero instruments, err 44 if not present); save-under-name: raw 17-byte copy loop. No value transform |
| 16 | `MLEDIT`/`MLEEDT*` + `VALLVAL` list edit/save — `MB_EDIT.A:1013–1290` | List (read into MLIST0, write back, direct) | done — **raw identity** in both directions: entry copies all 30 bytes NVRAM → `MLIST0` as-is, save (`MLEEDT6`) is the inverse copy + checksum; edited values stored verbatim (P3–P30 entered in hex, any of 256 values valid). Only non-identity: write-path clamp on P2 channel modifier — `VALLVAL` rewrites 17–98 → **99** (= arpeggiator note-list marker, doc §4.5), P1 is 0–28, decrement-stepping from 99 jumps to 16. Same clamp shape as master MP1 (§2.4.17) |
| — | **Batch 7 — Bulk and restore** | — | — |
| 17 | `MIDUMP` — `MB_IOSUBS.A:94–155` | Whole region (read, SysEx out) | done — **raw identity in memory space**: streams every byte of NVRAM verbatim (`LDA (U3); SENDNBB; INC U3` from `NVRAM` to `ENVRAM`) under the dump header, EOX at end; each byte serialized as two nibble groups on the wire (`SENDNBB`) — transport framing only, values unchanged (wire layout is step 08's domain) |
| 18 | `MILOAD` (+`MLOAD3`) — `MB_IOSUBS.A:156–246` | Whole region (write, SysEx in; v3.x raw) | done — **raw identity** for 3.x files: the recognized dump's data bytes are assembled back into NVRAM byte-for-byte (`MIMERGE`, MLSTATE state machine), then checksum-verified. Legacy: a 2.x file (ends at NVRAM+4096) triggers `NVRCVRT`, an in-place v2→v3 record-format migration (step 08's domain) — the only non-identity path, and v3 firmware loads of v2 files |
| 19 | `RESTOR`/`RESTOR1–C` factory restore — `MB_DIAGS.A:1060–1185` | All records (write, ROM copy) | done — **raw identity**: sequential byte copies from the factory ROM patterns to NVRAM — banks (`SBANK→BANKS`), master 2 bytes (`SMASTER→MASTERS`), setups `FASETUP/FLSETUP→SETUPS` (18 B each), instruments `FAINSTR/FLINSTR→INSTRS` (32 B each, both groups), lists `FALISTS/FLLIST→MLISTS` (30 B each) + "KMSI" marker, then checksum. No value transforms anywhere; FILL patterns supply the defaults |
| — | **Batch 8 — Remaining stores** | — | — |
| 20 | `AIMSAV*` immediate-access save — `MB_IMMEDACC.A:305–420` | Setup (via MVTOSU) + list (note-list capture) | done — save = `MVTOSU` record packer (re-uses the setup encoding of rows 3–4: P1/P2 split ±21 etc.) + `NVRCKSG`; optional INS/CH path selects a list number (`INSIN`, error 46 if not a list) then calls `ARCAPTR` — no new transforms, capture format in §2.4.24 |
| 21 | `ARCAPTR` arp note-list capture — `MB_ARPPEG.A:1678–1725` | List (write, note-list variant §1.5) | done — writes the list record in NVRAM directly (U0 = `SETLADR`): P1 = note count as-is, **P2 = $63 (99) hardcoded marker**, P19 = most-recent velocity as-is, keys stored as captured MIDI numbers (internal arp key + 21 bias), P20–P27 = velocity nibble pairs (4-bit quantize of the 8-bit velocity, MSB/LSB alternating), then `NVRCKSG`. Non-identity: the −21 key bias (internal arp scale) and nibble packing; doc §4.5 matches |
| 22 | `CASSDMP`/`CASSRES*` cassette — `MB_CASSETTE.A:60–417` | Whole region (legacy cassette; app out of scope) | done — **raw in memory space**: streams NVRAM byte-for-byte, each byte EOR'd with a transport ex-OR mask (`CASSEXM`) + per-record checksums; load applies the inverse XOR, verifies each record in a buffer, then writes verbatim to `NVRAM + (n−1)×size`, full 63-record bitmap, then whole-region checksum (+v2→v3 `NVRCVRT` if needed). Legacy hardware path — out of scope for the web app; mask/checksum are transport details (step 08) |

#### 2.4.2 Setup — split points P1/P2 (`SLOSPLT`/`SHISPLT`, setup +8/+9)

The record stores the split points as *scan-sequence key numbers* (0-origin from
the lowest key); the panel shows MIDI note numbers. The ±21 conversion lives in the
panel layer only — `MVTOSU`/`MVFRSU` copy splits verbatim between record and VRAM.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | `SLOSPLT` (setup +8), `SHISPLT` (+9) — full byte each | `src` | `MB_STORAGE.A:492-493`; §1.5 |
| Stored range | 0–87 (= panel 21–108, MIDI note numbers C3…G8); stored = **panel − 21** | `src`+`doc` | `SVLS00` (`SB #21`); `SVALCAT` "(21-108 …)"; doc §4.1 P1/P2 "21–108" |
| Panel↔stored | panel = stored + 21 (`SVLG00`); stored = panel − 21 (`SVLS00`) — the only non-identity setup transform besides latch src / gliss flag / option | `src`+`doc` | `MB_LDSTSUBS.A:826-831`, `916-921`; doc §4.1 |
| Validation | 0–87 in key units after the −21; plus mutual overlap check: P1 must be ≤ current right split, P2 ≥ left split (overlap returns `56 err`) | `src`+`doc` | `SVLV00/02` (`MB_LDSTSUBS.A:722-743`); doc §4.1 P2 "must be ≥ P1, else 56 err" |
| Factory cross-check | FASETUP Setup 1 splits $1B/$3F = key numbers 27/63 → panel 48 (C3) / 84 (C6), the documented defaults | `src`+`doc` | `MB_SETUPS.A:36-37`; doc §4.1 defaults 48/84 |

Conversion both ways is a constant offset of 21 (the scan-sequence key number of
middle C, `60 − 39`): `panel = stored + 21`, `stored = panel − 21`.

| Panel (MIDI note) | Stored (dec) | Stored (hex) | Segment / note |
| --- | --- | --- | --- |
| 21 (lowest key) | 0 | $00 | min: stored = panel − 21 |
| 48 (C3 — factory default) | 27 | $1B | interior: stored = panel − 21 |
| 108 (highest key) | 87 | $57 | max: stored = panel − 21 |

#### 2.4.3 Setup — slider settings P10–P14 (`SATKREL`, `STOUPRS`, retrigger nibble)

All five performance-slider settings are **raw 0–10** in every representation
(panel, VRAM working value, record nibble). The only difference is *packing*:
`SATKREL` = attack hi / release lo nibble, `STOUPRS` = touch hi / pressure lo
nibble, retrigger = low nibble of `SNSSRTG`.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | P10/P11 `SATKREL` +10 (bits 4–7 / 0–3); P12/P13 `STOUPRS` +11; P14 = `SNSSRTG` bits 0–3 | `src` | `MB_STORAGE.A:494-496`; §1.5 |
| Stored range | 4-bit fields, values 0–10 — **raw, panel = stored** (a nibble can hold 0–15; the validator caps at 10) | `src`+`doc` | `SVLV04` (`CMP #11`); doc §4.1 P10–P14 "0, or 1–10" |
| Panel↔stored | identity in all three layers: `SVLG04`/`SVLS04` read/write the working value as-is; `MVTOSU`/`MVFRSU` pack/unpack the nibble with no scaling (`MVTOWRK` is a plain store) | `src`+`doc` | `MB_LDSTSUBS.A:831`, `921`; `MB_TOUCHC.A:28`; §2.4 rows 1–2 |
| Panel semantics | 0 = follow the physical slider position; 1 (fully down) – 10 (fully up) = fixed setting, slider input ignored | `src`+`doc` | doc §4.1 P10 "Meaning" column |
| Factory cross-check | FASETUP Setup 1 `SATKREL` = $00, `STOUPRS` = $00 → all 0 (factory default) | `src`+`doc` | `MB_SETUPS.A:38-39`; doc §4.1 defaults 0 |

Conversion both ways is the identity: `panel = field; field = panel` (0–10 in a 4-bit nibble).

| Panel | Stored nibble (dec) | Segment / note |
| --- | --- | --- |
| 0 (follow slider — factory default) | 0 | min: raw |
| 5 (mid-travel fixed setting) | 5 | interior: raw |
| 10 (fully up — editor maximum) | 10 | max: raw; nibble could hold 11–15 in a corrupted dump, but no editor path can write them |

#### 2.4.4 Setup — play order + glissando P23/P24 (`SNSAGAS` bits 0–6 / bit 7)

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | P23 play order = `SNSAGAS` bits 4–6; P24 gliss flag = `SNSAGAS` bit 7 (VRAM: `ARSEQNC` bits 0–2, `ARGLISS` bit-7 flag byte) | `src` | `MB_STORAGE.A:498`; §1.5 |
| P23 stored range | 3-bit field, values 0–7 — **raw, panel = stored** (as-is in all three layers) | `src`+`doc` | `SVLG12`/`SVLS12`; `SVLV12` (`CMP #8`); doc §4.1 P23 "0–7" |
| P23 panel semantics | 0 as played; 1/5 up-down; 2/6 up then down… (doc P23 table); odd = no end-note repeats, even = repeats | `src`+`doc` | doc §4.1 P23 table |
| P24 stored form | 0/1 **as a bit flag**: VRAM keeps it in bit 7 (`ARGLISS`), record bit 7 of `SNSAGAS`; the editor rolls bit 0 ⇄ bit 7 | `src`+`doc` | `SVLS14` (`LSR A; ROR A`); `SVLG14` (two rolls + mask) |
| P24 validation | 0/1 in display units (fail above 1) | `src`+`doc` | `SVLV14`; doc §4.1 P24 "0–1" |
| Factory cross-check | FASETUP Setup 1 `SNSAGAS` = $0C → play order 0, gliss off (documented defaults) | `src`+`doc` | `MB_SETUPS.A:41`; doc §4.1 defaults 0/0 |

P23 conversion is the identity: `panel = field; field = panel` (0–7 in a 3-bit
field). P24 conversion is a bit-position move only: `panel = flag; field =
panel` (0/1 in a 1-bit field).

| Panel | Field (dec) | Segment / note |
| --- | --- | --- |
| P23 = 0 (as played — factory default) | 0 | min: raw |
| P23 = 4 (up-down, end notes repeated) | 4 | interior: raw |
| P23 = 7 (random C); P24 = 0 / 1 | 7; gliss flag 0 / $80 in `SNSAGAS` bit 7 | max: raw; flag row shows record byte form |

#### 2.4.5 Setup — note shift P25 (`SNSSRTG` bit 7 sign + `SNSAGAS` bits 0–3 magnitude)

P25 is a **signed** value stored *split across two record bytes*: the sign in
`SNSSRTG` bit 7, the magnitude (0–12) in `SNSAGAS` bits 0–3. The VRAM working
value `ARSHIFT` is the ordinary two's-complement byte (−12…+12), so panel = stored
value exactly; the split is a packing detail of the record.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | sign = `SNSSRTG` bit 7; magnitude = `SNSAGAS` bits 0–3 (4-bit field, holds 0–15) | `src` | `MB_STORAGE.A:496-498`; §1.5 |
| Stored range | signed −12…+12 — **raw two's complement, panel = stored** (no offset); negatives are entered in complement form | `src`+`doc` | `SVLG16`/`SVLS16` as-is; doc §4.1 P25 "−12…+12, negatives via complement entry" |
| Panel↔stored | `panel = ARSHIFT` (two's complement); record: sign bit from bit 7, magnitude `ABS(ARSHIFT)` (`MVTOSU`), rebuilt on read (`MVFRSU`) | `src`+`doc` | `MB_LDSTSUBS.A:862`, `955-957`; rows 1–2 |
| Validation | accept if 0…+12 or −1…−12 (two's-complement compares) | `src`+`doc` | `SVLV16` (`CMP #13` / `CMP #-12`) |
| Factory cross-check | FASETUP Setup 1: sign bit clear, magnitude $0C → +12 (doc notes factory Setup 1 uses +12; default is 0) | `src`+`doc` | `MB_SETUPS.A:40-41`; doc §4.1 P25 |

Conversion both ways is the identity on the signed value: `panel = stored` (two's
complement byte; max magnitude 12 fits the 4-bit field with room to spare).

| Panel | Sign bit (SNSSRTG b7) | Magnitude (SNSAGAS nibble) | Segment / note |
| --- | --- | --- | --- |
| −12 (min) | 1 | 12 ($0C) | min: raw two's complement |
| 0 (default) | 0 | 0 ($00) | interior: raw two's complement |
| +12 (max; factory Setup 1) | 0 | 12 ($0C) | max: raw two's complement |

#### 2.4.6 Setup — note duration + velocity source P27/P28 (`SDURVEL`)

Both arp note fields share one record byte: `SDURVEL` bits 0–4 = duration,
bits 5–7 = velocity source. Both are **raw** in every layer.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | P27 duration = `SDURVEL` bits 0–4 (5-bit, holds 0–31); P28 velocity source = bits 5–7 (3-bit, holds 0–7) | `src` | `MB_STORAGE.A:503`; §1.5 |
| P27 stored range | 0–19 — **raw, panel = stored** (validator caps the 5-bit field at 19) | `src`+`doc` | `SVLG20`/`SVLS20`; `SVLV20` (`CMP #20`); doc §4.1 P27 "0, 1–9, 10–19" |
| P28 stored range | 0–7 — **raw, panel = stored** (`ARNTVEL` is the 3-bit field itself) | `src`+`doc` | `SVLG12`/`SVLS12`; `SVLV12` (`CMP #8`); doc §4.1 P28 "0–7" |
| Factory cross-check | FASETUP Setup 1 `SDURVEL` = $27 → duration 7 (1 beat), velocity source 1 (as played when latched) — documented defaults | `src`+`doc` | `MB_SETUPS.A:44`; doc §4.1 defaults 7/1 |

Conversion both ways is the identity for both fields (byte = velocity source << 5 \|
duration).

| Panel | Stored field (dec) | `SDURVEL` byte (hex) | Segment / note |
| --- | --- | --- | --- |
| P27 = 0 (mono pressure) / P28 = 0 (fixed from instrument P47) | 0 / 0 | $00 | min: raw |
| P27 = 7 (1 beat) / P28 = 1 (as played when latched — factory default) | 7 / 1 | $27 | interior: raw; matches factory byte exactly |
| P27 = 19 (2 s) / P28 = 7 (control pedal 2 — editor max) | 19 / 7 | $F3 | max: raw; editor maxima |

#### 2.4.7 Setup — shift limit P29 (`SSHFLMT`, setup +17)

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | `SSHFLMT` bits 0–6 (full byte; bit 7 unused) | `src` | `MB_STORAGE.A:504`; §1.5 |
| Stored range | **firmware validator accepts 1–88** (`BEQ fail` on zero, `CMP #89`) — raw byte | `src` | `SVLV22`, `MB_LDSTSUBS.A:786-790` |
| Discrepancy | doc §4.1 P29 says "0–88" but the firmware rejects 0 — the documented lower bound is unreachable from any editor path; correct doc to **1–88** | `src` over `doc` | `SVLV22`; doc §4.1 P29 (to be corrected) |
| Panel↔stored | identity in all three layers: `SVLG22`/`SVLS22` as-is; record byte verbatim | `src`+`doc` | `MB_LDSTSUBS.A:874`, `969-975` |
| Factory cross-check | FASETUP Setup 1 `SSHFLMT` = $0C → 12 (documented default) | `src`+`doc` | `MB_SETUPS.A:45`; doc §4.1 default 12 |

Conversion both ways is the identity: `panel = stored; stored = panel` (1–88 in a 7-bit field).

| Panel | Stored (dec) | Segment / note |
| --- | --- | --- |
| 1 (firmware minimum; doc's "0" is rejected by the editor) | 1 | min: raw |
| 12 (factory default) | 12 | interior: raw |
| 88 (editor maximum) | 88 | max: raw |

#### 2.4.8 Instrument panel layer — architecture note (VAL routines, `MB_LDSTSUBS.A`)

The instrument VAL layer is the mirror of the setup SVAL layer, with one crucial
difference in level: `VALGET`/`VALSTO` operate on the **active instrument control
block** (the 32-byte expanded copy in VRAM), and both headers state explicitly that
"UNITS … ARE DISPLAY (USER) UNITS, NOT STORED UNITS". So for most instrument
parameters the display value *is* the record field, and this group only needs to
document where the exceptions live. `VALCAT` assigns 14 categories (even numbers
0–26) to the 48 parameters: channel/count, program, transpose, bit flag, MIDI mode,
continuous / discrete destination, button value, pedal value, velocity map,
pressure map, velocity option, wheel mode, fixed velocity.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Category table | 48 entries; bit-flag category 6 covers region P7–P9, poly-press P11, button modes P21/25/29/33 and A-N-O P48; MIDI-mode category 26 covers only P5/P6 (their shared enable bit lives in the getter, not a separate category) | `src` | `VALCAT`, `MB_LDSTSUBS.A:47-98`; doc §4.2 |
| Active-block layout | `AICTLBS`-based block: channel/count bytes, program, transpose (biased +21), wheel modes + destinations, button/pedal dests and values, `AVMAP`/`APMAP`, `ABFLGS1`/`ABFLGS2`; record layout per §1.5 | `src` | `MB_STORAGE.A:372-400, 527-551`; §1.5 |
| Non-identity transforms | exactly five: P1 (+1 display), P3 (±21 at active-block level only — cancels in round trip), P5/P6 (three-state ⇄ two bits), P45 (×2 in VRAM −1 display), P46 (−1). All other parameters are identity at the display level; record packing is rows 3–4 | `src`+`doc` | rows 8–10; doc §4.2 |

#### 2.4.9 Instrument — MIDI channel + mono count P1/P4 (`IMCHAN`)

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | `IMCHAN` (instrument +0): bits 0–3 = channel, bits 4–7 = mono count — both **−1** in the record (row 3) | `src`+`doc` | `MB_STORAGE.A:527`; doc §4.2 P1/P4 "1–16" |
| Display units | `VALG00`: channel = active-block byte + 1 (`INC U0+1`); count = byte as-is (`STZ U0+1`). The active block holds the channel 0-origin but the count 1-origin (`MVTOAI` does `INC A` on unpack, row 3), so both display as panel units; `AND #$7F` strips the mute flag bit in both reads | `src`+`doc` | `MB_LDSTSUBS.A:248-267`; `MVTOAI` `MB_XPCMSUBS.A:304-312`; doc §4.2 P1/P4 "1–16" |
| Validation | both parameters share `VALV00`: 1–16 (zero and >16 fail) | `src`+`doc` | `MB_LDSTSUBS.A:100-105`; doc §4.2 P1/P4 "1–16" |
| Mute flag | the active-block channel byte's bit 7 is an instrument-mute runtime flag; `VALG00` masks it out, `VALS00` re-ORs the old bit when changing P1 — not part of any stored encoding | `src` | `MB_LDSTSUBS.A:163-175` |
| Factory cross-check | FAINSTR instrument 1 `IMCHAN` = $00 → channel 1, count 1 (documented defaults) | `src`+`doc` | `MB_SETUPS.A:202`; doc §4.2 defaults 1/1 |

Conversion both ways is an offset of one at the record level: `panel = stored + 1`;
`stored = panel − 1` (4-bit nibble; the −1 is applied when packing `IMCHAN`, row 3).

| Panel | Stored nibble (dec) | Segment / note |
| --- | --- | --- |
| 1 (default; lowest channel) | 0 | min: stored = panel − 1 |
| 8 (mid keyboard) | 7 | interior: stored = panel − 1 |
| 16 (editor maximum) | 15 | max: stored = panel − 1 |

#### 2.4.10 Instrument — program + transpose P2/P3 (`IPROG`, `ITRANSP`)

Both are **raw** in the record. P3's ±21 in the active block is a key-scan bias
(cancels out: `VALG04` subtracts 21 exactly what `MVTOAI` added), so panel = record
value, signed two's complement. P2's −1 appears only on the MIDI wire at send time
(`XMITAI`), never in storage.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| P2 field | `IPROG` (instrument +1) — verbatim byte in record and active block; validator allows 0, caps at 128 (`CMP #129`) | `src`+`doc` | `MB_STORAGE.A:529`; `VALV02`; doc §4.2 P2 "0, or 1–128" default 0 |
| P3 field | `ITRANSP` (instrument +2) — verbatim signed byte; validator −99…+99 (`CMP #100` / `CMP #-99`) | `src`+`doc` | `MB_STORAGE.A:530`; `VALV04`; doc §4.2 P3 "−99…+99, negatives via complement entry" |
| Display level | identity: `VALG02`/`VALS02` as-is; `VALG04` `SB #21` / `VALS04` `AD #21` (cancels MVTOAI's bias — row 3) | `src`+`doc` | `MB_LDSTSUBS.A:176-190`, `238-245` |
| Factory cross-check | FAINSTR instrument 1: `IPROG` = 0, `ITRANSP` = 0 (documented defaults) | `src`+`doc` | `MB_SETUPS.A:203-204`; doc §4.2 defaults 0/0 |

Conversion both ways is the identity: `panel = stored; stored = panel` (P2 raw 0–128;
P3 signed two's complement −99…+99).

| Panel | Stored (dec) | Segment / note |
| --- | --- | --- |
| P2 = 0 (no program change — factory default); P3 = −99 | $9D signed for P3 (0 raw for P2) | min: raw |
| P2 = 64; P3 = 0 (factory defaults) | $40 for P2; $00 for P3 | interior: raw |
| P2 = 128 (editor max); P3 = +99 | $80 for P2; $63 signed for P3 | max: raw |

#### 2.4.11 Instrument — MIDI mode selectors P5/P6 (three-state ⇄ two record bits)

P5 (mono/poly) and P6 (omni) are the only **three-state** instrument parameters.
The record encodes each with *two* bit-7 flags: a shared **mode-send enable** in
`ILWHLPD` bit 7 and a direction bit — `IRWHLPD` bit 7 for P5, `ILWHLSD` bit 7 for
P6 (both bytes otherwise hold wheel destinations, §2.3). Panel `0` = enable clear
(don't send); `1`/`2` = enable set + direction bit clear/set.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | enable = `ILWHLPD` (instrument +6) bit 7; P5 direction = `IRWHLPD` (+7) bit 7; P6 direction = `ILWHLSD` (+8) bit 7 — all assembled into runtime `ABFLGS1` bits $20/$10/$08 on recall (row 3) | `src`+`doc` | `MB_STORAGE.A:535-537`; FAINSTR bytes $80+122/$80+2/$00+0 = enable+poly/omni-off, `MB_SETUPS.A:208-210` |
| Display decode | `VALG26`: enable clear → 0; else direction set → 2, clear → 1. Panel meaning (doc §4.2): P5 = don't send / mono / poly; P6 = don't send / omni-off (poly) / omni-on | `src`+`doc` | `MB_LDSTSUBS.A:258-268`; doc §4.2 P5/P6 |
| Display store | `VALS26`: 0 → clear enable only (direction bits untouched); 1/2 → set enable + set/clear the direction bit | `src`+`doc` | `MB_LDSTSUBS.A:581-600` |
| Validation | `VALV26`: 0–2 | `src`+`doc` | `MB_LDSTSUBS.A:84-87`; doc §4.2 "0, 1, 2" |
| Factory cross-check | FAINSTR instrument 1: `ILWHLPD` = $80+122 (enable, pitch bend dest) → P5 display 2 (poly ✓ default); `ILWHLSD` = $00+0 → P6 display 1 (omni off ✓ default) | `src`+`doc` | `MB_SETUPS.A:208-210`; doc §4.2 defaults 2/1 |

Conversion both ways is a two-bit encoding: `panel = (enable ? (direction + 1) : 0)`;
`stored: enable = (panel ≠ 0), direction = panel − 1`. Encoding class: bit flags
("other"). Recall-time wire values (omni 124/125, mono/poly 126/127) are runtime,
`XMITAI`, not an encoding.

| Panel | Enable bit (ILWHLPD b7) | Direction bit (IRWHLPD/ILWHLSD b7) | Segment / note |
| --- | --- | --- | --- |
| 0 (don't send) | 0 | unchanged by the store | min: two-bit flag |
| 1 (mono / omni off) | 1 | 0 | interior: two-bit flag |
| 2 (poly / omni on — P5 factory default) | 1 | 1 | max: two-bit flag |

#### 2.4.12 Instrument — region flags + poly pressure P7–P9, P11 (single-bit ⇄ 0/1)

Four plain **bit flags**: each panel 0/1 maps to bit 7 of a destination byte
(`ISLDRB` lower, `ISLDRA` middle, `IRWHLSD` upper, `IFXDVEL` poly pressure),
packed into runtime `ABFLGS1` bits $01/$02/$04/$80 on recall (row 3).

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | P7 = `ISLDRB` (+11) b7; P8 = `ISLDRA` (+10) b7; P9 = `IRWHLSD` (+9) b7; P11 = `IFXDVEL` (+4) b7 | `src`+`doc` | `MB_STORAGE.A:533-540`; §2.3 (the bytes' low 7 bits are the destinations) |
| Display | `VALG06`: mask the parameter's bit out of `ABFLGS1`, return 0/1; store via set/clear mask (`VALS06`) — identity on the 0/1 value | `src`+`doc` | `MB_LDSTSUBS.A:184-205`, `336-360` |
| Validation | `VALV06`: 0/1 only; doc defaults: regions 1/1/1, poly pressure 0 | `src`+`doc` | `MB_LDSTSUBS.A:94-97`; doc §4.2 P7–P9, P11 |
| Factory cross-check | FAINSTR instrument 1: `IFXDVEL` = $00+64 (poly press off ✓), region bytes all $80+n (all on ✓) | `src`+`doc` | `MB_SETUPS.A:206, 211-213`; doc §4.2 defaults |

Conversion both ways is the identity on a 1-bit field: `panel = flag; flag = panel`
(0/1 in bit 7 of the byte).

| Panel | Flag bit (record) | Segment / note |
| --- | --- | --- |
| 0 (off; P11 factory default) | clear | min: raw flag |
| 1 (on; region factory defaults) | set ($80 in the byte) | max: raw flag |

#### 2.4.13 Instrument — velocity option + wheel modes P10, P13, P15 (`IVELWMD`)

All three are small **raw** fields in one record byte (`IVELWMD` = velocity option
bits 4–6 \| right wheel mode bits 2–3 \| left wheel mode bits 0–1, row 3) and
identity at every layer.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | P10 = `IVELWMD` bits 4–6 (3-bit); P13/P15 = bits 0–1 / bits 2–3 (2-bit) | `src`+`doc` | `MB_STORAGE.A:531`; §1.5; doc §4.2 wheel-mode table |
| Validation | `VALV20`: 0–4 (P10); `VALV22`: 0–3 (P13/P15) | `src`+`doc` | `MB_LDSTSUBS.A:67-75`; doc §4.2 "0–4", "0–3" |
| Display | identity: `VALG20`/`VALS20`, `VALG22`/`VALS22` read/write the active-block fields as-is | `src`+`doc` | `MB_LDSTSUBS.A:245-256`, `391-400` |
| Factory cross-check | FAINSTR instrument 1 `IVELWMD` = $1C → vel option 1 (normal curve ✓), left wheel mode 0 (center=64 normal ✓), right wheel mode 3 (dual destination ✓) | `src`+`doc` | `MB_SETUPS.A:205`; doc §4.2 defaults 1/0/3 |

Conversion both ways is the identity: `panel = field; field = panel`.

| Panel | Field (dec) | Segment / note |
| --- | --- | --- |
| P10 = 0 (fixed velocity) / wheel modes 0 | 0 | min: raw |
| P10 = 1 (factory default) / P13 = 0 | 1 / 0 | interior: raw |
| P10 = 4 (editor max) / wheel modes 3 | 4 / 3 | max: raw |

#### 2.4.14 Instrument — button/pedal modes, destinations and values P21–P36, P38–P42

Values are **raw 7-bit** in every layer; the only structural quirk is that bit 7 of
an *off-value* byte doubles as a mode flag, and the on/off value bytes' bit 7 for
pedals also carries map bits (§2.4.15). Validators cross-check values against the
*destination*: continuous dest → 0–127 allowed; sequencer-command dest (≥126) →
only 0 or 127.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Button modes P21/25/29/33 | 0 = momentary / 1 = toggle ↔ bit 7 of the button's off-value byte (`IBOFVAL+0..+3`, row 3 packs from these); display via `ABFLGS2` masks | `src`+`doc` | `MB_STORAGE.A:544`; `VALG06C`/`VALS06D`, `MB_LDSTSUBS.A:198-215`, `352-375`; doc §4.2 P21 "0 = momentary, 1 = toggle" |
| Button destinations P22/26/30/34 | raw 0–128 (`AB1DEST` low 7 bits… full byte; validator `CMP #129`, so sequencer commands 126–128 included) | `src`+`doc` | `MB_STORAGE.A:543`; `VALV10`, `MB_LDSTSUBS.A:98-102`; doc §4.2 P22 "0, 1–128 (incl. sequencer commands)" |
| Button values P23/24…P35/36 | raw 0–127 (7-bit) in `IBONVAL`/`IBOFVAL`; validator: 0–127 for continuous dests, **only 0 or 127** when the destination is a sequencer command (≥126) | `src`+`doc` | `MB_STORAGE.A:544-545`; `VALV12`, `MB_LDSTSUBS.A:106-135`; doc §4.2 P23/P24 "0–127" |
| Pedal destinations P37/P40 | raw 0–128 (`ARPDEST`; discrete validator `CMP #129`); doc offsets rule applies at send time (§5.3), not in storage | `src`+`doc` | `VALG10A`/`VALS10A`; doc §4.2 P37 "65 (=MIDI#64)", P40 "67 (corrected from manual)" |
| Pedal values P38–P42 | raw 0–127 in `IRPVONP`/`IRPVOFP`, `ILPVONV`/`ILPVOFV` (7 bits; bit 7 = map MSB/LSB, §2.4.15); same 0/127-only rule for sequencer dests | `src`+`doc` | `VALG14`/`VALS14`; doc §4.2 P38–P42 "0–127" |
| Wheel/slider/pedal primary dests P14–P20 + secondaries P43/P44 | raw, verbatim (§2.3): editor get/store are identity; validator caps at **125** (`CMP #126`) — Kurzweil-proprietary 122–125 included, but 126–128 rejected by the firmware (doc §4.2 lists "122–128" for P14 — **discrepancy, src over doc**) | `src` over `doc` | `VALV08`; §2.3; doc §4.2 P14/P43/P44 range cell |
| Factory cross-check | FAINSTR instrument 1: button 1 off byte $7F (momentary, value 127), on byte $58 (value 88) — doc defaults; button 4 off byte $80 (toggle ✓ doc P33 default); pedals dests $41/$43 (P37 = 65, P40 = 67 ✓), on/off $7F/$00 (127/0 ✓) | `src`+`doc` | `MB_SETUPS.A:216-224`; doc §4.2 defaults |

Conversion both ways is the identity for every value and destination in this group:
`panel = stored; stored = panel`. The button **modes** are the single-bit flags
(0/1 ⇄ off-value bit 7, like §2.4.12).

| Panel | Stored (dec) | Segment / note |
| --- | --- | --- |
| Button value 0 / pedal off-value 0 (factory defaults for most) | 0 ($00, bit 7 clear = momentary / map-LSB 0) | min: raw |
| Button 1 off-value 127 / on-value 88 (factory) | $7F / $58 | interior: raw |
| Button value 127 (max) — or 0/127-only when dest is a sequencer command | $FF (or the only legal pair 0/$FF) | max: raw |

#### 2.4.15 Instrument — velocity map, pressure map, fixed velocity, A-N-O P45/P46/P47/P48

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| P45 velocity map | record: 2-bit field split across the left pedal's off/on value bytes (`ILPVOFV` b7 = MSB, `ILPVONV` b7 = LSB); VRAM `AVMAP` = (map−1)×2 (`ROL; ROL; ASL`, values 0/2/4/6); display = `AVMAP/2 + 1` — so **display = record field + 1**, map 1–4 ↔ field 0–3 | `src`+`doc` | `MB_XPCMSUBS.A:314-322, 487-495`; `VALG16`/`VALS16`, `MB_LDSTSUBS.A:230-238`, `391-400`; doc §4.2 P45 "1–4" default 1 |
| P46 pressure map | record: same two-bit slot in the right pedal bytes (`IRPVOFP`/`IRPVONP` b7s); VRAM `APMAP` = map−1 (no doubling — the firmware "PROVIDES FOR 4 MAPS, 2 USED IN V3"); display = `APMAP + 1` — **display = record field + 1**, map 1–2 ↔ field 0–1 (field holds up to 3; validator caps display at 2) | `src`+`doc` | `MB_XPCMSUBS.A:325-333, 496-501`; `VALG18`/`VALS18`, `MB_LDSTSUBS.A:239-245`; doc §4.2 P46 "1–2" default 1 |
| P47 fixed velocity | `AFXDVEL` bits 0–6 — **raw, identity at every level**; validator accepts **1–127** (`BEQ fail` on zero, `BMI fail`) while doc §4.2 says "0–127" — **discrepancy, src over doc** (0 is unreachable from the editor) | `src` over `doc` | `VALV24`, `MB_LDSTSUBS.A:76-81`; doc §4.2 P47 "0–127" default 64 |
| P48 All-Notes-Off | bit flag: `IMONOPD` bit 7 (the byte's low 7 bits = mono pressure destination, §2.3); display 0/1 via `ABFLGS1` $40 | `src`+`doc` | `MB_STORAGE.A:534`; `VALG06C`/`VALS06C`, `MB_LDSTSUBS.A:203-215`; doc §4.2 P48 "0–1" default 0 |
| Factory cross-check | FAINSTR instrument 1: left pedal on/off $00/$7F → both map bits clear = field 0 → vel map 1 (linear ✓ doc default); right pedal on/off $00/$7F → pressure map 1 ✓; `AFXDVEL` = $40 (64 ✓); `IMONOPD` = $00+123 → A-N-O off ✓, mono pressure → 123 (channel pressure ✓) | `src`+`doc` | `MB_SETUPS.A:206-207, 224-231`; doc §4.2 defaults |

Maps convert with an offset of one: `panel = field + 1; field = panel − 1` (P45 in a
2-bit slot, P46 in the same-shaped slot with only 0/1 used). Fixed velocity and
A-N-O are raw identity / single-bit as above.

| Panel | Record field (dec) | Segment / note |
| --- | --- | --- |
| P45 = 1 (linear — factory default) / P46 = 1 | 0 ($00: both pedal bits clear) | min: stored = panel − 1 |
| P45 = 3 (Kurzweil-150 curve) / P46 = 2 | 2 / 1 | interior: stored = panel − 1 |
| P45 = 4 (DX7-style — editor max) / P46 = 2 | 3 ($03: both pedal bits set) / 1 | max: stored = panel − 1 |

#### 2.4.16 Addressing — index → record address (no value encoding)

The three addressing routines compute base addresses from 1-origin panel indices;
they touch no parameter values, so there is nothing to round-trip (worked address
examples are §1.6; record strides are §1.2/§1.5).

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| `SETIADR` | instrument 0 → scratch `INSTR0`; main 1–89 → `(n−1)×32 + INSTRS`; group B 129–217 re-mapped `SB #(129−90)` first so the aux group is contiguous after main | `src` | `MB_MISCSUBS.A:110-125`; §1.6 |
| `SETLADR` | list 90–99 → `(m−90)×(NMLBYTS+2) + MLISTS`; bit-7 (auxiliary, 218–227) re-mapped `SB #90` then `SB #118` for contiguity; stride = 30 = 28 message bytes + `MLCOUNT`/`MLCHAN` header | `src`+`doc` | `MB_MISCSUBS.A:127-140`; `MIDIBORD.A:270` (NMLBYTS = 28); `MB_STORAGE.A:513-516`; doc §4.4 (30 params) |
| `CALCSUA` | setup 1–99 → `(n−1)×(SETUPE−SETUPS = 18) + SETUPS` — identical to the §1.6 formula | `src`+`doc` | `MB_MISCSUBS.A:413-421`; §1.6 |
| `INSCLSS` | class test only (zero / instrument / list via C and Z flags) — no data movement, no encoding | `src` | `MB_MISCSUBS.A:146-157` |

Conversion both ways: none — these routines map indices to addresses; every value
equation is identity.

#### 2.4.17 Master parameters MP1/MP2 (`MRSCHAN`/`MSYSXID`)

Both master parameters are **raw** at the storage level: one byte each at fixed
offsets, copied as-is to working storage on power-up and back again on save. The
only non-identity behavior is an editor *write-path normalization* of MP1 (a value
of 99 is the only way to represent "all channels", so entries above 16 collapse
onto it) — the stored byte is always exactly a legal display value.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Field location | MP1 = `MRSCHAN` @ $201E, MP2 = `MSYSXID` @ $201F (fixed offsets; §1.6); working copies `RSCCHAN`/`SYSEXID` | `src`+`doc` | `MB_STORAGE.A:292-293, 479-480`; doc §4.3 |
| Recall | `MOV MRSCHAN,RSCCHAN` / `MOV MSYSXID,SYSEXID` at power-up — identity | `src` | `MB_INIT.A:101-102` |
| Save / write | inverse plain `MOV`; edit writes the validated value as-is (`MASTRV`) — identity on legal values | `src`+`doc` | `MB_EDIT.A:1540-1547, 1638-1642` |
| Write-path normalization (MP1) | `MSTRVAL`: entry < 17 accepted; **17–99 clamped to 99** (`LDA #99`, still "success"); ≥100 rejected. Decrement-stepping from 98 jumps straight to 16 (`MASTRVD`). Legal stored set: 0–16 or 99 | `src`+`doc` | `MB_EDIT.A:1573-1609`; doc §4.3 MP1 "keypad entry of a value > 16 becomes 99" |
| Validation (MP2) | `MSTRVAL`: `ORA #0; BPL` → 0–127 | `src`+`doc` | `MB_EDIT.A:1580-1584`; doc §4.3 MP2 "0–127" |
| Factory / defaults | doc §4.3: MP1 = 0 (disabled), MP2 = 0; factory ROM `MB_SETUPS.A` master bytes | `doc`+`src` | doc §4.3; `MB_SETUPS.A` |

Conversion both ways: recall is identity (`display = stored`); the write path maps
keypad entry *e* → `stored = e` for MP1 with the clamp `if 17 ≤ e ≤ 99: stored = 99`
(normalization, reversible in the sense that every legal value displays as itself),
and `stored = e` for MP2.

| Panel | Stored (hex) | Segment / note |
| --- | --- | --- |
| 0 (disabled — factory default) | $00 | min: raw |
| 16 (highest explicit channel mapping) | $10 | max of the plain range: raw |
| 99 (all channels — clamp target) | $63 | special: only reachable via the write-path clamp (direct keypad entry of 17–98 is rewritten to this) |

#### 2.4.18 Instrument save (`INEOSV0–3`)

The save path is a byte-for-byte copy: the working instrument (`INSTR0`) already
holds every field in its stored form (rows 9–10 wrote through the display-unit
transforms on their way in), so the write to NVRAM applies none.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Save loop | 32-byte verbatim copy `INSTR0 → (U0),Y` (`LDY #INSTRE-INSTRS-1`, `DEY; BPL`) to the destination computed by `SETIADR`; then `NVRCKSG` regenerates the non-vol RAM checksum | `src` | `MB_EDIT.A:382-386`; §2.4.16 |
| Transform content | none — identity on all 32 bytes, every time (save-in-place and save-under-number share the loop) | `src`+`doc` | doc §4.2 (all 48 fields at their record locations, rows 3–10) |

Conversion both ways: identity on all 32 bytes (`stored = working`); the display-
unit conversions of rows 9–10 already happened when values were edited.

#### 2.4.19 Setup item add / delete / save-under-name (`SUEOAD`/`SUEODL*`/`SUEOSU`)

Setup item slots (record +0..+7, §1.4/§1.5) hold **panel numbers verbatim**: main
instruments 1–89 and MIDI lists 90–99, auxiliary with bit 7 set (129–217 and 218–227), and 0 as the null marker.
Every operation below writes numbers as-is; nothing converts.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Item byte encoding | panel number verbatim; bit 7 = auxiliary group (display shows "A" prefix); 0 = empty slot | `src`+`doc` | doc §1.4, §4.6; `MB_EDIT.A:530-720` |
| Add (`SUEOAD`) | scan slots 7→0 for a duplicate (error 42), find first zero slot, write the number verbatim; no null left (full) → error 43 | `src`+`doc` | doc §4.6 errors; `MB_EDIT.A:597-634` |
| Delete (`SUEODL`) | scan slots 0→7 for the number, then `STA #0` that slot; guard: must leave ≥ 1 instrument else error 45, not-found → error 44 | `src`+`doc` | doc §4.6 errors; `MB_EDIT.A:551-592` |
| Save-under-name (`SUEOSU`) | raw 17-byte copy of the setup record to the destination address (`LDY #16; BPL` loop) + checksum — note 17 bytes vs the 18-byte stride of §1.2/§1.6 (the last byte is out of the edit's reach, step-02 §1.7) | `src`+`doc` | doc §1.7; `MB_EDIT.A:691-696` |

Conversion both ways: identity on every item byte. The only value change in these
flows is delete → 0, which is the documented null marker (§1.4), not a transform.

#### 2.4.20 List edit / save (`MLEDIT`/`MLEEDT*` + `VALLVAL`)

List records move raw in both directions through the working buffer `MLIST0` (all
30 bytes). Field values are stored verbatim; the single non-identity behavior is
the write-path clamp on P2, which exists because 99 doubles as the arpeggiator
note-list marker (doc §4.5).

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Edit buffer load/store | entry: 30-byte copy NVRAM → `MLIST0` (`SETLADR`, `LDY #NMLBYTS+2-1`); save: inverse copy + checksum (`MLEEDT6`) — identity both ways | `src`+`doc` | §2.4.16 (stride 30); doc §4.4 |
| Value write | `MLEVLC`: the validated value is stored verbatim into `MLIST0` (`STA MLIST0,X`, X = param−1); P1/P2 entered decimal, **P3–P30 in hex** (display-only formatting) | `src`+`doc` | doc §4.4 "00H–FFH"; `MB_EDIT.A:1180-1256` |
| Validation P1 | byte count 0–28 (`CMP #29`) — raw, matches doc | `src`+`doc` | doc §4.4 P1 "0–28"; `MB_EDIT.A:1239-1256` (`VALLVAL`) |
| Validation P2 | channel modifier: < 17 accepted as-is; **17–98 clamped to 99** (`LDA #99`); ≥ 100 rejected; decrement-stepping from 99 jumps straight to 16 (`MASTRVD`-pattern in `MLEVLD`) | `src`+`doc` | doc §4.4 P2 ("entries 17–99 clamp to 99 — confirmed in firmware") |
| The 99 marker | a P2 stored value of 99 flags the record as an arpeggiator note list — `MLCHAN` comment: "0-16; 99=ARPEGGIATOR NOTE LIST" | `src`+`doc` | `MB_STORAGE.A:515`; doc §4.5 |
| Validation P3–P30 | all 256 values valid — raw message bytes, no transform, no range | `src`+`doc` | doc §4.4 P3–P30; `VALLVAL` (`BGE VALLVL1`) |

Conversion both ways: recall and save are identity on all 30 bytes. The write path
maps a P2 entry *e* → `stored = e` except the clamp `if 17 ≤ e ≤ 98: stored = 99`
(the clamped value displays as 99, so the round trip is stable — same shape as
master MP1 in §2.4.17).

| Panel (P2 channel modifier) | Stored (hex) | Segment / note |
| --- | --- | --- |
| 0 (no effect — factory default) | $00 | min: raw |
| 16 (highest explicit channel offset) | $10 | max of the plain range: raw |
| 99 (arpeggiator note-list marker) | $63 | special: only reachable via the write-path clamp |

#### 2.4.21 Bulk dump / load (`MIDUMP` / `MILOAD`)

The bulk-dump message carries the **entire 8 KiB non-vol RAM region byte-for-byte**:
nothing is re-encoded, nothing is skipped. Both directions are identity in memory
space; the only non-identity behavior is the legacy v2.x→v3.x in-place migration,
which belongs to step 08 (dump versions).

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Dump (`MIDUMP`) | streams `NVRAM..ENVRAM` verbatim, one byte at a time as two wire nibble groups (`SENDNBB`); header `HDRDUMP`; EOX at the end. Firmware comment: ~12 s, about 43% of maximum MIDI speed | `src`+`doc` | doc §1.1 (8 KiB region); step 08 for the wire framing |
| Load recognition (`MILOAD`) | waits with `MLSTATE=1`; the reload SysEx is recognized by `MIMERGE` comparing its data bytes against the unique dump header, then assembled into NVRAM; a complete 3.x file ends with U0 = `NVRAM+8192` | `src`+`doc` | step 08 for the message layout; doc §1.1 |
| Load verification | full file: `NVRCKSC` verifies the stored checksum; failure → "CH SM BAD" + factory restore. Short file (2.x, ends at NVRAM+4096) → `NVRCVRT` migration, then done | `src`+`doc` | checksum layout is step 07's domain |
| Wire serialization | `SENDNBB` splits each memory byte into two MIDI data bytes (4-bit groups) — a transport convention; the value set is unchanged, so every §2.1–§2.4 encoding passes through untouched | `src` | step 08 |

Conversion both ways: identity for every byte of the region (v3.x ↔ v3.x). The
legacy v2→v3 path re-lays out records in place (step 08 documents it); it is the
only non-identity path and exists solely for backward compatibility.

#### 2.4.22 Factory restore (`RESTOR`/`RESTOR1–C`)

Factory restore is a set of straight byte-copy loops from the ROM factory patterns
to NVRAM, in this order; no value transform exists anywhere in the flow.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Pre-flight | user confirm ("rE St or E?"), write-protect check, NVRAM read/write test (error 7 on failure) | `src`+`doc` | doc §6 persistence / factory-restore flow |
| Copy sequence | banks `SBANK→BANKS` (3×10 B); master params `SMASTER→MASTERS` (2 B); setups from `FASETUP`, past the specific ones from `FLSETUP` (18 B each); instruments from `FAINSTR`, then `FLINSTR` (32 B each, both groups); lists from `FALISTS`, then `FLLIST` (30 B each); "KMSI" marker 4 B; finally `NVRCKSG` | `src`+`doc` | doc §1.2/§1.3 (sizes/groups); step 02; `MB_SETUPS.A` factory data |
| FILL patterns | after the specifically-defined records, `FLSETUP`/`FLINSTR`/`FLLIST` supply default records for the rest — same fill patterns as power-up init, so restore ≡ fresh factory state | `src`+`doc` | step 11 (factory fixtures); `MB_SETUPS.A` |

Conversion both ways: identity on every byte (ROM pattern → NVRAM); afterwards the
checksum is regenerated so the restored image verifies. There is no inverse path —
restore only reads ROM.

#### 2.4.23 Immediate-access save (`AIMSAV`/`AIMSAV5–9`)

Saving from arpeggiator immediate-access mode introduces no new encoding: it re-uses
the setup record packer `MVTOSU` (whose transforms are exactly rows 3–4 above — the
split/slider ±21 conventions) and, for a selected list, the note-list capture in §2.4.24.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Save path | SAVE → write-protect check (`RAMPROT`) → `MVTOSU` packs the current arpeggiator/split/slider values into the setup record (rows 3–4 encoding) → `NVRCKSG` | `src`+`doc` | doc §4.1 (setup params); `MB_IMMEDACC.A:309-326` |
| Note-list save path | INS/CH → `INSIN` list number (error 46 if not a MIDI list) → `SETLADR` + `ARCAPTR` (§2.4.24) | `src`+`doc` | doc §4.5; `MB_IMMEDACC.A:327-360` |

Conversion both ways: none added here — the setup half is byte-identical to rows 3–4,
and the list half is documented in §2.4.24.

#### 2.4.24 Arpeggiator note-list capture (`ARCAPTR`)

Capture writes a specialized list record (doc §4.5) **directly into NVRAM**
(U0 = `SETLADR`), bypassing the `MLIST0` editor buffer. It is non-identity in two
places: keys are re-based from the arpeggiator's internal key scale (bias −21) and
velocities are quantized from 8 bits to nibbles.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| P1 note count | `ARNLCNT` as-is (0–16) — number of latched notes captured | `src`+`doc` | doc §4.5 P1; `MB_ARPPEG.A:1679-1680` |
| P2 format flag | `$63` (99) hardcoded — the arp note-list marker; any other value makes it a plain list | `src`+`doc` | doc §4.5 P2 "must remain 99"; `MB_ARPPEG.A:1682-1683` |
| P3–P18 keys | each active latched note: internal key ID **+ 21** = captured MIDI note, stored verbatim; unused slots keep `$00` (bytes pre-zeroed) | `src`+`doc` | doc §4.5 P3–18; `MB_ARPPEG.A:1693-1703` |
| P19 most-recent velocity | `ARMRVEL` as-is (8-bit) — relevant only when setup P28 = 2 | `src`+`doc` | doc §4.5 P19; `MB_ARPPEG.A:1689-1691` |
| P20–P27 velocity pairs | per active note, 8-bit `ARNLVEL` → 4 bits: even-indexed notes (0-origin) in the high nibble, odd-indexed in the low — doc §4.5's "left = odd (1,3,5…), right = even" is the same pairing 1-origin-numbered | `src`+`doc` | doc §4.5 P20–27; `MB_ARPPEG.A:1705-1723` |
| Checksum | `NVRCKSG` regenerated at the end of capture | `src` | step 07 (checksum) |

Conversion both ways: key byte ↔ captured MIDI note is identity at panel level; the
transform lives between the arpeggiator's internal key scale and MIDI (±21 bias —
`ARRESTR` subtracts 21 and range-checks < 88 on restore). Velocity is lossy: each
8-bit velocity keeps only its high nibble (2 notes pack into one byte); restoration of
the full 8-bit value is the arpeggiator runtime's concern, not a stored one.

| Panel (captured) | Stored (hex) | Segment / note |
| --- | --- | --- |
| Note 21 (lowest arp key, internal key 0) | $15 | raw MIDI number — the +21 bias round-trips invisibly |
| Note 69 (E3 — typical latched pitch) | $45 | raw MIDI number |
| Velocity pair = max/max (both notes $F nibbles) | $FF | special: 4-bit-quantized; low velocity bits are not stored |

#### 2.4.25 Cassette dump / load (`CASSDMP`/`CASSRES*`) — legacy, out of scope

The hardware cassette port is the one I/O path the web app never emulates, but its
data handling matters for completeness: in memory space it is byte-for-byte identical
content; the differences from §2.4.21 are all transport-level.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Dump (`CASSDMP`) | streams all of NVRAM in data records (each `CRECSIZ` bytes), every byte EOR'd with an ex-OR mask (`CASSEXM`) after per-record checksum; sync tone + file header (software version, type $01) first | `src`+`doc` | doc §6 persistence (cassette); step 08 for the transport |
| Load (`CASSRES*`) | level-detect → sync; each record: un-XOR into a buffer, verify its checksum, only then write verbatim to `NVRAM + (record−1)×length`; all 63 records (9×7 bitmap) must check, then whole-region `NVRCKSC` (+ v2→v3 `NVRCVRT` if the tape is old) | `src`+`doc` | doc §6; step 08 |

Conversion both ways: identity in memory space — the ex-OR mask and per-record
checksums are transport protection, not value encoding; every §2.1–§2.4 encoding
passes through unchanged. WebMIDIBoard does not implement the cassette path (doc §6).

#### 2.4.26 Consolidated encoding table — Setup P1–P30

One row per parameter position, using doc §4.1's 30-position numbering (P# is the
panel/parameter number; record fields per §1.5). Encoding classes: `raw` = panel
value equals the stored field; `offset` = a constant shift at some boundary;
`scaled` = non-linear (piecewise) mapping; `other` = a bit/packing encoding that is
neither. Every class was confirmed against the Sweep log (§2.4.1) — not assumed;
details, tags and firmware refs (commit `2989d47`) live in the cited section.

Counting note: doc §4.1's title says "25 of 30 exist", but its table enumerates
**18** stored parameters (P1/P2, P10–P14, P20–P30) — exactly the number of fields
the record's ten parameter bytes hold (§1.5). The enumeration is authoritative; the
remaining twelve positions have no record field (`src`+`doc`).

| Parameter | Encoding (raw / offset / scaled / other) | Defined in |
| --- | --- | --- |
| P1 left split point | **offset** ±21 (stored = panel − 21, scan-sequence key number; applied at the panel boundary only — verbatim between record ⇄ VRAM) | §2.4.2 |
| P2 right split point | **offset** ±21 (same rule as P1) | §2.4.2 |
| P3–P9 (7 positions) | *not stored* — no record field at these positions | — |
| P10 attack velocity slider setting | **raw** (4-bit nibble, 0–10; validator caps the nibble at 10) | §2.4.3 |
| P11 release velocity slider setting | **raw** (nibble, 0–10) | §2.4.3 |
| P12 touch slider setting | **raw** (nibble, 0–10) | §2.4.3 |
| P13 pressure-sensitivity slider setting | **raw** (nibble, 0–10) | §2.4.3 |
| P14 retrigger threshold slider setting | **raw** (nibble, 0–10) | §2.4.3 |
| P15–P19 (5 positions) | *not stored* — as above | — |
| P20 arpeggiator region selection | **raw** (3-bit, 0–7) | §2.2.1 |
| P21 latch control source | **offset** −1 (stored 0–3 = panel 1–4) | §2.2.2 |
| P22 latch mode | **raw** (3-bit; the editor writes 0–4 only) | §2.2.3 |
| P23 play order | **raw** (3-bit, 0–7) | §2.4.4 |
| P24 glissando on/off | **other** (1-bit flag in `SNSAGAS` bit 7; panel = the flag, 0/1) | §2.4.4 |
| P25 note shift (per cycle) | **other** — packed signed: sign in `SNSSRTG` bit 7, magnitude nibble in `SNSAGAS` bits 0–3; the *value* is raw two's complement (−12…+12) | §2.4.5 |
| P26 tempo source / rate | **scaled** (piecewise byte scale: sources 1–14, fixed tempos on a stepped code 20–255; the only non-linear Setup parameter) | §2.1 |
| P27 note duration | **raw** (5-bit, 0–19) | §2.4.6 |
| P28 velocity source | **raw** (3-bit, 0–7) | §2.4.6 |
| P29 note-shift limit | **raw** (7-bit, 1–88 — the firmware rejects 0; doc §4.1 says "0–88", src over `doc`) | §2.4.7 |
| P30 limit option at shift limit | **offset** −1 (stored 0–6 = panel 1–7; the field is kept doubled in VRAM as an even vector index) | §2.2.4 |

The ±21 offset on P1/P2 never cancels in a round trip — the record genuinely stores
scan-sequence key numbers. This is the only non-cancelling ±21 in Setup; contrast
the Instrument's active-block key bias, which *does* cancel (§2.4.8/§2.4.10).

#### 2.4.27 Consolidated encoding table — Instrument P1–P48

All 48 parameter positions of doc §4.2, each exactly once; classes confirmed against
the Sweep log (§2.4.1) and the §2.3/§2.4.x subsections (firmware commit `2989d47`),
not assumed. The fifteen destination parameters (P12, P14–P20, P22/P26/P30/P34,
P37/P40) are all `raw` in the stored-vs-panel sense: storage is verbatim and the
±1 MIDI-destination offset is applied at *send* time, never in storage (§2.3).

| Parameter | Encoding (raw / offset / scaled / other) | Defined in |
| --- | --- | --- |
| P1 MIDI channel | **offset** −1 (stored nibble = panel − 1, `IMCHAN` bits 0–3) | §2.4.9 |
| P2 program number | **raw** (0, 1–128 verbatim; the MIDI wire −1 happens only at send time) | §2.4.10 |
| P3 transposition | **raw** (signed two's complement −99…+99; the active-block ±21 key bias cancels in round trip) | §2.4.10 |
| P4 mono-mode channel count | **offset** −1 (stored nibble = panel − 1, `IMCHAN` bits 4–7) | §2.4.9 |
| P5 mono/poly mode | **other** (three-state ⇄ two bit-7 flags: shared send-enable + direction) | §2.4.11 |
| P6 omni mode | **other** (three-state ⇄ two bit-7 flags) | §2.4.11 |
| P7 lower region active | **other** (bit-7 flag of `ISLDRB`; 0/1) | §2.4.12 |
| P8 middle region active | **other** (bit-7 flag of `ISLDRA`; 0/1) | §2.4.12 |
| P9 upper region active | **other** (bit-7 flag of `IRWHLSD`; 0/1) | §2.4.12 |
| P10 velocity option | **raw** (3-bit, 0–4 in `IVELWMD`) | §2.4.13 |
| P11 poly pressure on/off | **other** (bit-7 flag of `IFXDVEL`; 0/1) | §2.4.12 |
| P12 mono pressure destination | **raw** (verbatim; send-time offset rule, §2.3) | §2.4.14, §2.3 |
| P13 left wheel mode | **raw** (2-bit, 0–3 in `IVELWMD`) | §2.4.13 |
| P14 left wheel primary destination | **raw** (verbatim; editor caps at 125 — doc §4.2 says "122–128", src over `doc`) | §2.4.14, §2.3 |
| P15 right wheel mode | **raw** (2-bit, 0–3 in `IVELWMD`) | §2.4.13 |
| P16 right wheel primary destination | **raw** (verbatim; send-time offset rule, §2.3) | §2.4.14, §2.3 |
| P17 slider A destination | **raw** (verbatim; send-time offset rule, §2.3) | §2.4.14, §2.3 |
| P18 slider B destination | **raw** (verbatim; send-time offset rule, §2.3) | §2.4.14, §2.3 |
| P19 control pedal 1 destination | **raw** (verbatim; send-time offset rule, §2.3) | §2.4.14, §2.3 |
| P20 control pedal 2 destination | **raw** (verbatim; send-time offset rule, §2.3) | §2.4.14, §2.3 |
| P21 button 1 mode | **other** (bit-7 flag of the off-value byte; 0 = momentary, 1 = toggle) | §2.4.14 |
| P22 button 1 destination | **raw** (full byte, 0–128 incl. sequencer commands) | §2.4.14, §2.3 |
| P23 button 1 on-value | **raw** (7-bit, 0–127; 0/127-only when the destination is a sequencer command) | §2.4.14 |
| P24 button 1 off-value | **raw** (7-bit, 0–127; the byte's bit 7 is P21) | §2.4.14 |
| P25 button 2 mode | **other** (bit-7 flag of the off-value byte) | §2.4.14 |
| P26 button 2 destination | **raw** (full byte, 0–128) | §2.4.14, §2.3 |
| P27 button 2 on-value | **raw** (7-bit, 0–127) | §2.4.14 |
| P28 button 2 off-value | **raw** (7-bit, 0–127; bit 7 is P25) | §2.4.14 |
| P29 button 3 mode | **other** (bit-7 flag of the off-value byte) | §2.4.14 |
| P30 button 3 destination | **raw** (full byte, 0–128) | §2.4.14, §2.3 |
| P31 button 3 on-value | **raw** (7-bit, 0–127) | §2.4.14 |
| P32 button 3 off-value | **raw** (7-bit, 0–127; bit 7 is P29) | §2.4.14 |
| P33 button 4 mode | **other** (bit-7 flag of the off-value byte; factory default toggle) | §2.4.14 |
| P34 button 4 destination | **raw** (full byte, 0–128) | §2.4.14, §2.3 |
| P35 button 4 on-value | **raw** (7-bit, 0–127) | §2.4.14 |
| P36 button 4 off-value | **raw** (7-bit, 0–127; bit 7 is P33) | §2.4.14 |
| P37 right pedal destination | **raw** (full byte, 0–128; send-time offset rule, §2.3) | §2.4.14, §2.3 |
| P38 right pedal on-value | **raw** (7-bit, 0–127; the byte's bit 7 is a pressure-map bit) | §2.4.14, §2.4.15 |
| P39 right pedal off-value | **raw** (7-bit, 0–127; bit 7 is a pressure-map bit) | §2.4.14, §2.4.15 |
| P40 left pedal destination | **raw** (full byte, 0–128; send-time offset rule, §2.3) | §2.4.14, §2.3 |
| P41 left pedal on-value | **raw** (7-bit, 0–127; bit 7 is a velocity-map bit) | §2.4.14, §2.4.15 |
| P42 left pedal off-value | **raw** (7-bit, 0–127; bit 7 is a velocity-map bit) | §2.4.14, §2.4.15 |
| P43 left wheel secondary destination | **raw** (verbatim; editor caps at 125 — doc §4.2 says "122–128", src over `doc`) | §2.4.14, §2.3 |
| P44 right wheel secondary destination | **raw** (verbatim; editor caps at 125 — same discrepancy) | §2.4.14, §2.3 |
| P45 velocity map | **offset** −1 (stored field = panel − 1; the two bits are split across the left pedal's off/on value bytes) | §2.4.15 |
| P46 pressure map | **offset** −1 (stored field = panel − 1; two bits split across the right pedal's off/on value bytes) | §2.4.15 |
| P47 fixed velocity | **raw** (7-bit; the editor accepts 1–127 while doc §4.2 says "0–127", src over `doc`) | §2.4.15 |
| P48 All Notes Off on all-keys-up | **other** (bit-7 flag of `IMONOPD`; 0/1) | §2.4.15 |

Level note: the five active-block-level conversions of §2.4.8 (P1 +1, P3 ±21,
P5/P6 flag decode, P45 ×2−1, P46 −1) all operate *between* the record and the VRAM
working block, and every one of them is already reflected in this table's record-level
classes. Do not apply a §2.4.8 transform on top of this table — the record bytes are
the only layer an app writes.

All 48 ids appear exactly once: raw ×33, offset ×4 (P1/P4/P45/P46), other ×11
(P5/P6, P7–P9, P11, the four button modes, A-N-O).

#### 2.4.28 Consolidated encoding table — Master and list fields

Master parameters (doc §4.3), plain MIDI-list fields (doc §4.4) and the arpeggiator
note-list variant's 27 fields (doc §4.5, `MLCHAN` = 99); classes confirmed against
the Sweep log and §2.4.17/§2.4.20/§2.4.24 (firmware commit `2989d47`).

| Parameter | Encoding (raw / offset / scaled / other) | Defined in |
| --- | --- | --- |
| MP1 receive Program Change mapping | **raw** (stored byte = display value; the write path clamps entries 17–99 onto 99 — "all channels") | §2.4.17 |
| MP2 SysEx unit ID | **raw** (0–127) | §2.4.17 |
| List P1 byte count | **raw** (0–28) | §2.4.20 |
| List P2 channel modifier | **raw** (0–16, or 99 = arp note-list marker; the write path clamps entries 17–98 onto 99) | §2.4.20 |
| List P3–P30 message bytes | **raw** (all 256 values valid; hex display only) | §2.4.20 |
| Arp P1 note count | **raw** (0–16, captured live) | §2.4.24 |
| Arp P2 format flag | **other** (hardcoded $63 = 99 on capture; not an editable value) | §2.4.24 |
| Arp P3–P18 note numbers | **raw** (MIDI key numbers; the internal −21 scan-sequence bias is applied only in engine arithmetic, so stored = captured MIDI note) | §2.4.24 |
| Arp P19 most-recent velocity | **raw** (0–127) | §2.4.24 |
| Arp P20–P27 velocity pairs | **other** (two 4-bit velocities packed per byte: even-numbered note → high nibble, odd → low) | §2.4.24 |

The 99-clamp normalization (entries in the upper range collapse onto 99, and
decrement-stepping from the top jumps to one below the plain range) has two
instances with identical shape: master MP1 (plain 0–16, 99 = all channels) and list
P2 (plain 0–16, 99 = note-list marker) — §2.4.17 and §2.4.20 document each; a single
shared implementation covers both.

Arp-list level note: the P3–P18 keys are stored as MIDI numbers in the record, but
the engine re-biases them internally (−21) on restore with a range check — the same
three-level ±21 pattern as Setup P1/P2 (never cancels in storage) and the Instrument
active block (cancels). Only the arp velocity nibble pairs P20–P27 are a packing
encoding; everything else above is raw identity.

#### 2.4.29 Round-trip index

Every non-identity encoding in this document has a round-trip table (three rows: min /
interior or default / max, each passing through *both* directions of the conversion)
in its defining section. This is the complete index; firmware commit `2989d47`.

| Section | Parameter ids (doc numbering) | What the round-trip table pins down |
| --- | --- | --- |
| §2.1 | P26 tempo source / rate (Setup) | **scaled** — the only non-linear Setup parameter; stepped bpm code, piecewise both ways |
| §2.2.1 | P20 arpeggiator region (Setup) | raw identity; 3-bit field, region-mask semantics at bit 2 |
| §2.2.2 | P21 latch control source (Setup) | **offset** −1: stored 0–3 ⇄ panel 1–4 |
| §2.2.3 | P22 latch mode (Setup) | raw; 3-bit field but editor-restricted to 0–4 |
| §2.2.4 | P30 limit option at shift limit (Setup) | **offset** −1, plus the VRAM ×2 doubling used as an even vector index |
| §2.3.5 | P12, P14–P20, P22/P26/P30/P34, P37/P40 (Instrument) | rule A: continuous family — logical ±1 at *send* time only, editor caps at 125; rule B: switch/sequencer family verbatim. Storage is always the panel value |
| §2.4.2 | P1/P2 split points (Setup) | **offset** ±21 — never cancels; the record stores scan-sequence key numbers |
| §2.4.3 | P10–P14 slider settings (Setup) | raw identity; nibble packing only |
| §2.4.4 | P23 play order, P24 glissando (Setup) | P23 raw; P24 bit-7 flag (`SNSAGAS`) |
| §2.4.5 | P25 note shift (Setup) | packed signed: sign byte + magnitude nibble; the value itself is raw two's complement |
| §2.4.6 | P27 note duration, P28 velocity source (Setup) | raw values bit-packed into `SDURVEL` |
| §2.4.7 | P29 shift limit (Setup) | raw, min 1 — the editor rejects 0 |
| §2.4.9 | P1 channel, P4 mono count (Instrument) | **offset** −1 nibbles in `IMCHAN` |
| §2.4.10 | P2 program, P3 transpose (Instrument) | raw; transpose signed two's complement — the active-block ±21 key bias cancels in round trip |
| §2.4.11 | P5 mono/poly, P6 omni (Instrument) | three-state ⇄ two bit-7 flags (send-enable + direction) |
| §2.4.12 | P7–P9 regions, P11 poly pressure (Instrument) | single bit-7 flag ⇄ 0/1 |
| §2.4.13 | P10 velocity opt, P13/P15 wheel modes (Instrument) | raw nibbles in `IVELWMD` |
| §2.4.14 | P21–P36 buttons, P38–P42 pedal values (Instrument) | mode = bit 7 of off-value byte; on/off values raw 7-bit; destinations verbatim |
| §2.4.15 | P45 vel map, P46 pressure map (Instrument) | **offset** −1; the two-bit field is split across the pedal value bytes |
| §2.4.17 | MP1 receive PC mapping, MP2 SysEx ID (Master) | raw; MP1 write-path 99-clamp (entries 17–99 → 99) |
| §2.4.20 | list P1 byte count, P3–P30 bytes; P2 channel modifier | raw (all 256 values valid for the bytes); P2 write-path 99-clamp — arp note-list marker |
| §2.4.24 | arp list P3–P18 keys, P20–P27 velocity pairs | stored = captured MIDI key (engine re-biases −21 internally on restore); velocity nibble pairs packed even→high / odd→low |

All other parameter ids — every `raw` class row of §2.4.26–§2.4.28 — round-trip by
identity (panel = stored, both directions); they need no table.

**Acceptance.** The Sweep log (§2.4.1) is complete: 22/22 rows `done`. Every parameter
id appears exactly once in the consolidated tables (§2.4.26: Setup P1–P30; §2.4.27:
Instrument P1–P48; §2.4.28: Master + list fields), and every non-identity class above
has a round-trip table. Encoding sweep complete.

#### 2.4.30 Replacement hardware evidence

The [replacement report](hardware-verification/report.json) passed 422 checks
with one fixed-marker skip. The catalog covers 65 Setup parameter samples,
16 item-reference samples, 134 Instrument samples, 90 MIDI-list samples and
102 arp-list samples. MP1 and MP2 each passed four samples. Scratch and full-image
restoration passed. These observations establish persistence of the tested bytes
in the selected main-bank slots and master storage. Panel interpretation,
auxiliary banks, runtime behavior, physical protect behavior and production
codecs remain unverified. The earlier failed sample lacks a wire trace, so its
precise cause remains unconfirmed. The [review](hardware-verification/README.md#replacement-report-review-2026-12-23)
records the limitations.

## 3. Dump checksum (`NVRCSUM`) — step 07

One 16-bit checksum, stored *inside* the region it protects, guards all
battery-backed setup memory. It covers every used byte (§1.2: 8114 bytes,
`$2000`..`$3FB1`) and sits at region offset 8114 (`NVRCSUM`,
`$3FB2`–`$3FB3`). The firmware chose a rotate-then-add checksum over a CRC on
purpose:

> "FOR SPEED A CHECKSUM RATHER THAN A CRC IS USED. FOR RELIABLE DETECTION OF
> TRANSPOSITION ERRORS AND TO MAKE $00 SIGNIFICANT, THE CHECKSUM REGISTER IS
> ROTATED ONE BIT BEFORE EACH BYTE IS ADDED TO IT. THE CHECKSUM REGISTER IS
> 16 BITS WIDE." — `MB_MATHSUBS.A:753-758`

The same three routines double as the program-EPROM verifier (power-up error 1,
`EPCKSMV`, `MB_DIAGS.A:197-218`) and the legacy cassette path
(`MB_CASSETTE.A:408`); only `NVRCKG0`'s loop range defines what "the checksum"
covers in NVRAM. All firmware refs are against commit `2989d47`.

| Part | What it does | Firmware ref |
| --- | --- | --- |
| `CHKSUM` | 16-bit accumulator, scratch RAM (low byte at label `CHKSUM`) | `MB_STORAGE.A:79` |
| `INICKSM` | zero the register (initial value `$0000`) | `MB_MATHSUBS.A:761-768` |
| `ADDCKSM` | rotate register left one bit, then add the input byte (mod `$010000`) | `MB_MATHSUBS.A:771-800` |
| `NVRCKG0` | range loop: every byte from `NVRAM` up to (not including) `NVRCSUM`, in address order | `MB_MISCSUBS.A:518-532` |
| `NVRCKSG` | generate via `NVRCKG0`, then store at `NVRCSUM` (low byte first, via `MOVW`) | `MB_MISCSUBS.A:506-517` |
| `NVRCKSC` | generate via `NVRCKG0`, then 16-bit compare against stored `NVRCSUM`; carry set = match | `MB_MISCSUBS.A:535-549` |
| `NVRCSUM` | the two stored bytes, region offset 8114 (`$3FB2`–`$3FB3`), immediately after `KMSIID` | `MB_STORAGE.A:562-564` |

### 3.1 Algorithm, coverage, and position in the dump

All rows `src` except where noted.

| Fact | Value | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- |
| Width | 16 bits (two storage bytes) | `src` | "THE CHECKSUM REGISTER IS 16 BITS WIDE", `MB_MATHSUBS.A:758`; register declaration, 2 bytes, `MB_STORAGE.A:79` |
| Initial value | `$0000` (both bytes zeroed) | `src` | `INICKSM`, `MB_MATHSUBS.A:761-768` (`STZ CHKSUM` / `STZ CHKSUM+1`) |
| Per-byte step | rotate the 16-bit register left one bit, then add the input byte; carry out of bit 15 is discarded (sum mod `$010000`) | `src` | `ADDCKSM`, `MB_MATHSUBS.A:782-793`: `ASL A` / `ROL A` / `ROL CHKSUM+1` = 16-bit rotate-left; `AD DIVTEMP` + `BCC / INC CHKSUM+1` = byte add with carry |
| Bytes covered | all 8114 bytes from `NVRAM` (`$2000`) up to (not including) `NVRCSUM`, in ascending address order — every used byte of §1.2 (bin banks, master params, 99 setups, both MIDI-list groups, both instrument groups, `KMSIID`). The 76-byte unused tail after the checksum is **not** covered | `src`+`doc` | loop and bounds, `MB_MISCSUBS.A:518-532` (`LDA (U0),Y; JSR ADDCKSM`, done when the pointer reaches `NVRCSUM`); sizes §1.2; tail row §1.1 |
| Nibble packing | computed over the *unpacked* memory bytes, before nibble packing. On the wire each byte becomes two MIDI data bytes, high nibble first (`SENDNBB`); the checksum's own 2 bytes ride along as ordinary data bytes — there is no separate framing for them | `src`+`doc` | `MB_SENDSUBS.A:410-415`; doc §6.4 ("A checksum is embedded in the data") |
| Position in the dump | region bytes 8114 (low) / 8115 (high) at `$3FB2`/`$3FB3` → wire data bytes 16229–16232 (1-based within the 16384 data bytes, high nibble of each byte first) → absolute message bytes 16234–16237 of the 16390-byte stream. The uncovered tail follows (absolute bytes 16238–16389). Dump header: `F0 07 <MP2> 4D 07` (firmware placeholder `$FE` substituted with the current MP2 by `SENDHDR`) | `src`+`doc` | dump loop/bounds, `MB_IOSUBS.A:94-132`; header `HDRDUMP .BYTE $F0,$07,$FE,$4D,$07,$FF`, `MB_SENDSUBS.A:440`; byte numbering per doc §6.4 |

Pseudo-code — a transcription of `NVRCKSG` = `INICKSM` + `NVRCKG0` + store:

```text
cs ← 0x0000                          ; INICKSM          (MB_MATHSUBS.A:761-768)
for b in region[0 .. 8113]:          ; NVRCKG0 loop     (MB_MISCSUBS.A:518-532),
    cs ← rotl16(cs)                  ;   addresses $2000 .. just before NVRCSUM
    cs ← (cs + b) mod 2^16           ;   ADDCKSM per byte (MB_MATHSUBS.A:782-793)
region[8114] ← cs & 0xFF             ; NVRCKSG: MOVW CHKSUM, NVRCSUM
region[8115] ← cs >> 8               ;   low byte first (MB_MISCSUBS.A:514-516)
```

where `rotl16(x) = ((x << 1) | (x >> 15)) & 0xFFFF` — the old bit 15 wraps to
bit 0 and the low byte's old MSB enters bit 8, so every register position
(including bytes that read `$00`) affects the result. The `ADDCKSM` comment
(`MB_MATHSUBS.A:771-780`) is explicit about detection strength: it will
generally signal an error if two bytes are swapped, or a 1 is picked up in one
byte and dropped in the same bit position of another.

The checksum is a property of the *whole* region: there are no per-record or
per-page checksums. An app verifying a received 8192-byte dump runs the same
loop over bytes 0–8113 and compares the 16-bit result against bytes
8114–8115 (low byte first).

### 3.2 Verification and failure behavior

Verification is `NVRCKSC` (`MB_MISCSUBS.A:535-549`): regenerate via `NVRCKG0`, then
a 16-bit compare of the generated checksum against the stored `NVRCSUM`
(`CMPW`); it returns **carry set = match, carry clear = mismatch**. The v3.01
firmware invokes it in two live places (plus the legacy cassette path):

| Trigger | Preconditions / trigger point | On match | On mismatch — the "06-err" equivalent | Tag | Refs |
| --- | --- | --- | --- | --- | --- |
| Power-up self-test | runs only if the `"KMSI"` factory marker (`KMSIID`, §1.2) matches first — a wholly trashed region fails that earlier ID check with error 5 | self-test continues | display **error `06`** (`DISERR`), user acknowledges, then prompt `"rE ST or E?"` (`RESTOR`) | `src`+`doc` | `MB_INIT.A:31` (`PUDIAGS`) → `HWTEST5`, `HWTST5A`, `MB_DIAGS.A:120-154`; code 6 = "Setup memory checksum error", doc §7 |
| Bulk SysEx load (user-initiated `MIDI LOAD`) | after the complete message, if exactly 8192 bytes were written (`U0 = NVRAM + 8192`) | flash `"SU CC ES SFUL"` (acknowledged) | flash **`"CH SM BAD"`** with acknowledge; on acknowledge → `RESTOR` (factory-restore prompt) | `src`+`doc` | `MILOAD`, `MB_IOSUBS.A:156-203`; message `MCSMBAD`, `MB_DISPSUBS.A:496` |
| Legacy cassette reload (out of scope) | after a complete 8190-byte cassette load | — | `"CH SM BAD"` (reference only; the app has no cassette) | `src` | `MB_CASSETTE.A:408` |

Behavior notes for the app UI:

- The manual's phrasing (doc §6.4/§7: a load with a bad checksum "displays `06
  err`") is the manual's shorthand for this same fail-and-restore sequence; the v3.01
  firmware shows a text message, not numeric code 6 — logged in §1.7. Either way the
  *recovery* is the same: the factory-restore prompt below.
- `RESTOR` (`MB_DIAGS.A:1076-1165`) is the single recovery path for every checksum
  failure: answer NO → `"CA nc EL LEd"`, the board boots with the corrupt data as-is;
  answer YES → Memory Protect must be off (else `"Pr ot Ec tEd"` and re-prompt) →
  NVRAM read/write test (a failure shows error 7 but the restore proceeds anyway) →
  factory banks / master params / setups / instruments / MIDI lists copied from ROM
  → `"KMSI"` marker written (`RESTORC`) → `NVRCKSG` recomputes and stores a fresh
  checksum. Factory restore therefore always leaves the region with a valid checksum.
- Because the unused 76-byte tail is outside the covered range, damage confined to it
  passes every check above silently; any corrupted *used* byte fails (the rotation
  makes `$00` bytes significant, and the `ADDCKSM` comment claims reliable detection
  of transposition errors). An app should treat a checksum match as necessary, not
  sufficient: it must also validate the decoded records.

### 3.3 Regeneration on write (why Setup-memory writes ack slowly)

The stored `NVRCSUM` is stale after any covered byte changes, so the firmware
recomputes it (`NVRCKSG`) on every memory-changing path:

| Change path | Recompute point | Tag | Refs |
| --- | --- | --- | --- |
| Instrument / Setup / Master save, item add / delete (edit mode) | after the write loops complete | `src` | `MB_EDIT.A:386, 609, 647, 696, 926, 1218, 1430, 1543` |
| Immediate-access save (PLAY-mode quick edit) | after the parameter write | `src` | `MB_IMMEDACC.A:323` |
| Arpeggiator note-list capture | after the list record is written | `src` | `MB_ARPPEG.A:1724` |
| Write-Memory SysEx edit message (`$05`) | only when the written address range touches `$20xx`–`$3Fxx`: `MIMERGE` clears a recompute flag on the header (`STZ U3`) and sets it for addresses inside the NVRAM window (`DEC U3` → `$FF`); at EOX it recomputes *then* sends the ACK | `src`+`doc` | flag: `MB_IOSUBS.A:409, 418`; EOX recompute + ACK: `MB_IOSUBS.A:444-448`; the ~0.2 s Setup-memory ack delay, doc §6.4 |
| v2.x→v3 conversion; factory restore | at the end of each, after `KMSIID` is written | `src` | `MB_DIAGS.A:1163, 1448` |

A Write-Memory message targeting only operational (non-NVRAM) memory therefore
leaves `NVRCSUM` untouched and acks immediately — the checksum work happens only
when a covered byte actually changed. (SysEx framing itself is step 09; the
address-window rule here is what §3.1's coverage depends on.)

### 3.4 Worked examples

Two inputs — a tiny synthetic one and the full factory Setup #1 record — run
through `INICKSM`/`ADDCKSM`, with every intermediate register value. Both feed
the §3.1 loop (`cs ← $0000`; per byte: `cs ← rotl16(cs)`, then
`cs ← (cs + b) mod 2^16`) over an *isolated* block, i.e. as if `NVRCKG0` were
pointed at that block (`src`: the loop and order are `MB_MISCSUBS.A:518-532`,
`MB_MATHSUBS.A:761-800`). Because the register is rotated before each add, a
block's checksum depends on where in the region it sits — an isolated block is
therefore a demonstration of the loop, not a slice of the full-region value.
An implementer applying the §3.1 pseudo-code to exactly these bytes reproduces
every row below by hand.

#### 3.4.1 Tiny input: ten `$FF` bytes (synthetic) — tag `src`

The register grows by a factor of two plus `$FF` each step (so its high bits
stay live); in the final two steps bit 15 of the register is set *before* the
rotate, so old bit 15 wraps to bit 0 — `$FE01` rotates to `$FC03`, not
`$FC02`. `src`

| Step | Input byte | `rotl16(cs)` (rotate first) | `cs` after add |
| --- | --- | --- | --- |
| 1 | `$FF` | `$0000` | `$00FF` |
| 2 | `$FF` | `$01FE` | `$02FD` |
| 3 | `$FF` | `$05FA` | `$06F9` |
| 4 | `$FF` | `$0DF2` | `$0EF1` |
| 5 | `$FF` | `$1DE2` | `$1EE1` |
| 6 | `$FF` | `$3DC2` | `$3EC1` |
| 7 | `$FF` | `$7D82` | `$7E81` |
| 8 | `$FF` | `$FD02` | `$FE01` |
| 9 | `$FF` | `$FC03` (bit-15 wrap) | `$FD02` |
| 10 | `$FF` | `$FA05` (bit-15 wrap) | `$FB04` |

Result: `cs = $FB04`; stored low byte first → `$04` then `$FB`
(`NVRCKSG`, `MB_MISCSUBS.A:514-516`). Contrast: a plain 16-bit sum without
rotation would be `10 × $FF = $09F6` ≠ `$FB04` — the rotation is what makes
*bit position* (not just byte value) significant, per the `ADDCKSM` comment
(`MB_MATHSUBS.A:753-758`). `src`

#### 3.4.2 Record-sized block: factory Setup #1 (18 bytes) — tags `src`

Byte values are the first record of `FASETUP`, `MB_SETUPS.A:34-45` (`src`) —
the factory Setup #1 that `RESTOR` copies to `$2020..$2031`, region bytes
32–49 (offsets per §1.6). Field names/offsets are §1.5.

| Offset | Byte | Field (§1.5) | Contents (firmware comment, `MB_SETUPS.A:34-45`) |
| --- | --- | --- | --- |
| +0 | `$01` | `SINSTRS[0]` | first instrument = 1 |
| +1..+7 | `$00` × 7 | `SINSTRS[1..7]` | remaining instrument slots null |
| +8 | `$1B` (27) | `SLOSPLT` | left split C3 = 48 − 21 |
| +9 | `$3F` (63) | `SHISPLT` | right split C6 = 84 − 21 |
| +10 | `$00` | `SATKREL` | attack, release (both off) |
| +11 | `$00` | `STOUPRS` | touch, pressure sens (both off) |
| +12 | `$20` | `SNSSRTG` | note-shift sign / limit opt / retrigger |
| +13 | `$0C` | `SNSAGAS` | gliss, play order, shift magnitude |
| +14 | `$C0` | `SREGLCM` | latch controller, mode, region |
| +15 | `$00` | `SATEMPO` | tempo source/rate off (slider A) |
| +16 | `$27` | `SDURVEL` | velocity source, duration (as played) |
| +17 | `$0C` (12) | `SSHFLMT` | shift limit = 1 octave |

| Step (offset) | Input byte | `rotl16(cs)` | `cs` after add |
| --- | --- | --- | --- |
| +0 | `$01` | `$0000` | `$0001` |
| +1..+7 | `$00` × 7 | doubles each step: `$0002`, `$0004`, …, `$0080` | `$0002`, `$0004`, `$0008`, `$0010`, `$0020`, `$0040`, `$0080` |
| +8 | `$1B` | `$0100` | `$011B` |
| +9 | `$3F` | `$0236` | `$0275` |
| +10 | `$00` | `$04EA` | `$04EA` |
| +11 | `$00` | `$09D4` | `$09D4` |
| +12 | `$20` | `$13A8` | `$13C8` |
| +13 | `$0C` | `$2790` | `$279C` |
| +14 | `$C0` | `$4F38` | `$4FF8` |
| +15 | `$00` | `$9FF0` (bit 15 set) | `$9FF0` |
| +16 | `$27` | `$3FE1` (bit-15 wrap of `$9FF0`) | `$4008` (carry out of low byte) |
| +17 | `$0C` | `$8010` | `$801C` |

Result: `cs = $801C`; stored low byte first → `$1C` then `$80`. Two features
worth noting, both `src`:

- Bytes +1..+7 are all `$00`, yet the register walks `$0002 → $0080` — the
  rotate makes zero bytes significant (the `"TO MAKE $00 SIGNIFICANT"`
  rationale, `MB_MATHSUBS.A:753-758`).
- Step +16 exercises both of the loop's carry paths at once: old bit 15
  wrapping to bit 0 in the rotate, *and* a carry out of the low byte when
  `$27` is added (`$3FE1 + $27 = $4008`).

Caveat: in the real full-region checksum this record would start from whatever
register value bytes 0–31 produced, so `$801C` is **not** Setup #1's
contribution to the 8114-byte value — it is what `NVRCKG0` would yield for a
region consisting of exactly this record. In an actual dump the same 18 bytes
appear as wire data bytes 65–100 (two MIDI bytes per region byte, high nibble
first — §3.1), riding along as ordinary data with no per-record framing; the
*only* checksum in the message is the single `NVRCSUM` over all 8114 bytes.

**Acceptance (step 07).** §3.1 states the algorithm in full; these examples
agree with it row for row, so an implementer can compute and verify the
dump checksum from this section alone.

### 3.5 v2.x vs v3 dump detection (step 08)

The bulk Setup-memory dump (§6.4; framing per §3.1) exists in **two versions on the
wire**: a v3 stream carrying all 8192 region bytes (16384 data nibbles) and a v2.x
stream carrying exactly half — the 4096-byte v2.x memory image (8192 data nibbles).
The SysEx header is identical in both versions, so **data length is the sole
discriminator**: one count check classifies every stream. The manual states the same
rule (`docs/editing-capabilities.md` §6.4: “A stream of only 8192 nibbles (half the
data) is recognized as a v2.x dump”). All firmware refs in this section are against
commit `2989d47`.

#### 3.5.1 Detection rule and per-version lengths

Message geometry, both directions — the user-initiated dump (`MIDUMP`) and the load
(`MILOAD`) share framing, so a file saved from either side has exactly these lengths:

| Measure | v2.x | v3 | Tag | Firmware ref / doc ref |
| --- | --- | --- | --- | --- |
| Header (5 bytes, before data) | `F0 07 <MP2> 4D 07` — identical in both | same | `src`+`doc` | `HDRDUMP`, `MB_SENDSUBS.A:440`; §3.1; doc §6.4 |
| Data bytes (nibbles, high first) | 8192 | 16384 | `src`+`doc` | v3 dump loop, `MB_IOSUBS.A:105-117`; doc §6.4 |
| Full message incl. EOX `F7` | 8198 (`5 + 8192 + 1`) | 16390 (`5 + 16384 + 1`) | `src`+`doc` | §3.1 byte numbering; doc §6.4 table |
| Unpacked memory written on load | 4096 (`NVRAM`..`NVRAM+4095`) | 8192 (whole page `$2000`..$3FFF, §1.1) | `src`+`doc` | the length tests below; `MIDIBORD.A:405-408` |
| Checksum inside the payload (`NVRCSUM`, §3.1) | absent — a v2.x image ends at its byte 4095, long before region offset 8114 | present (low then high) | `src`+`doc` | §3.2/§3.5.4; v2.x tail, §3.5.2 |

The header carries **no** version marker: the load parser matches the template
`MBSXHDR = $07,$00,$4D,$07` after SOX (`MB_IOSUBS.A:502`) with one special rule for
byte 3 (unit ID/MP2) — `$00` in the message matches anything, otherwise it must equal
the device’s own MP2 (`MB_IOSUBS.A:327-331`). Product ID `$4D` and the bulk command
`$07` are the same in both versions, so no header byte distinguishes them. `src`

How the firmware detects it (`MILOAD`, `MB_IOSUBS.A:156-203`). Data bytes are
assembled into memory bytes — high nibble, then low (`MIMRGX7/8`,
`MB_IOSUBS.A:342-350`) — and written from `NVRAM` upward, so v2.x and v3 content flow
into the same region indistinguishably. At EOX the write pointer `U0` is tested:

| U0 at EOX | Class | Device behavior | Tag | Refs |
| --- | --- | --- | --- | --- |
| `NVRAM+8192` (exactly 8192 bytes written) | v3.x load | `NVRCKSC` checksum: match → brief `"SU CC ES FUL"`; mismatch → `"CH SM BAD"` + factory-restore prompt (§3.2) | `src`+`doc` | `MB_IOSUBS.A:176-184`; doc §6.4 |
| `NVRAM+4096` (exactly 4096 bytes) | **v2.x load** | brief `"SU CC ES FUL"`, then `U0` set to the image’s top page (`NVRAM+$F00`) and `NVRCVRT` called — the v2.x→v3 conversion prompt (§3.5.2) | `src`+`doc` | `MB_IOSUBS.A:188-193`; doc §6.4 |
| any other value | matches neither — malformed (§3.5.4) | `"LO AD BAD"` (with ack), then the factory-restore prompt — a partial write of the region already happened, so restore is the recovery | `src`+`doc` | `MB_IOSUBS.A:189, 195-203` |

The rule stated once: **count the data bytes between a matched dump header and EOX —
exactly 16384 ⇒ v3; exactly 8192 ⇒ v2.x; anything else ⇒ invalid.** The firmware’s
own comment says exactly this: `"IF THE LOAD WAS SUCCESSFUL (EXACTLY 4096 OR 8192
BYTES LOADED)"` (`MB_IOSUBS.A:143`).

A second, firmware-only recognition path exists at power-up (not a wire stream): if
the v3 `"KMSI"` factory marker (`KMSIID`, §1.2) is missing (error 5, “trashed”) and
the user declines the factory-restore prompt, the firmware re-runs its 4-byte pattern
test (`NVRIDCK`, `MB_DIAGS.A:282`) against offset `$F98` (3992) of the assumed v2.x
image base — `$3798` on long-logic boards, `$1798` on short — and if found offers the
same `NVRCVRT` conversion (`MB_DIAGS.A:121-146`). It identifies a v2.x image left in
memory by an EPROM upgrade; the app has no power-up phase, so this path is recorded
for completeness only. `src`

#### 3.5.2 Structural differences: the v2.x image vs the v3 region

The versions are not “v3 with padding” — they are different layouts. The v2.x image
is 4096 bytes; the v3 region is 8192 (§1.1). The firmware’s `NVRCVRT`
(`MB_DIAGS.A:1171-1450`) converts a v2.x image to the v3 layout, and its pointer
arithmetic pins down the v2.x offsets (the v3 side is §1.2):

| Section | v2.x image (4096 B) | v3 region (8192 B, §1.2) | What `NVRCVRT` does with it (`MB_DIAGS.A`) |
| --- | --- | --- | --- |
| Bin banks (3 × 10 setup shortcuts) | offsets 0–29 — they occupy exactly the pre-setup space | same (`BANKS`, §1.2) | copied as-is — `"BANKS REQUIRE NO CONVERSION"` (:1185) |
| Master params (MP1 remote channel, MP2 SysEx ID) | **no counterpart** | 2 bytes at offset 30–31 — v3’s setups therefore start at 32, not 30 | ← factory defaults `SMASTER` — values are *not* carried over (:1236-1240) |
| Setups (99 records) | 99 × **10 bytes** (8 item refs + 2 split points) @ offset 30 | 99 × **18 bytes** (same first 10 fields + 8 more) @ offset 32 | the 10 carried bytes copied — a duplicate instrument ref within one setup is nulled to `$00` (lists pass through as-is); the remaining fields ← `FLSETUP` fill pattern (:1243-1305) |
| MIDI lists (10 × 30 B) | **one group** @ offset ~1020 (no auxiliary bank) | two groups, main + aux, each 10 × 30 (§1.2) | the group copied verbatim to main (`MLISTS`); aux ← `FLLIST` fill (:1298-1315; fills, `MB_SETUPS.A:180/557`) |
| Instruments (89 records) | **one group** of 89 × **30 bytes** @ offset ~1320 | two groups, each 89 × **32 bytes** (§1.2) | bit-level remap into the v3 record — channel + mono count combined, wheel/velocity options derived from a source flag bit and the destination-vs-`$7A` (pitch bend) test, mono/poly + region bits inverted (`EOR $80`), sign bits distributed, velocity/pressure map MSB/LSB bits (:1320-1437); aux ← instrument fill |
| Factory marker + checksum | its own `"KMSI"` marker at image offset 3992 (`$F98`) — inside what becomes the v3 main-instrument block | `KMSIID` “KMSI” + `NVRCSUM` @ offsets 8110/8114 (§1.2, §3.1) | a fresh marker written at `KMSIID` and `NVRCSUM` regenerated by `NVRCKSG` (:1439-1450) |

The v2.x offsets, all `src`-derived from the conversion’s own pointers: source setups
at image + 30 is explicit in code (`MOVWI NVRAM+4096+30,U0`, :1249 — after step 1
copies the image to the high half of NVRAM, top page first); lists at + 1020 (= 30 +
99 × 10, the setup loop’s `ADDB #10,U0` stride) and instruments at + 1320 (= 1020 +
10 × 30) follow from the carried pointers; the marker at + 3992 comes from the
power-up check (§3.5.1). The instruments end at 1320 + 89 × 30 = byte 3989, leaving
a 106-byte tail (3990–4095) containing the marker. Cross-check against §1.2: v3
setups at 30 + 2 (master block) = 32 ✓; v3 main lists at 1020 + 792 (setup growth,
8 × 99) + 2 = 1814 ✓; v3 main instruments at 1320 + 792 + 2 + 300 (aux list group) =
2414 ✓ — the reconstruction reproduces every §1.2 anchor exactly.

One consequence for a v3 reader: **a 4096-byte payload is not a truncated v3
region** — it has no `NVRCSUM` at offset 8114, so the §3.1 verification is
meaningless for it and must never be applied to a recognized v2.x stream.

#### 3.5.3 The typed outcome for v2 input (app contract)

The plan decision is final (`docs/plan-decisions.md`): v2.x dumps are detected and
**refused to write; no cross-version import**. On hardware the same 4096-byte file
gets an interactive `"CONVERT?"` prompt (firmware `NVRCVRT`, MSGYNR,
`MB_DIAGS.A:1203-1215` — NO → `"CA NC EL LEd"` + carry clear; memory write-protect
checked before any write); the app deliberately does not replicate that conversion.
The v3 reader must therefore produce a first-class typed version result rather than
falling through to checksum/parse:

| Classified input | Typed outcome (spec for the phase-2 domain layer) |
| --- | --- |
| matched dump header + exactly 16384 data bytes (8192 unpacked) | `v3` → verify the §3.1 checksum (§3.2 behavior), then parse; importable/exportable |
| matched dump header + exactly 8192 data bytes (4096 unpacked) | `v2x` → **refused**: no import, no in-app conversion, no write of any part of the payload; surface an explicit “v2.x dump — not supported” notification (the device-side analogue is the `"CONVERT?"` prompt, §3.5.2) |
| any other length (§3.5.4), or a stream ending on an unpaired nibble | `malformed` → refused; never written to a device (§3.5.4) |

Refusal is a user-visible, named outcome — not a checksum failure and not a silent
parse error. Tags: `src` + plan decision (`docs/plan-decisions.md`).

#### 3.5.4 Lengths matching neither version (truncated / oversized)

Every length class gets an outcome — the two valid classes above, everything else
malformed:

| Data bytes between header and EOX | Unpacked memory bytes (write pointer at EOX) | Classification | Device behavior (`MILOAD`) | App behavior (this plan) |
| --- | --- | --- | --- | --- |
| exactly 8192 (even) | 4096 — pointer at `NVRAM+4096` | v2.x (valid class) | success + `"CONVERT?"` prompt (§3.5.2) | recognized, **refused** — no import, no write; explicit notification (§3.5.3) |
| exactly 16384 (even) | 8192 — pointer at `NVRAM+8192` | v3 (valid class) | checksum: success, or `"CH SM BAD"` + factory-restore prompt (§3.2) | parse + verify per §3.1/§3.2 |
| fewer than 8192, incl. any odd count | < 4096 — matches neither test | **malformed** (truncated) | `"LO AD BAD"` with ack, then factory-restore prompt — a partial write of the region already happened, so restore is the only recovery (`MB_IOSUBS.A:189-203`) | refuse as invalid; never write any of it to a device; report the actual length received |
| 8193–16383, incl. any odd count | between — matches neither test | **malformed** (partial/unknown) | same `"LO AD BAD"` path (`MB_IOSUBS.A:189-203`) | refuse as invalid; same rule |
| more than 16384, incl. odd | > 8192 — pointer past the region; bytes keep landing in RAM beyond `NVRAM+8192` as the stream arrives, because the length is only tested at EOX | **malformed** (oversized) | same `"LO AD BAD"` path (`MB_IOSUBS.A:189-203`) | refuse as invalid **before forwarding** — the app must never send such a stream to a device |

Odd nibble counts can never be valid: the parser pairs each data byte into a memory
byte, high nibble first (`MIMRGX7/8`, `MB_IOSUBS.A:342-350`); a stream ending on an
unpaired high nibble loses it at EOX and cannot match either version’s exact count.
`src`

The classic truncation source is a user-cancelled dump: `MIDUMP`’s own comment —
cancelling produces an incomplete file that, if ever reloaded, signals the error
(`MB_IOSUBS.A:91-92`). `src`

The app rule for all malformed classes at once: **refuse as invalid; never write** —
the plan’s refuse-to-write decision for v2.x input applies *a fortiori* to
invalid-length content. `doc` (`docs/plan-decisions.md`)

**Tags and refs for this section.** Every device-behavior row above is `src`+`doc`
(firmware verified against `MIDIBoard_Source` @ `2989d47`; doc =
`docs/editing-capabilities.md` §6.4); the power-up recognition path (§3.5.1) is
firmware-only `src`; the app-behavior column derives from `docs/plan-decisions.md`.
The one doc source, §6.4 (v2.x = “half the data”, recognized and offered conversion),
was checked against the firmware and is consistent — no discrepancy to log.

**Acceptance (step 08).** Detection is a single unambiguous rule with an outcome for
every length class: exactly 16384 data bytes ⇒ v3 (parse), exactly 8192 ⇒ v2.x
(recognized, refused per plan decision), anything else or odd ⇒ malformed (refused);
the structural differences (§3.5.2) and the v2.x image layout are pinned to
line-precise `src` refs.

## 4. SysEx wire protocol (steps 09–10)

Byte-level map of the MIDI messages exchanged between a computer and the
MIDIBoard, derived from the v3.01 firmware source (commit `2989d47`) and the
manual's Appendix 2 as reproduced in `docs/editing-capabilities.md` §6.4
("Verified"). Device-side facts are tagged `src`, manual-only claims `doc`;
firmware beats docs, and discrepancies are logged where found (§4.1.5).

### 4.1 Header and message layouts (step 09)

This step documents the common header, the three Setup-memory edit message
families (Read `06`, Write `05`, Acknowledge `7F`), and the error-reply
behavior — each with a hex example. The bulk Setup-memory dump/load message,
and the full addressing rules and limits, belong to step 10.

### 4.1.1 Common header (both directions)

Every MIDIBoard SysEx message, in both directions, has the same five-byte
header before its data bytes:

| Byte | Name | Value | Tag | Firmware ref (commit `2989d47`) / doc ref |
| --- | --- | --- | --- | --- |
| 1 | Start of Exclusive (SOX) | `$F0` fixed | `src`+`doc` | all send header tables, `MB_SENDSUBS.A:439-442`; receive SOX branch `MB_IOSUBS.A:258, 286`; doc §6.4 |
| 2 | Manufacturer ID (Kurzweil) | `$07` fixed | `src`+`doc` | receive test `MB_IOSUBS.A:369-371`; send tables; doc §6.4 |
| 3 | Unit ID = Master Parameter 2 (`MSYSXID`) | `$00`–`$7F`; matching rules below | `src`+`doc` | receive match `MB_IOSUBS.A:374-381`; send substitution `$FE`→`SYSEXID`, `MB_SENDSUBS.A:428-437`; doc §6.4 |
| 4 | Product ID (MIDIBoard) | `$4D` fixed | `src`+`doc` | receive test `MB_IOSUBS.A:387-390`; send tables; doc §6.4 |
| 5 | Message type | `07` bulk dump (step 10) · `06` Read · `05` Write · `7F` Ack | `src`+`doc` | dispatch `MB_IOSUBS.A:419-423`; send tables; doc §6.4 |
| 6… | Data (family-specific) | see §4.1.2–§4.1.5 | — | per family |
| last | End of Exclusive (EOX) | `$F7` | `src`+`doc` | every send table; receive EOX branch `MB_IOSUBS.A:312-313`; doc §6.4 |

**Unit-ID (byte 3) matching.** Outgoing messages substitute the device's
*current* Master Parameter 2 for a `$FE` placeholder in the header table
(`SENDHDR`, `MB_SENDSUBS.A:428-437`); `SYSEXID` is a working copy of
`MSYSXID` loaded at power-up (`MB_INIT.A:102`) and saved by the MP edit flow
(`MB_EDIT.A:1542`); factory default is `$00` (`MB_SETUPS.A:23`). An *incoming*
message matches when **any** of: its ID byte is `$00` (matches any unit), it
equals the device's current MP2, or the device's MP2 is `$00` (device listens
to any unit) — `MB_IOSUBS.A:374-381`. Doc §6.4 states the same rule for the
bulk dump ("a zero on either side matches anything").

**Hex example** — header with device MP2 = `$32`, Read Memory command:
`F0 07 32 4D 06`. The same message addressed to any unit:
`F0 07 00 4D 06`. (Full messages in §4.1.2–§4.1.4.)

**Device-side receive gates.** Two firmware conditions apply before any of
these messages is acted on:

| Gate | Behavior | Tag | Firmware ref (commit `2989d47`) / doc ref |
| --- | --- | --- | --- |
| MIDI IN (merge) flag ON | **OFF after power-up** — with it off, received bytes (all SysEx data included) are discarded and never queued | `src`+`doc` | flag bit 7 of `MIDI_IN`, `MB_STORAGE.A:300`; cleared at init, `MB_INIT.A:77`; receive branch, `MB_IOSUBS.A:708-734`. Doc §6.4's "MIDI MERGE on" is this flag — the firmware comment names it "MIDI IN (MERGE)" |
| Byte gap ≤ `MAXWAIT` seconds while a message is in flight | If the next SysEx byte does not arrive within 30 s (v3.01; v3.0 used 5), the device briefly displays "Sy Ec t IME" and re-initializes its receiver; a half-received message then simply ends, with no completion action (no Ack, no checksum recalc) | `src` | `MAXWAIT = 30`, `MIDIBORD.A:274`; timeout path, `MB_IOSUBS.A:301-305`; message string, `MB_DISPSUBS.A:498` |

**Receive state machine (edit messages).** Recognition of an edit message is
a byte-at-a-time match against the header; the firmware calls it `MESTATE`
(`MB_IOSUBS.A:228-245`, 366-390):

| State | Expects (byte just received) | On mismatch |
| --- | --- | --- |
| 0 | `$07` (Kurzweil ID) | → 255: merge-through, no reply |
| 1 | unit ID — matches per the rules above | → 255 |
| 2 | `$4D` (product ID) | → 255 |
| 3 | command code (`$06`/`$05`; anything else fails) | → 255 |
| 4–7 | address nibbles, first received = most significant (high byte, then low) | — |
| 8 | address complete: copied to the memory pointer; high byte `$20`–`$3F` is re-mapped onto the NVRAM base (identity on the shipped long board, `$2000`), and a checksum-recalc flag is set for that range | — |
| 9–11 | count nibbles, same order (16-bit) → state 12 on the last; a count of 0 skips data processing | — |
| 12/13 | alternating high/low *data* nibbles (Write only); each completed byte is stored at once | — |
| 128 | write data complete — waiting for EOX; on EOX: recalc checksum if flagged, then send Ack | — |
| 129 | read complete — waiting for EOX; on EOX: send the Write-framed reply (§4.1.2) | — |
| 255 | match failed earlier; remaining bytes of the message are only re-sent (merged) on MIDI Out — **no response of any kind** | — |

States 128/129 are the only two that produce a reply on EOX
(`MIMRGYZ`, `MB_IOSUBS.A:486-490`).

### 4.1.2 Read Memory (`06`) — computer → device, answered as a Write

**Request layout (fixed 14 bytes):** the five-byte header (§4.1.1) with
message type `06`, then eight data nibbles, then EOX:

| Bytes | Name | Value | Tag | Firmware ref (commit `2989d47`) / doc ref |
| --- | --- | --- | --- | --- |
| 1–5 | header, type `06` (Read Memory) | `F0 07 <ID> 4D 06` — ID matches per §4.1.1 | `src`+`doc` | dispatch on `$06`, `MB_IOSUBS.A:419-423`; doc §6.4 |
| 6–7 | address, high byte (2 nibbles) — first received = most significant | `$00`–`$FF`, any 16-bit value accepted (no range check) | `src`+`doc` | nibble shift-in, `MB_IOSUBS.A:395-410`; doc §6.4 address table |
| 8–9 | address, low byte (2 nibbles) | as above; high-byte re-mapping per §4.1.1 (identity on the shipped board) | `src`+`doc` | re-map, `MB_IOSUBS.A:407-418`; doc §6.4 |
| 10–11 | byte count, high (2 nibbles) — 16-bit | number of bytes to return | `src`+`doc` | count complete → state 12, `MB_IOSUBS.A:407-418`; doc §6.4 |
| 12–13 | byte count, low (2 nibbles) | as above; `0` skips the reply data entirely | `src`+`doc` | zero-count branch, `MB_IOSUBS.A:462-464`; doc §6.4 |
| 14 | EOX | `$F7` — the reply is not started until this arrives | `src`+`doc` | EOX dispatch, `MB_IOSUBS.A:312-313`, 486-490 |

**Hex example** — read one byte, MP2 at `$201F`, device MP2 = `$32`:

`F0 07 32 4D 06 02 00 01 0F 00 00 00 01 F7`

**The reply is framed as a Write Memory message.** On EOX the device sends
the `HDRWMEM` header — `$F0 $07 <MP2> $4D $05` (`MB_SENDSUBS.A:441`; `$FE`
substituted per §4.1.1) — then sends the 8 address and count nibbles from
`U0,Y` for `Y = 3..0` (`U1+1`, `U1`, `U0+1`, `U0` per `MB_STORAGE.A:182-183`,
after `U1+1` has been re-mapped to `>NVRAM` at `MB_IOSUBS.A:415-418`, which
is an identity on the shipped long board where `NVRAM = $2000` —
`MB_IOSUBS.A:458-462`), then each requested memory byte as two MIDI data
nibbles, **high nibble first** (`SENDNBB`, `MB_SENDSUBS.A:410-415`), and
finally `$F7`. Doc §6.4 states the same ("device answers a read request with
a Write Memory message").

**Hex example of the reply** to the read above (stored value `$32`):

`F0 07 32 4D 05 02 00 01 0F 00 00 00 01 03 02 F7`

A count of `0` produces just the header plus the echoed address/count nibbles
and `$F7`, with no data (`MB_IOSUBS.A:462-464`).

**Reply pacing.** While sending a long read reply the device refreshes its
display every two payload bytes and makes the MIDI-IN LED follow an 8 Hz
blink (`MB_IOSUBS.A:465-481`) — the stream goes out at roughly 85% of MIDI
baud, not full speed. `src`

**No bounds check.** The device will happily read any 16-bit address
requested; only `$20xx`–`$3Fxx` is remapped (identity on the shipped board),
everything else is read from verbatim. Doc §6.4's warning ("do not write or
read outside the Setup-memory range — can crash the device") applies. `doc`+`src`

### 4.1.3 Write Memory (`05`) — computer → device, and the frame of a read reply

**Request layout (14 + 2N bytes, N = count):** the same header with type
`05`, address + count nibbles as in §4.1.2, then two data nibbles per byte
(high first), then EOX:

| Bytes | Name | Value | Tag | Firmware ref (commit `2989d47`) / doc ref |
| --- | --- | --- | --- | --- |
| 1–5 | header, type `05` (Write Memory) | `F0 07 <ID> 4D 05` — ID matches per §4.1.1 | `src`+`doc` | dispatch on `$05`, `MB_IOSUBS.A:419-423`; doc §6.4 |
| 6–13 | address (4 nibbles) + count (4 nibbles), high first | as §4.1.2; address auto-increments per stored byte, count decrements | `src`+`doc` | nibble merge-in and store, `MB_IOSUBS.A:431-440`; doc §6.4 |
| 14 … 13+2N | data — one byte per two nibbles, **high nibble first**; each completed byte is stored immediately at the current address | any values; count = `0` skips all data | `src`+`doc` | high nibble to upper byte, low OR'd in and stored `(U1)`, `MB_IOSUBS.A:431-440`; zero-count skip, 427-430; doc §6.4 |
| last | EOX | `$F7` — triggers checksum recalc (if the address was in `$20xx`–`$3Fxx`) and then the Ack | `src`+`doc` | EOX handler, `MB_IOSUBS.A:443-450`; doc §6.4 |

**Hex example 1** — set MP2 (`$201F`) to `$7E`, device MP2 = `$32`:

`F0 07 32 4D 05 02 00 01 0F 00 00 00 01 07 0E F7` → device answers with the Ack (§4.1.4).

**Hex example 2** — unit ID `$00` (matches any); write Setup #1's first three
item-reference bytes to `$2020`–`$2022` (data bytes `$81`, `$01`, `$02` —
Aux #1, Main #1, Main #2 per §1.4):

`F0 07 00 4D 05 02 00 02 00 00 00 00 03 08 01 00 01 00 02 F7`

**Completion behavior.** On EOX the device: (a) recomputes and stores the
Setup-memory region checksum if the address high byte was `$20`–`$3F`
(`NVRCKSG`, `MB_MISCSUBS.A:506-514` — its comment states it "assumes that the
non-vol RAM write-protect is off"); (b) sends the complete Ack via `SENDHDR`
(`MB_IOSUBS.A:443-450`). A zero-count write likewise gets checksum recalc (if
in the setup range) and an Ack. Doc §6.4 gives the timing as "about 0.2 s
after a write into Setup memory (checksum recalc), immediate otherwise".
Mechanism `src`; the 0.2 s figure `doc`.

**Truncation corner cases (app implications).** If the host sends EOX before
the count is consumed, the partially stored bytes remain written but no
checksum is recalculated and **no Ack** is sent (MESTATE still in data-receive
→ `MB_IOSUBS.A:486-490` falls through). If the host simply stops mid-data
without EOX, the `MAXWAIT` timeout (§4.1.1) fires: no Ack, receiver reset,
and — for a write whose count *had* completed but EOX never came — the
message ends without completion action. A host should therefore treat a write
as done only on receipt of the Ack, and verify by re-reading (§4.1.5). `src`

### 4.1.4 Acknowledge (`7F`) — device → computer

The complete Ack is a single six-byte header table with no payload
(`HDRACK`, `MB_SENDSUBS.A:442`):

| Bytes | Value | Tag | Firmware ref (commit `2989d47`) / doc ref |
| --- | --- | --- | --- |
| 1–6 | `F0 07 <MP2> 4D 7F F7` — unit ID = current MP2 (`$FE` substituted) | `src`+`doc` | `MB_SENDSUBS.A:439-442`; sent on write EOX, `MB_IOSUBS.A:443-450`; doc §6.4 |

**Hex example** (device MP2 = `$32`): `F0 07 32 4D 7F F7`.

- The Ack is the *only* reply to a Write Memory; a Read Memory is answered
  with the Write-framed message of §4.1.2 instead (never an Ack). `src`
- Timing: doc §6.4 — about 0.2 s after a write into Setup memory (checksum
  recalc), immediate for other locations (§4.1.3). `doc` (mechanism `src`)
- There is **no negative Ack** and no other use of `$7F`: a failed or
  unrecognized message gets silence, not an error (§4.1.5). `src`

**Loopback caveat.** Every SysEx byte the device receives is also re-sent on
its own MIDI Out (merged into the output stream, `MDOBYTM`,
`MB_IOSUBS.A:309-312`). A host that shares the Out port will see its own
writes and reads echoed back; genuine device-initiated replies are only the
Ack (`7F`) and Write-framed read replies, distinguishable by message type. `src`

### 4.1.5 Error replies — including 40 (Memory Protect)

**Wire level: no error message exists.** For edit messages, a header byte
that fails the match or an unknown command code puts the state machine in
state 255 — the rest of the message is merely merged/re-sent on MIDI Out, and
the device sends nothing in reply (`MB_IOSUBS.A:382-383`, 419-423). The only
observable write failure over SysEx is *no Ack within a timeout*. `src`

**Error 40 (Memory Protect ON) is a panel-display error.** Every
panel-initiated memory write calls `RAMPROT` first (`MB_MISCSUBS.A:35-48`),
which tests the 6522 PB7 protect line; if set it displays `40` + "err"
(`ERRORD`, `MB_DISPSUBS.A:785`) and waits for SHFT-CANC, then re-tests —
the pending change applies only if the user flipped the switch off in the
meantime. Call sites cover all panel save paths: `MB_EDIT.A:377, 597, 622,
684, 911, 1209` and `MB_IMMEDACC.A:319, 338`. `src`; the manual's §6.2
"40 err on attempt … with Protect OFF + SHFT-CANC the pending change applies,
otherwise it's discarded" agrees. `doc`

**The SysEx Write path has no protect check.** The external-editor write
handler (`MIMERGE`/`MIMRGX…`, `MB_IOSUBS.A:247-500`) contains no `RAMPROT`
call — v3.01 firmware does not software-gate externally-initiated writes and
would send an Ack unconditionally. Whether a write to protected memory is
*physically* committed depends on how the switch is wired to the SRAM, which
is not visible from the 6502 source; the manual's "the physical switch gates
*all* writes" is a `doc` claim, verified in source only for panel paths.

**Discrepancy:** doc `docs/editing-capabilities.md` §6.2 tells the web app to
react "if a device write fails with `40 err`" — no such failure message
exists on the SysEx wire, and panel display text is not readable over MIDI.
The web app's real protection must be reactive in a different sense: treat a
write as successful only when the Ack arrives **and** a follow-up read-back
matches (plus an optional client-side "protect" gate). §6.2 was corrected in a
separate commit accordingly (step-09 source-doc fix; see plan-status.md).

**Bulk-dump load errors (panel display only).** The reload path reports on
the panel, never on the wire: bad checksum → `"CH SM    bAd"` + a restore
prompt, wrong length → `"Lo Ad    bAd"`, byte-gap timeout → `"Sy Ec t IME"`
(`MB_DISPSUBS.A:495-498`; entry protect check `MB_IOSUBS.A:160`); success shows
`"SU CC ES FUL"`. The load entry *does* call `RAMPROT` — a protected unit
declines a dump reload with the 40 flow before storing anything. `src`

**Summary of message sizes.** Read request: fixed 14 bytes; its reply:
`14 + 2N` (5 header + 8 address/count + 2N data + EOX). Write: `14 + 2N`.
Ack: fixed 6. Bulk dump (step 10): header `F0 07 <MP2> 4D 07` + data + EOX.

**Acceptance (step 09).** The common header and all four message families
(Read, Write, Ack, error-reply) have byte layouts with hex examples; every
fact is tagged `src`/`doc` against commit `2989d47` or doc §6.2/§6.4; the one
firmware-vs-manual discrepancy found (protect gating of SysEx writes / 40 err
over the wire) is logged above and corrected in §6.2; bulk-dump payload layout
and the full addressing rules are deferred to step 10 as specified.

### 4.2 Bulk dump, addressing, limits, chunk size (step 10)

This step completes §4: the bulk Setup-memory dump/load message (both
directions), the full addressing rules for the §4.1 edit messages, the size
and timing limits visible in the firmware, and a recommended default write
chunk size for the app. Facts are tagged `src`/`doc` as in §4.1; the manual
source is `docs/editing-capabilities.md` §6.4.

### 4.2.1 Bulk dump — the whole region in one SysEx message, both ways

The bulk dump is the only message that carries the entire 8192-byte
Setup-memory region — the 16384 "nybblized" data bytes of doc §6.4. It is
**panel-initiated in both directions**: the device *sends* it when **TO
CASSETTE** is pressed while MIDI IN (merge) is active, and *receives* it when
**FROM CASSETTE** is pressed. `src` — the two button links, `MB_EDIT.A:81-99`;
the SysEx command dispatch (§4.1.1) accepts only `06` and `05`, so **no host
message can start a dump or a load** (`MB_IOSUBS.A:419-423`). Consequence for
the app: "read all" must be a Read `06` of the whole region and "write all" a
Write `05` of the whole region (§4.2.3/§4.2.4); the panel dump path matters
only to humans and to other MIDI hardware on the board's port.

**Send layout (device → host, fixed 16390 bytes on the wire):**

| Bytes | Name | Value | Tag | Firmware ref (commit `2989d47`) / doc ref |
| --- | --- | --- | --- | --- |
| 1–5 | header, type `07` (bulk dump) | `F0 07 <MP2> 4D 07` — the current Master Parameter 2 substituted for `$FE` by `SENDHDR` (§4.1.1) | `src`+`doc` | `HDRDUMP`, `MB_SENDSUBS.A:440`; substitution, `:428-437`; doc §6.4 |
| 6 … 16389 | region data — one memory byte per two data bytes, **high nibble first** | all 8192 bytes `$2000`–`$3FFF` in order: the §1.2 parameter layout, the 76 unused tail bytes, and `KMSIID`/`NVRCSUM` (§3) — the header carries no address or count, so the dump is always the whole region | `src`+`doc` | `MIDUMP` loop `NVRAM`…`ENVRAM+1` (last byte `$3FFF`), `MB_IOSUBS.A:105-117`; nibble send, `SENDNBB`, `MB_SENDSUBS.A:410-415`; doc §6.4 |
| 16390 | EOX | `$F7` | `src`+`doc` | `MB_IOSUBS.A:118-121`; doc §6.4 |

That is exactly the v3 wire size of §3.5 (16390 bytes; a v2.x file is the same
header + 8192 nibbles + EOX = 8198 bytes).

**Send pacing and behavior.** Before starting, the device lights TO CASSETTE
and flushes any pending received MIDI first (`MB_IOSUBS.A:94-98`), then walks
the region: one scan sync (`SPSYNC`, the 1.5 ms Timer-2 period — §4.1.1) plus
a display refresh *per byte*, then that byte's two nibbles (`:105-111`). A
full dump therefore streams at 2 bytes per 1.5 ms ≈ 1333 bytes/s; the source
comment says "ABOUT 12 SECONDS" (`MB_IOSUBS.A:84-88`), matching doc §6.4's
"≈ 12 s". `src`+`doc` While running, the display reads `"MI dI  d UMP"`
(`MMDIDMP`, `MB_DISPSUBS.A:492`). SHIFT+CANCEL aborts: the in-loop cancel check
(`:107-109`) ends the message with an early EOX and the display briefly reads
`"CA nC EL LEd"` (`MCANCLD`, `MB_DISPSUBS.A:504`) — so a cancelled file on the
wire is a *truncated* SysEx, and the source warns a reloaded incomplete file
will be rejected (`:88-89`); the app's defense is the §3.5 length rule
(16384/8192 data bytes or `malformed`). No handshake and no Ack accompany the
dump (doc §6.4 "no protocol or handshake"; `src`: nothing but the one message
is ever sent); the device then re-initializes its receiver (`MINPREP`, `:131`),
discarding anything queued mid-dump.

**Hex example (tiny region).** The device always sends the full 8192-byte
region — there is no size field — so this example shows the *same* 5-byte
header + EOX over a hypothetical 4-byte region (bytes `$2000`–`$2003` =
`$02 $01 $81 $03`), device MP2 = `$32`:

`F0 07 32 4D 07 00 02 00 01 08 01 00 03 F7`

18 bytes on the wire; the real v3 dump is `F0 07 <MP2> 4D 07 <16384 nibbles>
F7` = 16390 bytes — the nibble pattern above, repeated for every byte from
`$2000` through `$3FFF`.

**Receive (host → device, FROM CASSETTE).** `MILOAD` (`MB_IOSUBS.A:156-198`)
lights FROM CASSETTE, displays `"MI dI  L oAd"` (`MMDILOD`,
`MB_DISPSUBS.A:493`), requires the memory write-protect switch off or the user
to unprotect (the `RAMPROT` flow of §4.1.5), displays `"   WA It InG"`
(`MWAITNG`, `:499`), and waits in a scan-synced loop. The wait rides the same
`MIMERGE` receive path as §4.1.1: when the 5-byte dump header matches
byte-at-a-time against the `MBSXHDR` table `$07 $00 $4D $07`
(`MB_IOSUBS.A:502`, with the §4.1.1 unit-ID rules), the load pointer is set to
the region base (`MOVWI NVRAM,U0`, `:335`) and the display switches to
`"   Lo Ad InG"` (`MMDILDG`, `:337-338`); **each data byte is then stored
immediately** — high nibble shifted to the top, low nibble OR'd in, `STA (U0)`,
pointer auto-increments (`MIMRGX7`/`MIMRGX8`, `:342-350`) — while also being
re-sent on MIDI Out like every received SysEx byte (§4.1.4). There is no
whole-message buffer: a load streams into NVRAM byte by byte.

When the stream ends, the loader checks where the store pointer stopped —
success is decided **by length alone** (the dump header has no count field;
`MB_IOSUBS.A:176-178, 188-189`):

| Stream length | Verdict | Panel display | Then |
| --- | --- | --- | --- |
| exactly 8192 bytes (16384 nibbles) | v3 load — `NVRCKSC` verifies `NVRCSUM` (§3.1) | good: `"SU CC ES FUL"` (`MSUCESS`, `MB_DISPSUBS.A:495`) · bad: `"CH SM    bAd"` (`MCSMBAD`, `:496`) | good: done · bad: factory-restore prompt (`RESTOR`) |
| exactly 4096 bytes (8192 nibbles) | v2.x load (detected per §3.5) | `"SU CC ES FUL"` (`:495`) | in-place `NVRCVRT` conversion to v3 (§3.5.2) |
| any other length — including a cancelled/aborted dump | bad load | `"Lo Ad    bAd"` (`MLODBAD`, `:497`) | factory-restore prompt (`RESTOR`) |

`src` — the full flow, `MB_IOSUBS.A:156-198`; good outcomes use `MSGTMP`
(temporary display), bad outcomes `MSGACK` (display, then wait for the user to
dismiss — the §4.1.5 flow).

**Discrepancy** (doc §6.4 vs firmware, commit `2989d47`): the manual says a
load whose checksum doesn't match "displays `06 err`". The *load* path displays
the text string `"CH SM    bAd"` (`MCSMBAD`, `MB_DISPSUBS.A:496`) and prompts
a factory restore; the numeric **06** is the *power-up* bad-checksum
diagnostic (error #6, `MB_DIAGS.A:149-153`; §3) — the manual conflates the two
paths. Panel text is `src`, the manual's wording `doc`; the §6.4 sentence is
corrected in a step-10 source-doc fix.

### 4.2.2 Addressing — 16-bit address + count, the safe range, no clamping, nibble packing

This subsection concentrates the addressing rules that §4.1.2/§4.1.3 state
per message, into one place.

**Nibble packing (all edit families + the dump).** Every address, count, and
data byte travels as two 4-bit MIDI data bytes, **most significant first** —
2 wire bytes per memory byte:

| Field | Wire form | Tag | Firmware ref (commit `2989d47`) / doc ref |
| --- | --- | --- | --- |
| address | 4 nibbles: high byte, then low byte; within each byte, high nibble first — shifted into one 16-bit word in `U0` | `src`+`doc` | shift-in, `MB_IOSUBS.A:395-406`; doc §6.4 ("4 nibbles = 16-bit") |
| count | 4 nibbles, same order — one 16-bit word; `0` skips the data entirely | `src`+`doc` | count complete → state 12, `MB_IOSUBS.A:407-418`; zero-count, `:427-430`; doc §6.4 |
| Write data | 2 nibbles per byte, high first — each completed byte is stored at once | `src`+`doc` | store, `MB_IOSUBS.A:431-440`; doc §6.4 ("2 nibbles per byte, high first") |
| Read reply / dump payload | 2 nibbles per byte, high first | `src`+`doc` | `SENDNBB`, `MB_SENDSUBS.A:410-415`; doc §6.4 |

Discrepancy: The previous table listed eight nibbles for each word. The firmware
shifts in four per word, eight in total for the address and count
(`MIMRGXN`, `MIMRGXO` in `MB_IOSUBS.A`). `src`

**The "valid range" `$2000`–`$3FFF` is a doc claim, not a firmware check.**
The firmware never bounds-checks the 16-bit address. The *only* address logic
in the whole receive path is a high-byte re-map: when the address high byte is
`$20`–`$3F` it is replaced with the NVRAM base byte (`SB #$20` + `AD #>NVRAM`,
`MB_IOSUBS.A:407-418`), which is an **identity on the shipped long board**
(`NVRAM = $2000`, §1.1) and would map `$20xx`–`$3Fxx` onto `$40xx`–`$5Fxx` on
the un-shipped short board. Any other 16-bit address is read from or written
to *verbatim* — there is **no clamping and no rejection** — and writes outside
`$20xx`–`$3Fxx` additionally skip the Setup-memory checksum recalc (that flag
is set only for the remapped range, `:407-418`; §4.1.3). `src`

The manual names `$2000`–`$3FFF` the only safe region ("the only safe region;
writes trigger checksum recalculation") and warns "do not write or read outside
the Setup memory — unknown locations can crash the device": `$0000`–`$1FFF`
operational memory / I/O, `$4000`–`$9FFF` undefined and revision-dependent,
`$A000`–`$FFFF` read-only EPROMs (doc §6.4 address table). The app must clamp
its *own* addresses to `$2000`–`$3FFF`; the device will not do it for you.
`doc` (+`src` for the no-check statement)

**Hex example** — read 4 bytes at `$2F00` (top page of the region), device
MP2 = `$32`:

`F0 07 32 4D 06 02 0F 00 00 00 00 00 04 F7`

Address `$2F00` → nibbles `02 0F 00 00` (high byte first, MSB first within the
byte); count `4` → `00 00 00 04`. The reply echoes those 8 nibbles in the
Write frame (§4.1.2): `F0 07 32 4D 05 02 0F 00 00 00 00 00 04 … 8 data bytes …
F7`. Note the round trip: the echoed address is the *post-re-map* address —
identical here on the long board, but `$201F` on a short board would come back
as `$401F`.

### 4.2.3 Limits — maximum message size, receive buffers, gap timeout, Ack timing

**Maximum message size.** The count field is 16 bits, so a single Read or
Write can name **1–65,535 bytes** of data. The firmware performs **no
maximum-count check** — any 1–`$FFFF` value is accepted, `0` skips the data —
so "any continuous run of 1–65,535 bytes in one message" (doc §6.4) is a pure
consequence of the field width. `src`+`doc` Wire sizes: a Write of N bytes is
14 + 2N bytes (§4.1.3) — 5 header + 8 address/count + 2N data + 1 EOX — and a
Read of N bytes elicits a reply of the same 14 + 2N bytes (Write-framed,
§4.1.2) — at N = 65,535 that is 131,084 bytes in one SysEx. The whole-region
8192-byte transfer is 16,398 bytes each way (Write and Read reply) — far
inside that ceiling, so *size* is never the binding limit; the practical
bounds are the two below.

**Receive buffers.** All received MIDI — every SysEx data byte included — is
queued in a **32-byte ring, `MDIQ0`** (`MIDIBORD.A:296`), which the firmware
**never checks for full**: "NOTE THAT THE MIDI IN QUEUES ARE NOT CHECKED FOR
FULL" (`MB_IOSUBS.A:695`) — a full ring silently clobbers the oldest bytes;
the comment calls any shortcut there "A DISASTER" and notes `MDIQ0`
"SHOULDN'T GET VERY FULL SINCE ITS CONTENT GETS TRANSMISSION PRIORITY AT THE
END OF A 1.5MS SCAN CYCLE" (`:695-697`). The other queues: 4-byte real-time
`MDIQ1`, 128-byte MIDI-out `MDOQ` (a full `MDOQ` makes `MDOBYT` *wait*,
`MB_IOSUBS.A:51-65` — the only flow control in the system), and the
220-byte MIDISCOPE capture queue (`MIDIBORD.A:295-298`).

Why the 32-byte ring never bounds a message: the main scan loop drains
`MDIQ0` every 1.5 ms (`MB_PLAY.A:3-26`), and **while a SysEx is in flight the
merge loop drains continuously** — it processes queued bytes back-to-back and
pauses for a scan sync only when the ring is *empty*
(`MB_IOSUBS.A:289-315`). The ring absorbs jitter between drains; **there is
no whole-message receive buffer anywhere** — a SysEx is acted on byte-by-byte
as it arrives (stored on a load, echoed on a merge, §4.1.4). So a single
65,535-byte SysEx is legal *as long as the bytes keep flowing*; the hard
limits are the 30 s gap timeout and the clobber-on-full above. `src`

**Gap timeout.** (The §4.1.1 receive gate; it bounds bulk transfers the same
way.) `MAXWAIT = 30` s (v3.01; v3.0 was 5) ticks once per 1.5 ms scan while
the SysEx queue is empty (`MB_IOSUBS.A:289-306`; `MIDIBORD.A:274`); on expiry
the device displays "Sy Ec  t IME" (`MB_DISPSUBS.A:498`) and re-initializes
its receiver — a half-received message simply ends, with no Ack, no checksum
recalc, no load verdict. The damage model of a mid-message death: a gap
mid-Write leaves the already-stored bytes under a *stale* region checksum
(recalc runs only on EOX, §4.1.3); a gap mid-load leaves partial new bytes
under a now-wrong stored checksum, which the next power-up reports as error
06 / bad checksum (§3) and refuses to boot cleanly until restored. Both
failures are silent to the host until the missing Ack / failed read-back
exposes them. `src`

**Ack timing.** A completed Write whose address touched `$20xx`–`$3Fxx`
triggers the whole-region checksum recalc (`NVRCKSG`, all 8114 bytes,
`MB_MISCSUBS.A:514-532`) and *then* the 6-byte Ack (`HDRACK`,
`MB_SENDSUBS.A:442`); writes elsewhere Ack immediately. The manual measures
the Setup-write Ack at **~0.2 s** (doc §6.4). The `src` mechanism is the same
order of magnitude: the recalc is one rotate-and-add per byte through
`ADDCKSM` (`MB_MATHSUBS.A:782-793`), about 40 6502 cycles per byte, over the
entire 8114-byte region regardless of the write's size. Two consequences:
the ~0.2 s cost is
**per Write *message***, not per byte (one 8192-byte Write pays it once;
eight 1024-byte Writes pay it eight times), and it is spent on the *device*
after the host's last byte — the host should budget for it when polling for
the Ack. `doc`+`src`

### 4.2.4 Recommended default write chunk size (tune at gate G2)

§4.2.3 shows the firmware forces no chunking: a single full-region 8192-byte
Write is legal (16-bit count; no receive-side size bound). Chunking is a
*reliability* choice, and the evidence weighs it thus:

| Evidence | Consequence for chunk size |
| --- | --- |
| a partial Write (gap timeout, host stall, clobbered 32-byte ring) leaves the stored bytes under a *stale* region checksum — recalc runs only on EOX (§4.1.3, §4.2.3) | the inconsistent window after a failed message ≈ the chunk size; smaller chunks leave less to re-verify and are cheaper to recover |
| the 30 s byte-gap timeout (v3.01, `src`) kills a message only if the host produces *zero* bytes for 30 s mid-stream, so hit probability ∝ stream duration | a 512-byte chunk is ~33 ms of stream at full MIDI rate vs ~530 ms for the whole region — a random 30 s stall (suspended tab, asleep USB-MIDI bridge) strikes a chunked write ~16× less often |
| every Write touching `$20xx`–`$3Fxx` pays the ~0.2 s whole-region Ack, independent of size (doc) | the price of chunking: 16 chunks ≈ 3.2 s of Ack time for a full-region save, vs 0.2 s un-chunked — bounded either way |
| the app's safety net is Ack + read-back verify (§4.1.5); Reads are device-paced (~85% of baud, §4.1.2) | verifying a 512-byte chunk is a 1038-byte reply — tens of ms of device time; the whole region could instead be verified in one 8192-byte Read (one ~0.6 s reply, one parse) since the device paces its own output |

**Recommendation: 512 bytes per Write message** — a 1038-byte SysEx
(14 framing + 1024 nibbles), 16 messages for the whole 8192-byte region.
Rationale: the worst-case stale window is 6.25% of the region; every chunk
completes in ~33 ms at full rate, so no realistic WebMIDI pacing can leave it
mid-stream for 30 s; and the per-message overhead stays ~3.2 s of Ack time
plus ~16 KB of read-back per full-region save. The value is deliberately *not*
derived from the 32-byte input ring — §4.2.3's continuous drain makes that
ring a jitter absorber, not a message cap; it is a corruption-window +
pacing-robustness choice. The step defers this value, so **tune at gate G2**
on real hardware (measured Ack latencies, observed WebMIDI pacing, any
clobber evidence): 256/1024/whole-region are all firmware-legal, and the app
should expose chunk size as a setting.

**Acceptance (step 10).** The bulk dump has a layout table and a hex example
in both directions (§4.2.1), including the receive verdict table and the one
new discrepancy found (doc §6.4's "06 err" load display vs the `"CH SM    bAd"`
panel string — logged above, corrected in `docs/editing-capabilities.md`
§6.4). The full addressing rules — 16-bit address + count, the
`$2000`–`$3FFF` safe range as a doc claim, no clamping, MSB-first nibble
packing — are concentrated in §4.2.2; the limits (1–65,535-byte single
message, 32-byte unchecked input ring, no whole-message buffer, 30 s gap
timeout, ~0.2 s Setup-write Ack) are in §4.2.3; the recommended chunk size
(512 bytes) cites its evidence in §4.2.4 and is flagged for hardware tuning at
gate G2, per the step. Every fact is tagged `src`/`doc` against commit
`2989d47` or doc §6.4.

### Hardware verification review, 2026-12-23

The saved verification failed at Setup P1 sample 21 before any passing
observations. The source-derived byte position and encoding remain unchanged.
The run did not verify restoration or MP1/MP2 samples. See the
[report review](hardware-verification/README.md) for recovery and follow-up.
No new `hw` evidence is established by this run.

### Replacement hardware storage review, 2026-12-23

The [replacement report](hardware-verification/README.md) records `hw`
evidence for sampled scratch-record byte persistence in main-bank Setup 99,
Instrument 89, MIDI list 9 and arp list 10, plus MP1 and MP2 stored bytes.
The report lists each parameter and sample. All scratch and full-image
restorations passed. The fixed arp marker was present during probes and was
not independently varied.

This evidence supports storage and read-back of the diagnostic's expected
bytes. Panel meanings, runtime behavior, auxiliary banks and production
editor encodings retain their existing source or documentation evidence.
The earlier failed run remains unconfirmed at the wire level.
