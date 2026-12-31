// CSS piano roll adapted from Piano-roll by Yukulélé (GPL-3.0-or-later).
// https://github.com/yukulele/piano-roll commit 5a23730312123d6595d2249df03071bd1b7a3b76
// Modified 2026 for WebMIDIBoard: rewritten renderer that positions notes with data attributes
// and CSS rules (no element.style), no drag or resize, keyboard entry, key names, slot numbers and velocity
// editing added.
// See third-party/piano-roll/.
import { noteName } from '../components/labels';
import { h } from '../components/dom';
import { levelToMidi } from './arp-engine';
import type { RollNote } from './arp-engine';
import { createVelocityEditor } from './velocity-editor';
import type { VelocityEditor } from './velocity-editor';

export interface PianoRoll {
  readonly element: HTMLElement;
  setNotes(notes: readonly RollNote[]): void;
  /** Scroll so the notes (or middle C) are vertically centred. Call once the roll is visible. */
  centre(): void;
  /** Commit any velocity edit or pending removal. Call when the roll is being closed. */
  finish(): void;
}

export interface PianoRollOptions {
  readonly label: string;
  readonly columns: 16 | 64;
  /** Show a slot number above each column. */
  readonly numbered?: boolean;
  /** Editing callbacks; omit for a read-only preview. */
  readonly onToggle?: (pitch: number, time: number) => void;
  readonly onRemoveLast?: () => void;
  readonly onVelocity?: (time: number, level: number) => void;
}

// A0 to C8, bottom to top. positions.css and --key-low in piano-roll.css match these.
const LOW = 21;
const HIGH = 108;
const ROWS = HIGH - LOW + 1;
/** Rows this close to an end cannot centre the velocity slider on the note. */
const EDGE_ROWS = 5;
/** A click on a note waits this long, so that a double-click can edit it instead. */
export const REMOVE_DELAY_MS = 400;

/** One label per key. positions.css centres each on its note's grid row. */
function keyNames(): HTMLElement[] {
  return Array.from({ length: ROWS }, (_, i) => {
    const midi = LOW + i;
    const name = noteName(midi);
    return h('span', {
      class: 'pianoroll-key-name',
      'data-octave': String(Math.floor(midi / 12)),
      'data-pc': String(midi % 12),
      'data-key': name.includes('#') ? 'black' : 'white',
    }, name);
  });
}

