# WebMIDIBoard

WebMIDIBoard is a free, open source editor for the Kurzweil MIDIBoard that runs entirely in your web browser. It reads and writes your unit's settings over MIDI System Exclusive (SysEx) messages, sent through a standard USB-MIDI interface.

It supports the Kurzweil MIDIBoard running **software v3.0**.

## Quick start

WebMIDIBoard is a website, not a program: there is nothing to install.

1. Open <https://webmidiboard-org.github.io/WebMIDIBoard/> in a current **Chrome** or **Edge** (any Chromium-based browser), or **Firefox**. You must open the site from this exact HTTPS address — WebMIDI SysEx does not work from any other origin.
2. When the browser shows its MIDI permission prompt — the page asking for access to your MIDI devices, including system-exclusive (SysEx) messages — choose **Allow** (or OK) to grant access; the browser then remembers the decision for this site.

## Connect your MIDIBoard

Connect a standard 5-pin DIN MIDI cable in each direction:

- **MIDI interface OUT → MIDIBoard MIDI IN**
- **MIDIBoard MIDI OUT → MIDI interface IN**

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

For a read-only check and instructions for saving a backup, see the
[hardware capture guide](docs/hardware-validation.md).

## Privacy

Everything runs locally in your browser. The page makes no network requests of its own and sends no data anywhere — your unit's settings travel only over the MIDI cable, between your browser and the MIDIBoard. The production build enforces this with a strict Content Security Policy that forbids the page from connecting to any network origin.

## Status

WebMIDIBoard is in early development. The site is live and the project's foundation is in place — the build toolchain, the GitHub Pages deployment, production-build validation, and a device memory layout documented from the Kurzweil's own firmware source — but the editor itself is still under construction: the deployed page is a read-only capture tool — it can connect to a MIDIBoard, read the unit's 8192-byte Setup memory, save the read as a file (raw bytes, SysEx bulk dump, or session log), and optionally check that repeated reads agree — but it cannot edit anything yet. The [Quick start](#quick-start) above describes the experience as those features land.

Please report problems and request features in the [issue tracker](https://github.com/WebMIDIBoard-org/WebMIDIBoard/issues).

## Building from source

WebMIDIBoard is open source. To build it, run the tests, or contribute, see [CONTRIBUTING.md](CONTRIBUTING.md).

If you are an AI/LLM coding agent working in this repository, read [AGENTS.md](AGENTS.md) first and follow it for all changes.

## Security

Please report security issues using the guidelines in [SECURITY.md](SECURITY.md) rather than opening a public issue.

## License

WebMIDIBoard is licensed under the GNU General Public License v3.0 — see [LICENSE](LICENSE).
