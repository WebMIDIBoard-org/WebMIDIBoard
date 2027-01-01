import { describe, expect, it } from 'vitest';
import { decodeDeviceMemory } from '../src/codec/memory';
import type { Setup, SetupItem } from '../src/model/models';
import {
  addSetupItem,
  buildSetupSlotViews,
  deleteSetupItem,
  firstUnreferencedSetup,
  prepareSetupSave,
  setupLeadIndex,
  splitPreview,
  tempoDisplay,
  updateSetupParameter,
} from '../src/ui/setup-editor';
import { CHECKSUM_OFFSET, NVRAM_SIZE } from '../src/sysex/checksum';

function imageVector(): Uint8Array {
  const image = new Uint8Array(NVRAM_SIZE);
  image.set(Array.from({ length: 30 }, (_, index) => index), 0);
  image.set([99, 64], 30);
  for (let index = 0; index < 99; index++)
    image[32 + index * 18 + 17] = 1;
  image[32] = 1;
  image[44] = 0x80;
  for (const offset of [2414, 5262]) {
    for (let index = 0; index < 89; index++)
      image[offset + index * 32 + 4] = 1;
  }
  image.set([0x4b, 0x4d, 0x53, 0x49], 8110);
  image[8116] = 0xa5;
  image[CHECKSUM_OFFSET] = 0x03;
  image[CHECKSUM_OFFSET + 1] = 0x47;
  return image;
}

function setup(): Setup {
  return {
    number: 1,
    items: [
      { kind: 'instrument', bank: 'main', number: 1 },
      null, null, null, null, null, null, null,
    ] as Setup['items'],
    params: {
      P1: 48, P2: 84,
      P10: 0, P11: 0, P12: 0, P13: 0, P14: 0,
      P20: 0, P21: 4, P22: 0, P23: 0, P24: 0,
      P25: 0, P26: 1, P27: 7, P28: 1, P29: 12, P30: 3,
    },
  };
}

describe('Setup editor helpers', () => {
  it('fills the lowest free slot and compacts deletions', () => {
    const current = setup();
    const list: SetupItem = { kind: 'list', bank: 'main', number: 90 };
    const added = addSetupItem(current, list);
    expect(added.errors).toEqual([]);
    expect(added.setup.items[1]).toEqual(list);

    const deleted = deleteSetupItem(added.setup, list);
    expect(deleted.errors).toEqual([]);
    expect(deleted.setup.items).toEqual(current.items);
  });

  it('rejects duplicates, full slots and deleting the last Instrument', () => {
    const current = setup();
    expect(addSetupItem(current, current.items[0]!).errors[0]?.code).toBe('duplicate');

    const full = {
      ...current,
      items: Array.from({ length: 8 }, (_, index) =>
        ({ kind: 'instrument', bank: 'main', number: index + 1 })) as unknown as Setup['items'],
    };
    expect(addSetupItem(full, { kind: 'list', bank: 'main', number: 90 }).errors[0]?.code).toBe('full');
    expect(deleteSetupItem(current, current.items[0]!).errors[0]?.code).toBe('lastInstrument');
  });

  it('marks the Lead Instrument and shared-channel conflicts', () => {
    const current = {
      ...setup(),
      items: [
        { kind: 'instrument', bank: 'main', number: 1 },
        { kind: 'instrument', bank: 'main', number: 2 },
        null, null, null, null, null, null,
      ] as Setup['items'],
    };
    expect(setupLeadIndex(current)).toBe(0);
    const memory = decodeDeviceMemory(imageVector());
    const instruments = memory.instruments.map((instrument, index) =>
      index < 2 ? { ...instrument, params: { ...instrument.params, P1: 1 } } : instrument);
    const conflictMemory = { ...memory, instruments };
    const views = buildSetupSlotViews(current, conflictMemory);
    expect(views[0]?.lead).toBe(true);
    expect(views[0]?.conflict).toBe(true);
    expect(views[1]?.conflict).toBe(true);
  });

  it('renders split regions and rejects reversed split drafts', () => {
    expect(splitPreview(48, 84).map(region => [region.region, region.first, region.last])).toEqual([
      ['Lower', 21, 48],
      ['Middle', 49, 83],
      ['Upper', 84, 108],
    ]);
    // A lower split on A0 still puts A0 in the lower region.
    expect(splitPreview(21, 84)[0]).toMatchObject({ first: 21, last: 21 });
    // Equal splits: the shared key is Upper only.
    expect(splitPreview(48, 48).map(region => region.last)).toEqual([47, 47, 108]);
    expect(splitPreview(84, 48)).toEqual([]);
    expect(() => updateSetupParameter(setup(), 'P1', 20)).toThrow();
  });

  it('displays fixed tempo and prepares a Setup save without unrelated changes', () => {
    expect(tempoDisplay(120)).toBe('120 bpm');
    expect(tempoDisplay(1)).toBe('1 - tempo source');
    const image = imageVector();
    const memory = decodeDeviceMemory(image);
    const changed = updateSetupParameter(memory.setups[0]!, 'P26', 120);
    const output = prepareSetupSave(image, changed);
    expect(decodeDeviceMemory(output).setups[0]!.params.P26).toBe(120);
  });

  it('chooses a Setup number not assigned to a Bin bank', () => {
    const memory = decodeDeviceMemory(imageVector());
    expect(firstUnreferencedSetup(memory, 1)).toBe(31);
    expect(firstUnreferencedSetup(memory, 31)).toBe(32);
  });
});
