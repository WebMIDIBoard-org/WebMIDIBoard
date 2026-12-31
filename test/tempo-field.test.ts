// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findDescriptor } from '../src/schema/descriptor';
import { SETUP_DESCRIPTORS } from '../src/schema/setup';
import { tempoField } from '../src/ui/components/fields';

const descriptor = findDescriptor(SETUP_DESCRIPTORS, 'P26');

function mount() {
  const onChange = vi.fn();
  const field = tempoField(descriptor, 'setup', onChange);
  document.body.append(field.element);
  return { field, onChange, root: field.element };
}

function select(root: HTMLElement, id: string): HTMLSelectElement {
  return root.querySelector<HTMLSelectElement>(`#${id}`)!;
}

const optionLabels = (control: HTMLSelectElement): string[] =>
  [...control.options].map(option => option.label);

const row = (root: HTMLElement, controlId: string): HTMLElement =>
  root.querySelector(`#${controlId}`)!.closest('.field') as HTMLElement;

const change = (control: HTMLSelectElement, value: number | string): void => {
  control.value = String(value);
  control.dispatchEvent(new Event('change'));
};

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('tempoField', () => {
  it('offers the three source modes', () => {
    const { root } = mount();
    expect(optionLabels(select(root, 'setup-tempo-source'))).toEqual([
      'Front panel source', 'External source (cpb)', 'Fixed rate (bpm)',
    ]);
  });

  it('syncs a front panel value to the front sub select and hides the others', () => {
    const { field } = mount();
    field.set(2);
    const source = select(field.element, 'setup-tempo-source');
    const front = select(field.element, 'setup-tempo-front');
    const frontRow = row(field.element, 'setup-tempo-front');
    const bpmRow = row(field.element, 'setup-tempo-bpm');
    expect(source.value).toBe('0');
    expect(frontRow.hidden).toBe(false);
    expect(front.value).toBe('2');
    expect(optionLabels(front)).toEqual(['Slider A', 'Slider B', 'Control pedal 1', 'Control pedal 2']);
    expect(row(field.element, 'setup-tempo-cpb').hidden).toBe(true);
    expect(bpmRow.hidden).toBe(true);
  });

  it('syncs external values to the cpb select with the exact issue labels', () => {
    const { field } = mount();
    field.set(7);
    const source = select(field.element, 'setup-tempo-source');
    const cpb = select(field.element, 'setup-tempo-cpb');
    const bpmRow = row(field.element, 'setup-tempo-bpm');
    expect(source.value).toBe('1');
    expect(row(field.element, 'setup-tempo-front').hidden).toBe(true);
    expect(row(field.element, 'setup-tempo-cpb').hidden).toBe(false);
    expect(cpb.value).toBe('7');
    expect(optionLabels(cpb)).toEqual([
      '96 cpb', '48 cpb', '24 cpb (1/4 notes)', '12 cpb (1/8 notes)', '8 cpb (1/8 triplets)',
      '6 cpb (1/16 notes)', '4 cpb (1/16 triplets)', '3 cpb (1/32 notes)', '2 cpb (1/32 triplets)',
      '1 cpb (MIDI click sync)',
    ]);
    expect(bpmRow.hidden).toBe(true);
  });

  it('syncs fixed rates to the bpm entry and shows the tap button', () => {
    const { field } = mount();
    field.set(120);
    const source = select(field.element, 'setup-tempo-source');
    const number = field.element.querySelector<HTMLInputElement>('#setup-tempo-bpm')!;
    const bpmRow = number.closest('.field') as HTMLElement;
    expect(source.value).toBe('2');
    expect(row(field.element, 'setup-tempo-front').hidden).toBe(true);
    expect(row(field.element, 'setup-tempo-cpb').hidden).toBe(true);
    expect(bpmRow.hidden).toBe(false);
    expect(number.value).toBe('120');
    expect(bpmRow.querySelector('.tap-tempo')).not.toBeNull();
    expect(number.min).toBe('40');
    expect(number.max).toBe('999');
  });

  it('switching to fixed rate starts at the fixed default', () => {
    const { field, onChange } = mount();
    field.set(7);
    change(select(field.element, 'setup-tempo-source'), 2);
    expect(onChange).toHaveBeenCalledWith(120);
  });

  it('switching from fixed to front panel starts at the front default', () => {
    const { field, onChange } = mount();
    field.set(120);
    change(select(field.element, 'setup-tempo-source'), 0);
    expect(onChange).toHaveBeenCalledWith(1);
  });

  it('switching between 1–4 and 5–14 modes uses the mode default', () => {
    const { field, onChange } = mount();
    field.set(7);
    change(select(field.element, 'setup-tempo-source'), 0);
    expect(onChange).toHaveBeenLastCalledWith(1);
    onChange.mockClear();
    change(select(field.element, 'setup-tempo-source'), 1);
    expect(onChange).toHaveBeenLastCalledWith(7);
  });

  it('sub selects report their chosen values', () => {
    const { field, onChange } = mount();
    field.set(1);
    change(select(field.element, 'setup-tempo-front'), 4);
    expect(onChange).toHaveBeenCalledWith(4);
    onChange.mockClear();
    field.set(14);
    change(select(field.element, 'setup-tempo-cpb'), 14);
    expect(onChange).toHaveBeenCalledWith(14);
  });

  it('snaps typed and slider bpm entries to stored tempo values', () => {
    const { field, onChange } = mount();
    field.set(120);
    const number = field.element.querySelector<HTMLInputElement>('#setup-tempo-bpm')!;
    const slider = field.element.querySelector<HTMLInputElement>('input[type="range"]')!;
    for (const [value, expected] of [[121, 122], [253, 255], [505, 510], [999, 999]]) {
      number.value = String(value);
      number.dispatchEvent(new Event('change'));
      expect(onChange).toHaveBeenLastCalledWith(expected);
      slider.value = String(value);
      slider.dispatchEvent(new Event('change'));
      expect(onChange).toHaveBeenLastCalledWith(expected);
    }

    number.value = '5000';
    number.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(999);
  });

  it('resets the tap sequence after BPM and source changes', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { field, onChange } = mount();
    const tap = field.element.querySelector<HTMLButtonElement>('.tap-tempo')!;
    const number = field.element.querySelector<HTMLInputElement>('#setup-tempo-bpm')!;
    const slider = field.element.querySelector<HTMLInputElement>('input[type="range"]')!;

    tap.click();
    now = 500;
    tap.click();
    expect(onChange).toHaveBeenLastCalledWith(120);
    number.value = '253';
    number.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(255);
    onChange.mockClear();
    now = 1000;
    tap.click();
    expect(onChange).not.toHaveBeenCalled();

    now = 1500;
    tap.click();
    now = 2000;
    tap.click();
    slider.value = '121';
    slider.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(122);
    onChange.mockClear();
    now = 2500;
    tap.click();
    expect(onChange).not.toHaveBeenCalled();

    now = 3000;
    tap.click();
    now = 3500;
    tap.click();
    change(select(field.element, 'setup-tempo-source'), 0);
    expect(onChange).toHaveBeenLastCalledWith(1);
    onChange.mockClear();
    now = 4000;
    tap.click();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('disables every control at once', () => {
    const { field } = mount();
    field.set(1);
    field.setDisabled(true);
    for (const control of field.element.querySelectorAll('select, input, button')) {
      expect((control as HTMLInputElement).disabled).toBe(true);
    }
  });
});
