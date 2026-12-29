# Piano-roll attribution

WebMIDIBoard adapts the CSS piano roll from
[yukulele/piano-roll](https://github.com/yukulele/piano-roll), commit
`5a23730312123d6595d2249df03071bd1b7a3b76`, Copyright (C) 2021 Yukulélé,
licensed under the GNU General Public License v3.0 or later. The upstream
licence text and copyright notice are in [LICENSE](LICENSE).

Upstream `package.json` declares `ISC`, which differs from its `LICENSE` file.
WebMIDIBoard follows the `LICENSE` file.

## Modifications (2026)

- Ported `src/styles/piano-roll.styl` to plain CSS and replaced colours with
  design tokens (`src/ui/piano-roll/piano-roll.css`).
- Ported the DOM structure of `pianoRollTemplate.pug` and rewrote the renderer
  in `src/ui/piano-roll/piano-roll.ts`. Notes are placed with data attributes.
- Removed dragging, resizing, erasing, zooming and audio. Added keyboard entry.
