// Parameter controls, built once and updated in place so keyboard focus survives.
import type { Descriptor } from '../../schema/descriptor';
import { descriptorToControl } from '../forms';
import { h, setChoices } from './dom';

export interface Field {
  readonly element: HTMLElement;
  set(value: number): void;
  setDisabled(disabled: boolean): void;
}

export interface FieldOptions {
  readonly label?: string;
  readonly labels?: Readonly<Record<number, string>>;
  /** Extra readout beside a slider, e.g. a note name. */
  readonly format?: (value: number) => string;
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

export function sliderField(id: string, label: string, min: number, max: number,
  onChange: (value: number) => void, format?: (value: number) => string): Field {
  const range = h('input', { type: 'range', class: 'slider', min: String(min), max: String(max), 'aria-label': `${label} slider` });
  const number = h('input', { type: 'number', class: 'input', id, min: String(min), max: String(max) });
  const readout = h('output', { class: 'readout' });
  readout.hidden = !format;
  const show = (value: number): void => { if (format) readout.textContent = format(value); };
  const set = (value: number): void => { range.value = String(value); number.value = String(value); show(value); };
  range.addEventListener('input', () => { number.value = range.value; show(Number(range.value)); });
  range.addEventListener('change', () => onChange(Number(range.value)));
  number.addEventListener('change', () => {
    // Clamp typed entries so an out-of-range value never reaches a draft.
    const value = Math.min(max, Math.max(min, Math.round(Number(number.value) || 0)));
    set(value);
    onChange(value);
  });
  return {
    element: row(id, label, h('span', { class: 'field-control' }, range, number, readout)),
    set, setDisabled: d => { range.disabled = d; number.disabled = d; },
  };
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
  return sliderField(id, label, min, max, onChange, options.format);
}

/** Setup P26: codes 1–14 are tempo sources, 40–999 is a fixed tempo in bpm. */
export function tempoField(descriptor: Descriptor, prefix: string, onChange: (value: number) => void): Field {
  const sources = Object.entries(descriptor.labels ?? {}).map(([v, label]) => ({ value: Number(v), label }));
  const bpm = sliderField(`${prefix}-bpm`, 'Fixed tempo (bpm)', 40, 999, onChange);
  const source = selectField(`${prefix}-${descriptor.id}`, descriptor.label,
    [...sources, { value: 0, label: 'Fixed tempo' }], value => {
      const next = value === 0 ? 120 : value;
      set(next);
      onChange(next);
    });
  const element = h('fieldset', { class: 'field-group' }, source.element, bpm.element);
  function set(value: number): void {
    const fixed = value >= 40;
    source.set(fixed ? 0 : value);
    bpm.element.hidden = !fixed;
    if (fixed) bpm.set(value);
  }
  return { element, set, setDisabled: d => { source.setDisabled(d); bpm.setDisabled(d); } };
}
