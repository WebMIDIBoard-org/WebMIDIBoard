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
import { MASTER_DESCRIPTORS } from '../src/schema/master-list';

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

  it('preserves dirty drafts when re-registered and replaces clean drafts', () => {
    const registry = new DraftRegistry<{ P1: number }>();
    registry.register('setup:1', 'Original setup label', { P1: 48 });
    registry.update('setup:1', { P1: 60 });
    registry.register('setup:1', 'Updated setup label', { P1: 72 });
    expect(registry.get('setup:1')).toEqual({
      id: 'setup:1',
      label: 'Updated setup label',
      original: { P1: 48 },
      current: { P1: 60 },
    });

    registry.discard('setup:1');
    registry.register('setup:1', 'Reloaded setup', { P1: 72 });
    expect(registry.get('setup:1')).toEqual({
      id: 'setup:1',
      label: 'Reloaded setup',
      original: { P1: 72 },
      current: { P1: 72 },
    });
  });

  it('clears drafts when the editor switches workspaces', () => {
    const registry = new DraftRegistry<{ P1: number }>();
    registry.register('setup:1', 'Setup 1', { P1: 48 });
    registry.update('setup:1', { P1: 60 });

    registry.clear();

    expect(registry.get('setup:1')).toBeUndefined();
    expect(registry.dirtyDrafts()).toEqual([]);
  });

  it('clones and compares nested draft values', () => {
    const original = cloneDraftValue({ params: { P1: 48 }, bytes: new Uint8Array([1, 2]) });
    expect(draftValuesEqual(original, { params: { P1: 48 }, bytes: new Uint8Array([1, 2]) })).toBe(true);
    original.params.P1 = 49;
    expect(draftValuesEqual(original, { params: { P1: 48 }, bytes: new Uint8Array([1, 2]) })).toBe(false);
  });

  it('compares Map and Set contents independent of order and uses labels in guard messages', () => {
    const map = new Map<unknown, unknown>([['a', 1], ['b', { value: 2 }]]);
    expect(draftValuesEqual(map, new Map<unknown, unknown>([['b', { value: 2 }], ['a', 1]]))).toBe(true);
    expect(draftValuesEqual(map, new Map<unknown, unknown>([['a', 3], ['b', { value: 2 }]]))).toBe(false);

    const set = new Set([{ value: 1 }, { value: 2 }]);
    expect(draftValuesEqual(set, cloneDraftValue(set))).toBe(true);
    expect(draftValuesEqual(set, new Set([{ value: 1 }, { value: 3 }]))).toBe(false);

    const registry = new DraftRegistry<{ P1: number }>();
    registry.register('setup:1', 'Setup 1', { P1: 48 });
    registry.update('setup:1', { P1: 60 });
    const decision = decideDraftNavigation(registry);
    expect(decision.dirtyDraftIds).toEqual(['setup:1']);
    expect(decision.message).toContain('Setup 1');
    expect(decision.message).not.toContain('setup:1');
  });
});

describe('schema-driven forms', () => {
  it('keeps numeric ranges available alongside labelled options', () => {
    const tempo = descriptorToControl(findDescriptor(SETUP_DESCRIPTORS, 'P26'));
    expect(tempo.kind).toBe('number-or-select');
    expect(tempo.options).toHaveLength(14);
    expect(tempo.numericRanges).toEqual([{ min: 40, max: 999 }]);
    expect(validateControlValue(findDescriptor(SETUP_DESCRIPTORS, 'P26'), 120).valid).toBe(true);

    const channel = descriptorToControl(MASTER_DESCRIPTORS[0]);
    expect(channel.kind).toBe('number');
    expect(channel.numericRanges).toEqual([{ min: 0, max: 16 }, { min: 99, max: 99 }]);
    expect(channel).not.toHaveProperty('min');
    expect(channel).not.toHaveProperty('max');

    const split = descriptorToControl(findDescriptor(SETUP_DESCRIPTORS, 'P1'));
    expect(split).toMatchObject({ kind: 'number', min: 21, max: 108 });
    const latch = descriptorToControl(findDescriptor(SETUP_DESCRIPTORS, 'P21'));
    expect(latch.kind).toBe('select');
  });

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
