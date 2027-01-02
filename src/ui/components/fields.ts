// Parameter controls, built once and updated in place so keyboard focus survives.
import type { Descriptor } from '../../schema/descriptor';
import { tempo } from '../../schema/setup';
import { descriptorToControl } from '../forms';
import { createTapTempoButton } from '../tap-tempo';
import { h, setChoices } from './dom';
import { noteName, parseNoteValue } from './labels';

export interface Field {
  readonly element: HTMLElement;
  set(value: number): void;
  setDisabled(disabled: boolean): void;
  reset?(): void;
}

export interface FieldOptions {
  readonly label?: string;
  readonly labels?: Readonly<Record<number, string>>;
  /** Extra readout beside a slider, e.g. a note name. */
  readonly format?: (value: number) => string;
  readonly formatInput?: (value: number) => string;
  readonly parseInput?: (value: string) => number | null;
  /** Include a range slider alongside the numeric input (default true). */
  readonly slider?: boolean;
}

function row(id: string, label: string, control: HTMLElement): HTMLElement {
  return h('p', { class: 'field' }, h('label', { for: id }, label), control);
}

export function toggleField(id: string, label: string, names: readonly [string, string],
  onChange: (value: number) => void): Field {
  const control = h('button', { type: 'button', class: 'toggle', id, role: 'switch', 'aria-checked': 'false' });
  const text = h('span', { class: 'readout', 'aria-hidden': 'true' }, names[0]);
  const set = (value: number): void => {
    control.setAttribute('aria-checked', String(value === 1));
    text.textContent = names[value === 1 ? 1 : 0];
  };
  control.addEventListener('click', () => {
    const next = control.getAttribute('aria-checked') === 'true' ? 0 : 1;
    set(next);
    onChange(next);
  });
  return {
    element: row(id, label, h('span', { class: 'field-control' }, control, text)),
    set, setDisabled: d => { control.disabled = d; },
  };
}

export function selectField(id: string, label: string, choices: readonly { value: number; label: string }[],
  onChange: (value: number) => void): Field {
  const control = h('select', { class: 'select', id });
  setChoices(control, choices);
  control.addEventListener('change', () => onChange(Number(control.value)));
  return {
    element: row(id, label, h('span', { class: 'field-control' }, control)),
    set: v => { control.value = String(v); },
    setDisabled: d => { control.disabled = d; },
  };
}

function numericField(id: string, label: string, min: number, max: number,
  onChange: (value: number) => void, options: {
    format?: (value: number) => string;
    formatInput?: (value: number) => string;
    parseInput?: (value: string) => number | null;
    slider?: boolean;
  } = {}): Field {
  const withSlider = options.slider ?? true;
  const range = withSlider
    ? h('input', { type: 'range', class: 'slider', min: String(min), max: String(max), 'aria-label': `${label} slider` })
    : null;
  const number = h('input', {
    type: options.formatInput ? 'text' : 'number',
    class: options.formatInput ? 'input numeric-entry' : 'input',
    id,
    min: String(min),
    max: String(max),
  });
  const readout = h('output', { class: 'readout' });
  readout.hidden = !options.format;
  const show = (value: number): void => { if (options.format) readout.textContent = options.format(value); };
  let currentValue = min;
  const set = (value: number): void => {
    if (range) range.value = String(value);
    number.value = options.formatInput ? options.formatInput(value) : String(value);
    currentValue = value;
    show(value);
  };
  range?.addEventListener('input', () => {
    const value = Number(range.value);
    number.value = options.formatInput ? options.formatInput(value) : range.value;
    show(value);
  });
  range?.addEventListener('change', () => onChange(Number(range.value)));
  number.addEventListener('change', () => {
    // Clamp typed entries so an out-of-range value never reaches a draft.
    const parsed = options.parseInput
      ? options.parseInput(number.value)
      : Number(number.value) || 0;
    if (parsed === null || !Number.isFinite(parsed)) {
      set(currentValue);
      return;
    }
    const value = Math.min(max, Math.max(min, Math.round(parsed)));
    set(value);
    onChange(value);
  });
  return {
    element: row(id, label, h('span', { class: 'field-control' }, ...(range ? [range] : []), number, readout)),
    set, setDisabled: d => { if (range) range.disabled = d; number.disabled = d; },
  };
}

