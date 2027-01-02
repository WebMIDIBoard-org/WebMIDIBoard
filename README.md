# WebMIDIBoard

WebMIDIBoard is a free, open source editor for the Kurzweil MIDIBoard that runs entirely in your web browser. It communicates with your unit over MIDI System Exclusive (SysEx) messages, sent through a standard USB-MIDI interface.

It supports the Kurzweil MIDIBoard running **software v3.0**.

## Quick start

WebMIDIBoard is a website, not a program: there is nothing to install.

1. Open <https://webmidiboard-org.github.io/WebMIDIBoard/> in a current **Chrome** or **Edge** (any Chromium-based browser), or **Firefox**. You must open the site from this exact HTTPS address — WebMIDI SysEx does not work from any other origin.
2. When the browser shows its MIDI permission prompt — the page asking for access to your MIDI devices, including system-exclusive (SysEx) messages — choose **Allow** (or OK) to grant access; the browser then remembers the decision for this site.

## Connect your MIDIBoard

Connect a standard 5-pin DIN MIDI cable in each direction:

- **MIDI interface OUT → MIDIBoard MIDI IN**
- **MIDIBoard MIDI OUT → MIDI interface IN**

When connecting, choose the MIDI input and output ports and the SysEx Unit ID.
Leave **Any unit (wildcard)** selected to connect as before, or select a
specific ID (`$01`–`$7F`) to choose one MIDIBoard when multiple units share the
same MIDI path. The app remembers the unit ID with the port choices for this
site. Because `$00` is the wildcard, a board configured as `$00` cannot be
uniquely targeted; assign it a nonzero ID to distinguish it from other units.
The header stays on **Connect** while the app is requesting access or probing;
it shows **Disconnect** after a MIDIBoard confirms its connection. When an
offline image is open, the status reads **Offline memory image** and
**Disconnect** closes that image. If a MIDIBoard was already connected, that
connection remains active.

You can leave the unit's physical **Memory Protect** switch ON for read-only use; it does not stop the app from reading the unit.

## Safety

WebMIDIBoard treats the unit's memory as precious and follows two rules:

- **Back up before any write.** Take a full backup of the unit's memory before allowing the app to write anything to it.
- **v2.x dumps are refused.** Full memory dumps taken from a unit running v2.x firmware are detected and will not be written back to the unit; there is deliberately no cross-version import.

## Browser support

