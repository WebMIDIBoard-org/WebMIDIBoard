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
  /** Insert a note at a grid-column edge instead of replacing that slot. */
  readonly onInsert?: (pitch: number, time: number) => void;
  readonly onRemoveLast?: () => void;
  readonly onVelocity?: (time: number, level: number) => void;
}

// A0 to C8, bottom to top. positions.css and --key-low in piano-roll.css match these.
const LOW = 21;
const HIGH = 108;
const ROWS = HIGH - LOW + 1;
/** Rows this close to an end cannot centre the velocity slider on the note. */
const EDGE_ROWS = 5;
/** A click on a note waits this long so a double-click can delete it instead. */
export const DOUBLE_CLICK_DELAY_MS = 400;
const EDGE_HOVER_PX = 4;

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
  const preview = h('div', { class: 'pianoroll-preview', hidden: '', 'aria-hidden': 'true' });
  const page = h('div', { class: 'pianoroll-roll-page', 'data-cols': String(options.columns) },
    h('div', { class: 'pianoroll-roll-keys' }), h('div', { class: 'pianoroll-roll-time' }), notes);
  const rollViewport = h('div', { class: 'pianoroll-roll-viewport' }, page);
  const viewport = h('div', { class: 'pianoroll-viewport', tabindex: '0', role: 'group', 'aria-label': options.label },
    h('div', { class: 'pianoroll-page' },
      h('div', { class: 'pianoroll-keyboard', 'aria-hidden': 'true' }, ...keyNames()),
      rollViewport));
  const element = h('figure', { class: 'pianoroll' }, viewport);
  notes.append(cursor, preview);
  const headings: HTMLElement[] = [];
  let current: readonly RollNote[] = [];
  let pitch = 60;
  /** Note picked with the left and right arrows, for velocity editing. */
  let selected: number | null = null;
  let editor: VelocityEditor | null = null;
  let editing: RollNote | null = null;
  let pendingClick: { readonly timer: ReturnType<typeof setTimeout>; readonly run: () => void } | null = null;
  let swallowClick = false;
  let pointer: { readonly x: number; readonly y: number } | null = null;

  interface GridTarget {
    readonly pitch: number;
    readonly row: number;
    readonly time: number;
    readonly edge?: 'left' | 'right';
  }

  const gridTarget = (clientX: number, clientY: number): GridTarget | null => {
    const box = page.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    const x = clientX - box.left;
    const y = clientY - box.top;
    if (x < 0 || x > box.width || y < 0 || y >= box.height) return null;
    const row = Math.min(ROWS - 1, Math.floor(y / (box.height / ROWS)));
    const pitchAtRow = HIGH - row;
    const columnWidth = box.width / options.columns;
    const column = Math.min(options.columns - 1, Math.floor(x / columnWidth));
    const edgeIndex = Math.round(x / columnWidth);
    if (options.onInsert && edgeIndex <= options.columns &&
      Math.abs(x - edgeIndex * columnWidth) <= EDGE_HOVER_PX) {
      return {
        pitch: pitchAtRow,
        row,
        time: Math.min(edgeIndex, current.length),
        edge: edgeIndex === options.columns ? 'right' : 'left',
      };
    }
    return { pitch: pitchAtRow, row, time: column };
  };

  const hidePreview = (): void => {
    pointer = null;
    preview.hidden = true;
    delete preview.dataset.insertEdge;
  };

  const updatePreview = (target: GridTarget | null): void => {
    if (!target || (target.edge && current.length >= options.columns) ||
      (!target.edge && current.some(note => note.pitch === target.pitch && note.time === target.time))) {
      preview.hidden = true;
      delete preview.dataset.insertEdge;
      return;
    }
    const displayTime = target.edge ? target.time : Math.min(target.time, current.length, options.columns - 1);
    preview.hidden = false;
    preview.dataset.row = String(target.row + 1);
    preview.dataset.col = String(displayTime + 1);
    preview.dataset.vel = '9';
    preview.textContent = noteName(target.pitch);
    if (target.edge) preview.dataset.insertEdge = target.edge;
    else delete preview.dataset.insertEdge;
  };

  const refreshPreview = (): void => {
    if (!pointer) return;
    updatePreview(gridTarget(pointer.x, pointer.y));
  };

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
    refreshPreview();
    headings.forEach((node, i) => { node.dataset.filled = String(current.some(n => n.time === i)); });
  };

  const scrollToPitch = (target: number): void => {
    const rowHeight = viewport.scrollHeight / ROWS;
    viewport.scrollTop = (HIGH - target + 0.5) * rowHeight - viewport.clientHeight / 2;
  };

  const cancelPendingClick = (): void => {
    if (pendingClick) clearTimeout(pendingClick.timer);
    pendingClick = null;
  };
  const flushPendingClick = (): void => {
    const run = pendingClick?.run;
    cancelPendingClick();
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

    page.addEventListener('pointermove', event => {
      pointer = { x: event.clientX, y: event.clientY };
      refreshPreview();
    });
    page.addEventListener('pointerleave', hidePreview);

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
      const target = gridTarget(event.clientX, event.clientY);
      if (target?.edge && event.detail <= 1) {
        cancelPendingClick();
        hidePreview();
        options.onInsert!(target.pitch, target.time);
        return;
      }
      if (event.detail > 1) return;
      const node = noteAt(event.target);
      if (node) {
        const time = Number(node.dataset.col) - 1;
        const notePitch = HIGH + 1 - Number(node.dataset.row);
        flushPendingClick();
        if (options.onVelocity && current.some(n => n.time === time && n.pitch === notePitch)) {
          const run = (): void => openEditor(time);
          pendingClick = { run, timer: setTimeout(flushPendingClick, DOUBLE_CLICK_DELAY_MS) };
        }
        return;
      }
      flushPendingClick();
      if (!target) return;
      hidePreview();
      options.onToggle!(target.pitch, target.time);
    });

    page.addEventListener('dblclick', event => {
      const target = gridTarget(event.clientX, event.clientY);
      if (target?.edge || swallowClick) return;
      const node = noteAt(event.target);
      if (!node) return;
      cancelPendingClick();
      options.onToggle!(HIGH + 1 - Number(node.dataset.row), Number(node.dataset.col) - 1);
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
      flushPendingClick();
      editor?.close(true);
    },
  };
}