export function noteField(id: string, label: string, min: number, max: number,
  onChange: (value: number) => void): Field {
  const error = h('span', { id: `${id}-error`, class: 'field-error', role: 'alert' },
    `Enter MIDI ${min}-${max} or a note name from ${noteName(min)} to ${noteName(max)}.`);
  error.hidden = true;
  const input = h('input', { type: 'text', class: 'input', id, inputmode: 'text', autocomplete: 'off',
    'aria-describedby': error.id });
  const element = row(id, label, h('span', { class: 'field-control' }, input));
  element.dataset.inline = 'true';
  element.append(error);

  const clearError = (): void => {
    input.removeAttribute('aria-invalid');
    input.setCustomValidity('');
    error.hidden = true;
  };
  const set = (value: number): void => {
    input.value = String(value);
    clearError();
  };

  input.addEventListener('change', () => {
    const value = parseNoteValue(input.value, min, max);
    if (value === null) {
      input.setAttribute('aria-invalid', 'true');
      input.setCustomValidity(error.textContent ?? 'Invalid note value');
      error.hidden = false;
      return;
    }
    set(value);
    onChange(value);
  });

  return {
    element,
    set,
    setDisabled: disabled => { input.disabled = disabled; },
  };
}

export function sliderField(id: string, label: string, min: number, max: number,
  onChange: (value: number) => void, format?: (value: number) => string,
  parseInput?: (value: string) => number | null): Field {
  return numericField(id, label, min, max, onChange, { format, parseInput, slider: true });
}

/** Pick toggle, select or slider from the schema descriptor. */
export function paramField(descriptor: Descriptor, prefix: string, onChange: (value: number) => void,
  options: FieldOptions = {}): Field {
  const id = `${prefix}-${descriptor.id}`;
  const label = options.label ?? descriptor.label;
  const control = descriptorToControl(descriptor);
  const { min, max } = descriptor.transform.range;
  const labels = options.labels ?? descriptor.labels;
  if (min === 0 && max === 1) return toggleField(id, label, [labels?.[0] ?? 'Off', labels?.[1] ?? 'On'], onChange);
  if (control.destinationFamily) return selectField(id, label, control.options, onChange);
  if (labels) {
    const choices = Object.entries(labels).map(([value, text]) => ({ value: Number(value), label: text }));
    return selectField(id, label, choices, onChange);
  }
  return numericField(id, label, min, max, onChange, {
    format: options.format,
    formatInput: options.formatInput,
    parseInput: options.parseInput,
    slider: options.slider,
  });
}

/**
 * Setup P26 tempo source / rate: a source-mode choice followed by the
 * mode-specific control. Model values: 1–4 front panel source, 5–14 external
 * MIDI clock (cpb), 40–999 fixed rate (bpm).
 */
export function tempoField(descriptor: Descriptor, prefix: string, onChange: (value: number) => void): Field {
  const labels = descriptor.labels ?? {};
  const choices = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => ({ value: from + i, label: labels[from + i] ?? String(from + i) }));

  const frontPanel = { label: 'Front panel source', min: 1, max: 4, default: 1 };
  const external = { label: 'External source (cpb)', min: 5, max: 14, default: 7 };
  const fixed = { label: 'Fixed rate (bpm)', min: 40, max: 999, default: 120 };
  const modes = [frontPanel, external, fixed] as const;

  const snap = (value: number): number => tempo.decode(tempo.encode(value));
  const tap = createTapTempoButton(value => onChange(snap(value)));

  const source = selectField(`${prefix}-tempo-source`, 'Tempo source',
    modes.map((mode, i) => ({ value: i, label: mode.label })), modeId => {
      tap.reset();
      const mode = modes[modeId] ?? frontPanel;
      onChange(mode.default);
    });
  const front = selectField(`${prefix}-tempo-front`, 'Front panel source',
    choices(frontPanel.min, frontPanel.max), onChange);
  const cpb = selectField(`${prefix}-tempo-cpb`, external.label,
    choices(external.min, external.max), onChange);
  const bpm = numericField(`${prefix}-tempo-bpm`, fixed.label, fixed.min, fixed.max, value => {
    tap.reset();
    onChange(snap(value));
  }, { slider: false });
  (bpm.element.querySelector('.field-control') as HTMLElement | null)?.append(tap.button);

  const element = h('fieldset', { class: 'field-group' }, source.element, front.element, cpb.element, bpm.element);

  function set(value: number): void {
    const modeId = value <= frontPanel.max ? 0 : value <= external.max ? 1 : 2;
    source.set(modeId);
    front.element.hidden = modeId !== 0;
    cpb.element.hidden = modeId !== 1;
    bpm.element.hidden = modeId !== 2;
    if (modeId === 0 && value >= frontPanel.min) front.set(value);
    if (modeId === 1 && value >= external.min) cpb.set(value);
    if (modeId === 2) bpm.set(value);
  }

  return {
    element,
    set,
    setDisabled(d) {
      source.setDisabled(d);
      front.setDisabled(d);
      cpb.setDisabled(d);
      bpm.setDisabled(d);
      tap.button.disabled = d;
    },
    reset: tap.reset,
  };
}