export function createPianoRoll(options: PianoRollOptions): PianoRoll {
  const notes = h('div', { class: 'pianoroll-notes' });
  const cursor = h('div', { class: 'pianoroll-cursor', hidden: '' });
  const page = h('div', { class: 'pianoroll-roll-page', 'data-cols': String(options.columns) },
    h('div', { class: 'pianoroll-roll-keys' }), h('div', { class: 'pianoroll-roll-time' }), notes);
  const rollViewport = h('div', { class: 'pianoroll-roll-viewport' }, page);
  const viewport = h('div', { class: 'pianoroll-viewport', tabindex: '0', role: 'group', 'aria-label': options.label },
    h('div', { class: 'pianoroll-page' },
      h('div', { class: 'pianoroll-keyboard', 'aria-hidden': 'true' }, ...keyNames()),
      rollViewport));
  const element = h('figure', { class: 'pianoroll' }, viewport);
  const headings: HTMLElement[] = [];
  let current: readonly RollNote[] = [];
  let pitch = 60;
  /** Note picked with the left and right arrows, for velocity editing. */
  let selected: number | null = null;
  let editor: VelocityEditor | null = null;
  let editing: RollNote | null = null;
  let removal: { readonly timer: ReturnType<typeof setTimeout>; readonly run: () => void } | null = null;
  let swallowClick = false;

  if (options.numbered) {
    for (let i = 0; i < options.columns; i++) {
      headings.push(h('span', { class: 'pianoroll-head-col', 'data-filled': 'false' }, String(i + 1)));
    }
    const head = h('div', { class: 'pianoroll-head', 'aria-hidden': 'true' },
      h('div', { class: 'pianoroll-head-cols', 'data-cols': String(options.columns) }, ...headings));
    element.dataset.numbered = 'true';
    element.prepend(head);
    // The numbers sit outside the vertical scroller, so follow horizontal scrolling by hand.
    rollViewport.addEventListener('scroll', () => { head.scrollLeft = rollViewport.scrollLeft; });
  }

  const bar = (note: RollNote): HTMLElement => {
    const node = h('div', {
      class: 'pianoroll-note',
      'data-row': String(HIGH - note.pitch + 1),
      'data-col': String(note.time + 1),
    }, noteName(note.pitch));
    if (note.velocity !== undefined) {
      const level = editing?.time === note.time && editor ? editor.level() : note.velocity;
      node.dataset.vel = String(level);
      node.title = `${noteName(note.pitch)}, velocity ${levelToMidi(level)}`;
    }
    return node;
  };

  // Only the bars and cursor are replaced, so an open velocity editor keeps focus.
  const draw = (): void => {
    for (const node of notes.querySelectorAll(':scope > .pianoroll-note')) node.remove();
    notes.prepend(...current.map(bar));
    if (!cursor.isConnected) notes.append(cursor);
    headings.forEach((node, i) => { node.dataset.filled = String(current.some(n => n.time === i)); });
  };

  const scrollToPitch = (target: number): void => {
    const rowHeight = viewport.scrollHeight / ROWS;
    viewport.scrollTop = (HIGH - target + 0.5) * rowHeight - viewport.clientHeight / 2;
  };

  const cancelRemoval = (): void => {
    if (removal) clearTimeout(removal.timer);
    removal = null;
  };
  const flushRemoval = (): void => {
    const run = removal?.run;
    cancelRemoval();
    run?.();
  };

  const openEditor = (time: number): void => {
    const note = current.find(n => n.time === time);
    if (!note || note.velocity === undefined || !options.onVelocity) return;
    editor?.close(true);
    const level = note.velocity;
    const row = HIGH - note.pitch + 1;
    editing = note;
    editor = createVelocityEditor({
      name: noteName(note.pitch),
      row,
      col: time + 1,
      level,
      onPreview: next => {
        const node = notes.querySelector<HTMLElement>(`:scope > .pianoroll-note[data-col='${time + 1}']`);
        if (!node) return;
        node.dataset.vel = String(next);
        node.title = `${noteName(note.pitch)}, velocity ${levelToMidi(next)}`;
      },
      onClose: (next, byKeyboard) => {
        editor = null;
        editing = null;
        if (next !== null && next !== level) options.onVelocity!(time, next);
        else draw();
        if (byKeyboard) viewport.focus();
      },
    });
    // Near the ends of the keyboard a centred slider would be cut off.
    if (row <= EDGE_ROWS) editor.element.dataset.edge = 'top';
    else if (row > ROWS - EDGE_ROWS) editor.element.dataset.edge = 'bottom';
    notes.append(editor.element);
    editor.focus();
    editor.element.querySelector('.pianoroll-velocity-pop')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };

  if (options.onToggle) {
    element.dataset.editable = 'true';
    const noteAt = (target: EventTarget | null): HTMLElement | null =>
      (target as Element).closest<HTMLElement>('.pianoroll-note');

    // A press outside an open editor only commits it; it must not also add or remove a note.
    page.ownerDocument.addEventListener('pointerdown', event => {
      const target = event.target as Node;
      if (!editor || editor.element.contains(target) || !page.contains(target)) return;
      swallowClick = true;
      document.addEventListener('pointerup', () => setTimeout(() => { swallowClick = false; }), { once: true });
    }, true);

    page.addEventListener('click', event => {
      if ((event.target as Element).closest('.pianoroll-velocity')) return;
      if (swallowClick) { swallowClick = false; return; }
      if (event.detail > 1) return; // second half of a double-click
      const node = noteAt(event.target);
      if (node) {
        const time = Number(node.dataset.col) - 1;
        const notePitch = HIGH + 1 - Number(node.dataset.row);
        flushRemoval();
        const run = (): void => {
          if (current.some(n => n.time === time && n.pitch === notePitch)) options.onToggle!(notePitch, time);
        };
        // Without velocity editing there is nothing to wait for.
        if (options.onVelocity) removal = { run, timer: setTimeout(flushRemoval, REMOVE_DELAY_MS) };
        else run();
        return;
      }
      flushRemoval();
      const box = page.getBoundingClientRect();
      const row = Math.floor((event.clientY - box.top) / (box.height / ROWS));
      const col = Math.floor((event.clientX - box.left) / (box.width / options.columns));
      options.onToggle!(HIGH - row, col);
    });

    page.addEventListener('dblclick', event => {
      const node = noteAt(event.target);
      if (!node) return;
      cancelRemoval();
      openEditor(Number(node.dataset.col) - 1);
    });

    const showCursor = (): void => {
      cursor.hidden = false;
      cursor.dataset.row = String(HIGH - pitch + 1);
      if (selected === null) delete cursor.dataset.col;
      else cursor.dataset.col = String(selected + 1);
      const slot = selected === null ? '' : `, note ${selected + 1}`;
      viewport.setAttribute('aria-label', `${options.label}. Cursor on ${noteName(pitch)}${slot}.`);
    };
    viewport.addEventListener('focus', showCursor);
    viewport.addEventListener('blur', () => { cursor.hidden = true; });
    viewport.addEventListener('keydown', event => {
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        selected = null;
        pitch = Math.max(LOW, Math.min(HIGH, pitch + (event.key === 'ArrowUp' ? 1 : -1)));
        showCursor();
        scrollToPitch(pitch);
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (!current.length) return;
        const at = current.findIndex(n => n.time === selected);
        const next = at < 0 ? (event.key === 'ArrowRight' ? 0 : current.length - 1)
          : Math.max(0, Math.min(current.length - 1, at + (event.key === 'ArrowRight' ? 1 : -1)));
        selected = current[next].time;
        pitch = current[next].pitch;
        showCursor();
        scrollToPitch(pitch);
      } else if (event.key === 'Enter' || event.key === ' ') options.onToggle!(pitch, current.length);
      else if (event.key === 'Backspace') options.onRemoveLast?.();
      else if (event.key.toLowerCase() === 'v' && !event.ctrlKey && !event.metaKey && selected !== null) openEditor(selected);
      else return;
      event.preventDefault();
    });
  }

  return {
    element,
    setNotes(next) {
      current = next;
      // Drop the editor if its note was cleared or repitched from elsewhere.
      if (editing && !next.some(n => n.time === editing!.time && n.pitch === editing!.pitch)) editor?.close(false);
      draw();
    },
    centre() {
      const pitches = current.map(n => n.pitch);
      scrollToPitch(pitches.length ? (Math.min(...pitches) + Math.max(...pitches)) / 2 : 60);
    },
    finish() {
      flushRemoval();
      editor?.close(true);
    },
  };
}
