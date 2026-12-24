import { describe, expect, it } from 'vitest';
import {
  DraftRegistry,
  cloneDraftValue,
  decideDraftNavigation,
  draftValuesEqual,
} from '../src/ui/drafts';
import {
  descriptorToControl,
  destinationFamilyForDescriptor,
  formErrorDisplay,
  logicalDestinationLabel,
  validateControlValue,
} from '../src/ui/forms';
import { findDescriptor, readValue, writeValue } from '../src/schema/descriptor';
import { destinationLabel } from '../src/schema/destination';
import { SETUP_DESCRIPTORS } from '../src/schema/setup';
import { INSTRUMENT_DESCRIPTORS } from '../src/schema/instrument-b';

describe('draft registry', () => {
  it('tracks commit, discard and navigation guard decisions', () => {
    const registry = new DraftRegistry<{ P1: number }>();
    registry.register('setup:1', 'Setup 1', { P1: 48 });
    registry.update('setup:1', { P1: 60 });
    expect(registry.isDirty('setup:1')).toBe(true);
    expect(decideDraftNavigation(registry, 'Backup').allowed).toBe(false);

    registry.commit('setup:1');
    expect(registry.isDirty('setup:1')).toBe(false);
    registry.update('setup:1', { P1: 61 });
    registry.discard('setup:1');
    expect(registry.get('setup:1')?.current).toEqual({ P1: 60 });
    expect(decideDraftNavigation(registry).allowed).toBe(true);
  });

  it('clones and compares nested draft values', () => {
    const original = cloneDraftValue({ params: { P1: 48 }, bytes: new Uint8Array([1, 2]) });
    expect(draftValuesEqual(original, { params: { P1: 48 }, bytes: new Uint8Array([1, 2]) })).toBe(true);
    original.params.P1 = 49;
    expect(draftValuesEqual(original, { params: { P1: 48 }, bytes: new Uint8Array([1, 2]) })).toBe(false);
  });
});

describe('schema-driven forms', () => {
  it('uses stored bytes for every destination option', () => {
    for (const descriptor of INSTRUMENT_DESCRIPTORS.filter(field =>
      field.destinationFamily !== undefined)) {
      const family = descriptor.destinationFamily!;
      const max = family === 'continuous' ? 125 : 128;
      const control = descriptorToControl(descriptor);
      expect(control.options.map(option => option.value)).toEqual(
        Array.from({ length: max + 1 }, (_, value) => value),
      );
      for (const option of control.options) {
        expect(validateControlValue(descriptor, option.value).valid).toBe(true);
        const record = new Uint8Array(40);
        writeValue(record, descriptor, option.value);
        const stored = readValue(record, descriptor);
        expect(destinationLabel(stored, family)).toBe(option.label);
      }
    }

    const slider = descriptorToControl(findDescriptor(INSTRUMENT_DESCRIPTORS, 'P17'));
    expect(slider.options.find(option => option.label === 'MIDI CC 1 · Modulation')?.value).toBe(2);
  });

  it('declares a destination family on every instrument destination descriptor', () => {
    for (const descriptor of INSTRUMENT_DESCRIPTORS.filter(field =>
      field.label.toLowerCase().includes('destination'))) {
      expect(descriptor.destinationFamily).toBeDefined();
      expect(descriptor.transform.range.max).toBe(
        descriptor.destinationFamily === 'continuous' ? 125 : 128,
      );
    }
  });

  it('maps labelled descriptors to number or select controls', () => {
    const split = descriptorToControl(findDescriptor(SETUP_DESCRIPTORS, 'P1'));
    expect(split).toMatchObject({ id: 'P1', label: 'Left split point', kind: 'number', min: 21, max: 108 });

    const region = descriptorToControl(findDescriptor(SETUP_DESCRIPTORS, 'P20'));
    expect(region.kind).toBe('select');
    expect(region.options[0]).toEqual({ value: 0, label: 'Entire keyboard off' });
  });

  it('uses logical destination display values and inline errors', () => {
    const button = findDescriptor(INSTRUMENT_DESCRIPTORS, 'P22');
    expect(destinationFamilyForDescriptor(button)).toBe('discrete');
    expect(logicalDestinationLabel(7, 'discrete')).toContain('MIDI CC 6');
    expect(logicalDestinationLabel(122, 'discrete')).toBe('Pitch bend');

    const split = findDescriptor(SETUP_DESCRIPTORS, 'P1');
    expect(formErrorDisplay('P1', validateControlValue(split, 20))).toMatchObject({
      id: 'P1-error',
      role: 'alert',
    });
    expect(validateControlValue(split, 48).valid).toBe(true);
  });
});
