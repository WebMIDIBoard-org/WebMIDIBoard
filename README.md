# WebMIDIBoard

WebMIDIBoard is a free, open source editor for the Kurzweil MIDIBoard that runs entirely in your web browser. It reads and writes your unit's settings over MIDI System Exclusive (SysEx) messages, sent through a standard USB-MIDI interface.

It supports the Kurzweil MIDIBoard running **software v3.0**.

## Quick start

WebMIDIBoard is a website, not a program: there is nothing to install.

1. Open <https://seanrutsch.github.io/WebMIDIBoard/> in a current **Chrome** or **Edge** (any Chromium-based browser), or **Firefox**. You must open the site from this exact HTTPS address — WebMIDI SysEx does not work from any other origin.
2. When the browser shows its MIDI permission prompt — the page asking for access to your MIDI devices, including system-exclusive (SysEx) messages — choose **Allow** (or OK) to grant access; the browser then remembers the decision for this site.

If the site can never see your unit, the capability probe at <https://seanrutsch.github.io/WebMIDIBoard/check.html> shows what your browser and origin permit and is the first place to look.

## Connect your MIDIBoard

Connect a standard 5-pin DIN MIDI cable in each direction:

- **MIDI interface OUT → MIDIBoard MIDI IN**
- **MIDIBoard MIDI OUT → MIDI interface IN**

You can leave the unit's physical **Memory Protect** switch ON for read-only use; it does not stop the app from reading the unit.

## Safety

WebMIDIBoard treats the unit's memory as precious and follows two rules:

- **Back up before any write.** Take a full backup of the unit's memory before allowing the app to write anything to it.
- **v2.x dumps are refused.** Full memory dumps taken from a unit running v2.x firmware are detected and will not be written back to the unit; there is deliberately no cross-version import.
