import { describe, expect, it } from 'vitest';
import { decodeDeviceMemory } from '../src/codec/memory';
import { INSTRUMENT_DESCRIPTORS } from '../src/schema/instrument-b';
import { destinationLabel } from '../src/schema/destination';
import { DraftRegistry } from '../src/ui/drafts';
import {
  INSTRUMENT_GROUPS,
  buildInstrumentPickerOptions,
  instrumentDraftKey,
  instrumentDraftIsDirty,
  affectedInstrumentSetups,
  firstUnreferencedInstrument,
  instrumentParameterErrors,
  instrumentPickerBounds,
  prepareInstrumentSave,
  updateInstrumentParameter,
} from '../src/ui/instrument-editor';
import { CHECKSUM_OFFSET, NVRAM_SIZE } from '../src/sysex/checksum';

function imageVector(): Uint8Array {
  const image = new Uint8Array(NVRAM_SIZE);
  image.set(Array.from({ length: 30 }, (_, index) => index), 0);
  image.set([99, 64], 30);
  for (let index = 0; index < 99; index++)
    image[32 + index * 18 + 17] = 1;
  image[32] = 1;
  image[44] = 0x80;
  for (let index = 0; index < 89; index++) {
    image[2414 + index * 32 + 4] = 1;
    image[5262 + index * 32 + 4] = 1;
  }
  image.set([0x4b, 0x4d, 0x53, 0x49], 8110);
  image[CHECKSUM_OFFSET] = 0x03;
  image[CHECKSUM_OFFSET + 1] = 0x47;
  return image;
}

describe('Instrument editor', () => {
  it('provides bounded banked picker options', () => {
    expect(instrumentPickerBounds('main')).toEqual({ bank: 'main', min: 1, max: 89 });
    expect(instrumentPickerBounds('aux')).toEqual({ bank: 'aux', min: 1, max: 89 });
    expect(buildInstrumentPickerOptions('main')).toHaveLength(89);
    expect(buildInstrumentPickerOptions('aux')[88]).toEqual({ value: 89, label: 'Aux 89' });
    expect(() => instrumentDraftKey('main', 90)).toThrow(RangeError);
  });

  it('covers all 48 descriptors exactly once across the three groups', () => {
    const ids = INSTRUMENT_GROUPS.flatMap(group => [...group.ids]);
    expect(ids).toHaveLength(48);
    expect(new Set(ids).size).toBe(48);
    expect(ids.sort()).toEqual(INSTRUMENT_DESCRIPTORS.map(descriptor => descriptor.id).sort());
  });

  it('labels logical destinations and stores P12 through P44 values verbatim', () => {
    const memory = decodeDeviceMemory(imageVector());
    const instrument = memory.instruments[0]!;
    expect(updateInstrumentParameter(instrument, 'P12', 123).params.P12).toBe(123);
    expect(updateInstrumentParameter(instrument, 'P22', 128).params.P22).toBe(128);
    expect(destinationLabel(8, 'continuous')).toBe('MIDI CC 7 · Data entry');
    expect(destinationLabel(128, 'discrete')).toBe('Sequencer Stop');
  });

  it('retains per-Instrument drafts across selection switches and validates field ranges', () => {
    const memory = decodeDeviceMemory(imageVector());
    const instrument = memory.instruments[0]!;
    const changed = updateInstrumentParameter(instrument, 'P2', 20);
    expect(instrumentDraftIsDirty(instrument, changed)).toBe(true);
    expect(instrumentDraftIsDirty(instrument, instrument)).toBe(false);
    expect(() => updateInstrumentParameter(instrument, 'P47', 0)).toThrow(RangeError);

    const intermediate = updateInstrumentParameter(instrument, 'P5', 1);
    expect(instrumentParameterErrors(intermediate).length).toBeGreaterThan(0);
    const complete = updateInstrumentParameter(intermediate, 'P6', 1);
    expect(instrumentParameterErrors(complete)).toEqual([]);

    const registry = new DraftRegistry<typeof instrument>();
    registry.register('main:1', 'Main 1', instrument);
    registry.update('main:1', changed);
    registry.register('main:2', 'Main 2', memory.instruments[1]!);
    expect(registry.get('main:1')?.current.params.P2).toBe(20);
    expect(registry.get('main:2')?.current.params.P2).toBe(memory.instruments[1]?.params.P2);
  });

  it('prepares a same-slot Instrument save without changing another slot', () => {
    const image = imageVector();
    const memory = decodeDeviceMemory(image);
    const changed = updateInstrumentParameter(memory.instruments[0]!, 'P2', 64);
    const output = prepareInstrumentSave(image, changed);
    const saved = decodeDeviceMemory(output).instruments.find(instrument =>
      instrument.bank === 'main' && instrument.number === 1);
    expect(saved?.params.P2).toBe(64);
    expect(decodeDeviceMemory(output).instruments[1]?.params.P2)
      .toBe(memory.instruments[1]?.params.P2);
  });

  it('finds affected Setups and chooses the first unreferenced number for a clone', () => {
    const memory = decodeDeviceMemory(imageVector());
    const setups = memory.setups.map((setup, index) => {
      if (index !== 0) return setup;
      const items = [...setup.items] as unknown as (typeof setup.items)[number][];
      items[0] = { kind: 'instrument', bank: 'main', number: 1 };
      return { ...setup, items: items as unknown as typeof setup.items };
    });
    const withReference = { ...memory, setups };
    expect(affectedInstrumentSetups(withReference, 'main', 1)).toEqual([1]);
    expect(firstUnreferencedInstrument(withReference, 'main', 1)).toBe(2);
    const changed = updateInstrumentParameter(memory.instruments[0]!, 'P2', 64);
    const clone = { ...changed, number: 2 };
    const output = prepareInstrumentSave(imageVector(), clone);
    const saved = decodeDeviceMemory(output);
    expect(saved.instruments.find(item => item.bank === 'main' && item.number === 1)?.params.P2)
      .toBe(memory.instruments[0]?.params.P2);
    expect(saved.instruments.find(item => item.bank === 'main' && item.number === 2)?.params.P2).toBe(64);
  });

  it('commits an overwritten Instrument so later renders see a clean draft', () => {
    const instrument = decodeDeviceMemory(imageVector()).instruments[0]!;
    const registry = new DraftRegistry<typeof instrument>();
    registry.register('main:1', 'Main 1', instrument);
    const saved = updateInstrumentParameter(instrument, 'P2', instrument.params.P2 === 64 ? 63 : 64);
    registry.update('main:1', saved);
    expect(registry.isDirty('main:1')).toBe(true);

    registry.commit('main:1', saved);

    expect(registry.isDirty('main:1')).toBe(false);
    expect(registry.get('main:1')?.original).toEqual(saved);
    expect(registry.get('main:1')?.current).toEqual(saved);
  });
});