WebMIDIBoard needs the [Web MIDI API](https://developer.mozilla.org/en-US/docs/Web/API/Web_MIDI_API) running in a secure (HTTPS) context, so:

- **Chromium-based browsers** (Chrome, Edge, and others) — supported on desktop.
- **Firefox** — supported on desktop.
- **Safari** — not supported; Safari does not implement Web MIDI at all.

Open the app from the HTTPS site address in the [Quick start](#quick-start), not from a downloaded copy or any local file.

For read checks, backup instructions, and automated hardware verification, see the
[hardware capture guide](docs/hardware-validation.md).
The capture page can save a raw `.bin`, SysEx `.syx`, or versioned `.json`
memory backup; `.bin` remains the format used by guarded diagnostic recovery.
The Import card on Import/Export recognizes a full image by dropping or choosing
it, offers the device or the offline editor as its destination, and keeps it
separate from the live device read. Before a restore, the app reads and validates the unit twice,
requires the pre-restore `.bin` to be saved, and requires explicit confirmation.
Interrupted restores can be recovered by rollback or retry from the saved
pre-restore backup and restore target; live hardware writes remain separate
from automated mock/fake tests.

To edit without a connected MIDIBoard, import a saved `.bin`, `.syx` or `.json`
image and choose **Open imported image in editor**. To create a starter template,
open the **Connect** dropdown and choose **Create new memory image**. The
template gives every Setup a
reference to Main Instrument 1 and starts all list slots as empty MIDI lists;
offline list editors can create Arpeggiator Note Lists in other slots. Offline
saves and undo/redo change only the in-memory editor image. Use **Full backup** in the Export card to keep it. To restore it to a unit, choose **Use current editor
image for restore** and follow the same fresh-backup and confirmation steps.
The generated starter is synthetic, has SysEx unit ID 0 (Master MP2), and has
not been verified on hardware. Set its Master unit ID to match the target unit
before restoring.

## Privacy

Everything runs locally in your browser. The page makes no network requests of its own and sends no data anywhere — your unit's settings travel only over the MIDI cable, between your browser and the MIDIBoard. The production build enforces this with a strict Content Security Policy that forbids the page from connecting to any network origin.

## Status

WebMIDIBoard is in early development. The current site provides memory capture
and offline editing for saved or newly created memory images, along with a
[Hardware verification page](https://webmidiboard-org.github.io/WebMIDIBoard/#/diagnostics).
The diagnostic tests sampled record and global master values, including the
SysEx unit ID, and downloads a per-test report. It requires a saved backup
and provides guarded master recovery after an interruption. Each report and
recovery receipt has a unique filename. See the
[report guide](docs/hardware-verification/README.md) for reviewing a specific run.
Verification reads the full image in 256-byte chunks to reduce exposure to short replies.
Pending recovery is isolated to the selected MIDI port pair and saved unit ID;
use that same connection and backup to complete recovery.
Physical verification of the full editor is pending.
The editor defines Setup, Instrument, Master and list models with schema-based range validation. Setup validation also checks item relationships and split ordering.
Editor saves write immediately by default. Turn off **Write immediately**
to stage saved edits in the current session, then press **Write changes** to apply
them together. **Undo** and **Redo** step through editor saves; immediate undo and
redo use the guarded write path. Staged changes must be written or explicitly
discarded before refreshing the device or starting restore/verification work.
On the **Master Parameters** page, **Save changes** and **Discard changes**
apply to both global parameters and bin banks.
History dropdown entries identify the category, target, and changed parameters
without showing their values, such as `Setup | Setup 1 | Attack velocity slider`,
`Instrument | Instrument 5 | Velocity map`, or
`Master Parameters | SysEx Unit ID`. Mixed imports keep a stable category and
record order.
The Setup and Instrument editors provide banked draft editing. Instrument saves
use the guarded write path; saving to a new unreferenced number is recommended,
and overwriting an Instrument lists the Setups it will affect before confirmation.
Setups can also be saved to a new number that is not assigned to a Bin bank;
the target is confirmed before it is overwritten.
The Master editor previews which incoming Program Change channel selects Setups
and which Setup a Program Change selects, and saves the receive channel and SysEx
unit ID through the guarded write path. Changing the unit ID requires confirmation
and a full-image preflight and verification before re-probing (a deferred ID
change takes effect after a power-cycle, turning MIDI IN merge on, and refreshing).
If the preflight detects other live-memory changes, use **Refresh from device**
on the Import/Export page; Master Refresh reads only the Master record. If an ID-change
write fails, a pre-change recovery image is retained for download.
Master and Bin bank save, discard, and refresh actions are grouped in the
Master Parameters page header.
The Import/Export page downloads full-memory `.bin`, `.syx` and `.json`
backups; Master, Setup, Instrument, MIDI List and Arpeggiator Note List records
as `.syx`; and Arpeggiator Note Lists as Standard MIDI `.mid` files. Records of different types can be ticked and exported in one file, and Setups
can be exported with their assigned Instruments. Record imports offer original or
recommended destinations (Setups with no assigned items and Instruments not
referenced by any Setup), with per-record destination controls. Oversized MIDI
Lists and Arpeggiator lists can be truncated, edited in a dialog, or rejected.
Imported records can be merged into an open offline image or prepared as a full device write, which still requires a fresh pre-restore backup and explicit
confirmation before any hardware write.

Setup item edits use the current stored items while retaining only parameter
changes made in the draft. Master and bin editors warn when their stored data
changes under a draft, and record Refresh is disabled while device changes are
staged. In offline images, creating a different list type confirms before
replacing the slot; Save as new number also warns if the target has unsaved
draft edits.

The bin editor shows the three banks of ten bins with Setup pickers (1–99).
The Master Parameters page's shared **Save changes** action writes both global
parameter and bin-bank drafts through their guarded write paths; **Discard
changes** restores both to the values last read from the unit.

The Lists page switches between MIDI Lists, edited as a byte and value table,
and Arpeggiator Note Lists, edited on a piano roll with a pop-up slot editor.
The active bank and list selectors and edit actions are in the page header.
Save as new number copies the current draft to the first unreferenced list of
the same type in the selected bank, with confirmation before overwriting it.
Click an empty cell to add a note. Click a note to open its velocity editor
immediately; a second press on the velocity text box within 400 ms deletes the
note. The slider keeps a blue filled section and grey-green remainder, including
on hover and press. Hovering previews placement without a note name; column
edges show a solid yellow insertion marker and shift later notes. The grid
retains its original 40-pixel columns, and note labels switch to white for the
darkest velocity shades.
The Setups page shows the keyboard splits on an 88-key display enlarged by 20%,
with a draggable handle for each split point; white-key note labels sit below
the black keys for readability. Split points accept MIDI numbers or note names
such as `60`, `C4`, or `Db4`.
The read-only Setup, Instrument, and List browsers use concise column headings;
click any cell in a row to select that record.
Setup, Instrument, Master, and list record codecs support offline encoding and decoding. Setup encoding rejects reversed splits, duplicate items and missing Instruments.
Full-memory codecs preserve the original snapshot's untouched bytes and regenerate its checksum; `DeviceSession.decoded` exposes a separate decoded view without changing `DeviceSession.raw`.
After an initial full read, refreshing an individual Setup, Instrument, Master,
MIDI List, or Arpeggiator Note List reads only that record. Saving those records
checks the selected record, writes only changed bytes, and verifies the writes
with record-sized reads; Master saves that change the unit ID and broad image
operations retain full-image preflight and verification.

Please report problems and request features in the [issue tracker](https://github.com/WebMIDIBoard-org/WebMIDIBoard/issues).

## Building from source

WebMIDIBoard is open source. To build it, run the tests, or contribute, see [CONTRIBUTING.md](CONTRIBUTING.md).

If you are an AI/LLM coding agent working in this repository, read [AGENTS.md](AGENTS.md) first and follow it for all changes.

## Security

Please report security issues using the guidelines in [SECURITY.md](SECURITY.md) rather than opening a public issue.

## License

WebMIDIBoard is licensed under the GNU General Public License v3.0 — see [LICENSE](LICENSE).
