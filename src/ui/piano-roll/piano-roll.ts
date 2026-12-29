// CSS piano roll adapted from Piano-roll by Yukulélé (GPL-3.0-or-later).
// https://github.com/yukulele/piano-roll commit 5a23730312123d6595d2249df03071bd1b7a3b76
// Modified 2026 for WebMIDIBoard: rewritten renderer that positions notes with data attributes
// and CSS rules (no element.style), no drag or resize, keyboard entry added.
// See third-party/piano-roll/.
import { noteName } from '../components/labels';
import { h } from '../components/dom';
import type { RollNote } from './arp-engine';

export interface PianoRoll {
  readonly element: HTMLElement;
  setNotes(notes: readonly RollNote[]): void;
  /** Scroll so the notes (or middle C) are vertically centred. Call once the roll is visible. */
  centre(): void;
}

export interface PianoRollOptions {
  readonly label: string;
  readonly columns: 16 | 64;
  /** Editing callbacks; omit for a read-only preview. */
  readonly onToggle?: (pitch: number, time: number) => void;
  readonly onRemoveLast?: () => void;
}

const ROWS = 127; // MIDI 0–126, bottom to top, matching the upstream key gradients

export function createPianoRoll(options: PianoRollOptions): PianoRoll {
  const notes = h('div', { class: 'pianoroll-notes' });
  const cursor = h('div', { class: 'pianoroll-cursor', hidden: '' });
  const page = h('div', { class: 'pianoroll-roll-page', 'data-cols': String(options.columns) },
    h('div', { class: 'pianoroll-roll-keys' }), h('div', { class: 'pianoroll-roll-time' }), notes);
  const viewport = h('div', { class: 'pianoroll-viewport', tabindex: '0', role: 'group', 'aria-label': options.label },
    h('div', { class: 'pianoroll-page' },
      h('div', { class: 'pianoroll-keyboard', 'aria-hidden': 'true' }),
      h('div', { class: 'pianoroll-roll-viewport' }, page)));
  const element = h('figure', { class: 'pianoroll' }, viewport);
  let current: readonly RollNote[] = [];
  let pitch = 60;

  const draw = (): void => {
    notes.replaceChildren(...current.map(note => h('div', {
      class: 'pianoroll-note',
      'data-row': String(ROWS - note.pitch),
      'data-col': String(note.time + 1),
    }, noteName(note.pitch))), cursor);
  };

  const scrollToPitch = (target: number): void => {
    const rowHeight = viewport.scrollHeight / ROWS;
    viewport.scrollTop = (ROWS - target - 0.5) * rowHeight - viewport.clientHeight / 2;
  };

  if (options.onToggle) {
    element.dataset.editable = 'true';
    page.addEventListener('click', event => {
      const box = page.getBoundingClientRect();
      const row = Math.floor((event.clientY - box.top) / (box.height / ROWS));
      const col = Math.floor((event.clientX - box.left) / (box.width / options.columns));
      options.onToggle!(ROWS - 1 - row, col);
    });
    const showCursor = (): void => {
      cursor.hidden = false;
      cursor.dataset.row = String(ROWS - pitch);
      viewport.setAttribute('aria-label', `${options.label}. Cursor on ${noteName(pitch)}.`);
    };
    viewport.addEventListener('focus', showCursor);
    viewport.addEventListener('blur', () => { cursor.hidden = true; });
    viewport.addEventListener('keydown', event => {
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        pitch = Math.max(21, Math.min(108, pitch + (event.key === 'ArrowUp' ? 1 : -1)));
        showCursor();
        scrollToPitch(pitch);
      } else if (event.key === 'Enter' || event.key === ' ') options.onToggle!(pitch, current.length);
      else if (event.key === 'Backspace') options.onRemoveLast?.();
      else return;
      event.preventDefault();
    });
  }

  return {
    element,
    setNotes(next) { current = next; draw(); },
    centre() {
      const pitches = current.map(n => n.pitch);
      scrollToPitch(pitches.length ? (Math.min(...pitches) + Math.max(...pitches)) / 2 : 60);
    },
  };
}
