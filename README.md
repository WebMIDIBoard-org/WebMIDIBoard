# WebMIDIBoard

WebMIDIBoard is a browser-based WebMIDI editor for the Kurzweil MIDIBoard, built on the [Web MIDI API](https://developer.mozilla.org/en-US/docs/Web/API/Web_MIDI_API).

> **Status: early development.** The repository holds the open source foundation, the development toolchain (Vite + TypeScript + Vitest), and a placeholder entry page; the editor UI and its WebMIDI transport land as the project is built.

## Browser support

The Web MIDI API is supported by Chromium-based browsers (Chrome, Edge) and by Firefox on desktop. Safari does not support it, so use Chromium or Firefox to use or test the app.

## Running locally

You need a recent Node.js (22.12+, 24, or 26+; a current LTS is recommended) and a Chromium or Firefox desktop browser (see [Browser support](#browser-support)).

```sh
npm install    # install the development toolchain (Vite, TypeScript, Vitest — dev-only)
npm run dev    # start the local dev server on localhost
```

Then open the `http://localhost:5173` URL Vite prints, in Chromium or Firefox. The app is local-only and must be served from `localhost` — never open files from `dist/` via `file://` (the Web MIDI API is not available from the file system). To test a production build, run `npm run build` and then `npm run preview`, which serves the built app on `localhost` under its deployment base path. The production build is configured for the GitHub Pages deployment (base path `/WebMIDIBoard/`), and `npm run check:dist` validates that a built `dist/` is ready for it. To reproduce the CI `site` job locally, run `npm run build` and then `node tools/smoke-site.mjs`, which serves the built site under its deployment base path and checks it in headless Chrome (it needs a Chrome/Chromium binary; `CHROME_BIN` points at one).

The editor UI and its WebMIDI transport are landing over time; the app currently serves a placeholder entry.

## Hardware

WebMIDIBoard talks to a Kurzweil MIDIBoard through your MIDI interface over WebMIDI SysEx:

- Wire the MIDI interface to the unit: **interface OUT → unit MIDI IN, unit MIDI OUT → interface IN**.
- Start the app ([Running locally](#running-locally)) and connect the MIDIBoard; when the browser asks, **accept its permission prompt** to grant the page MIDI/SysEx access.
- **Read-only sessions are safe with the unit's physical Memory Protect switch ON.** (Writes are gated by that switch per `docs/editing-capabilities.md` §6.2; the app is designed to verify every write by read-back because a protected write may be silently uncommitted with no wire-visible error.)

Recorded hardware sessions and raw captures land in `docs/hardware-sessions/`.

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for how to get involved.

If you are an AI/LLM coding agent working in this repository, read [AGENTS.md](AGENTS.md) first and follow it for all changes.

## Security

Please report security issues using the guidelines in [SECURITY.md](SECURITY.md) rather than opening a public issue.

## License

WebMIDIBoard is licensed under the GNU General Public License v3.0 — see [LICENSE](LICENSE).
