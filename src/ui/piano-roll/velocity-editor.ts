// Inline velocity editor: a text box over the note bar and a vertical slider beside it.
// It is a grid item in the roll, so CSS alone positions it (no element.style).
import { h } from '../components/dom';
import { clampMidiVelocity, levelToMidi, midiToLevel } from './arp-engine';

export interface VelocityEditorOptions {
  readonly name: string;
  readonly row: number;
  readonly col: number;
  readonly level: number;
  /** The value changed but is not committed: repaint the note bar. */
  readonly onPreview: (level: number) => void;
  /** Called once. `level` is null when the edit was cancelled. */
  readonly onClose: (level: number | null, byKeyboard: boolean) => void;
}

export interface VelocityEditor {
  readonly element: HTMLElement;
  level(): number;
  focus(): void;
  close(commit: boolean, byKeyboard?: boolean): void;
}

export function createVelocityEditor(options: VelocityEditorOptions): VelocityEditor {
  const initial = levelToMidi(options.level);
  let value = initial;
  let closed = false;
  const label = `Velocity of ${options.name}, slot ${options.col}`;
  const text = h('input', {
    type: 'text', class: 'pianoroll-velocity-input', inputmode: 'numeric', maxlength: '3',
    autocomplete: 'off', 'aria-label': label,
  });
  const range = h('input', {
    type: 'range', class: 'pianoroll-velocity-slider', min: '1', max: '127', step: '1', 'aria-label': `${label} slider`,
  });
  const element = h('div', {
    class: 'pianoroll-velocity', 'data-row': String(options.row), 'data-col': String(options.col),
  }, text, h('div', { class: 'pianoroll-velocity-pop' }, range));
  text.value = range.value = String(initial);
  // The track's filled part is picked by CSS from this attribute.
  const fill = (): void => { range.dataset.fill = String(value); };
  fill();

  const show = (): void => {
    fill();
    const level = midiToLevel(value);
    text.dataset.vel = String(level);
    options.onPreview(level);
  };

  const outside = (event: Event): void => {
    if (!element.contains(event.target as Node)) close(true);
  };

  function close(commit: boolean, byKeyboard = false): void {
    if (closed) return;
    closed = true;
    document.removeEventListener('pointerdown', outside, true);
    element.remove();
    options.onClose(commit ? midiToLevel(value) : null, byKeyboard);
  }

  text.addEventListener('input', () => {
    const digits = text.value.replace(/\D/g, '');
    if (digits !== text.value) text.value = digits;
    // An empty box keeps the last value until something is typed.
    if (!digits) return;
    value = clampMidiVelocity(Number(digits));
    if (Number(digits) > 127) text.value = String(value);
    range.value = String(value);
    show();
  });
  text.addEventListener('change', () => { text.value = String(value); });
  range.addEventListener('input', () => {
    value = clampMidiVelocity(Number(range.value));
    text.value = String(value);
    show();
  });
  element.addEventListener('keydown', event => {
    // Keys typed here must not move the roll cursor or close the dialog.
    event.stopPropagation();
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    close(event.key === 'Enter', true);
  });
  element.addEventListener('focusout', event => {
    const next = event.relatedTarget as Node | null;
    if (next && !element.contains(next)) close(true);
  });
  document.addEventListener('pointerdown', outside, true);
  text.dataset.vel = String(options.level);

  return {
    element,
    level: () => midiToLevel(value),
    focus() { text.focus(); text.select(); },
    close,
  };
}
