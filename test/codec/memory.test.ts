import { describe, expect, it } from 'vitest';
import {
  createNewDeviceMemoryImage,
  decodeDeviceMemory,
  encodeDeviceMemory,
  replaceDeviceMemoryList,
} from '../../src/codec/memory';
import type { DeviceMemory } from '../../src/model/models';
import { CHECKSUM_OFFSET, NVRAM_SIZE, nvrsumMatches } from '../../src/sysex/checksum';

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

describe('full memory codec', () => {
  it('creates a checksum-valid starter image with editable empty list slots', () => {
    const image = createNewDeviceMemoryImage();
    const memory = decodeDeviceMemory(image);

    expect(nvrsumMatches(image)).toBe(true);
    expect(Array.from(image.subarray(8110, 8114))).toEqual([0x4b, 0x4d, 0x53, 0x49]);
    expect(memory.setups).toHaveLength(99);
    expect(memory.instruments).toHaveLength(178);
    expect(memory.lists).toHaveLength(20);
    expect(memory.setups[0]?.items[0]).toEqual({
      kind: 'instrument',
      bank: 'main',
      number: 1,
    });
    expect(memory.lists.every(list => list.kind === 'midi')).toBe(true);

    const arp = replaceDeviceMemoryList(image, {
      kind: 'arp',
      bank: 'main',
      number: 90,
      params: {
        P1: 0, P2: 99, P3: 0, P4: 0, P5: 0, P6: 0, P7: 0, P8: 0, P9: 0,
        P10: 0, P11: 0, P12: 0, P13: 0, P14: 0, P15: 0, P16: 0, P17: 0, P18: 0,
        P19: 0,
        'P20.high': 0, 'P20.low': 0, 'P21.high': 0, 'P21.low': 0,
        'P22.high': 0, 'P22.low': 0, 'P23.high': 0, 'P23.low': 0,
        'P24.high': 0, 'P24.low': 0, 'P25.high': 0, 'P25.low': 0,
        'P26.high': 0, 'P26.low': 0, 'P27.high': 0, 'P27.low': 0,
      },
    });
    expect(decodeDeviceMemory(arp).lists[0]?.kind).toBe('arp');
    expect(nvrsumMatches(arp)).toBe(true);
    expect(image).not.toEqual(arp);
  });

  it('decodes an independent image vector and round-trips untouched bytes', () => {
    const image = imageVector();
    const before = new Uint8Array(image);
    const memory = decodeDeviceMemory(image);

    expect(memory.master.params.MP1).toBe(99);
    expect(memory.master.params.MP2).toBe(64);
    expect(Object.is(memory.setups[0].params.P25, -0)).toBe(true);
    expect(memory.setups).toHaveLength(99);
    expect(memory.instruments).toHaveLength(178);
    expect(memory.lists).toHaveLength(20);
    expect(memory.binBanks.map(bank => bank.setups)).toEqual([
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      [11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
      [21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    ]);
    expect(encodeDeviceMemory(memory, image)).toEqual(before);
    expect(image).toEqual(before);
  });

  it('applies bin and record edits, preserves other bytes, and regenerates NVRCSUM', () => {
    const image = imageVector();
    const memory = decodeDeviceMemory(image);
    const edited: DeviceMemory = {
      ...memory,
      setups: memory.setups.map(setup => setup.number === 1
        ? { ...setup, params: { ...setup.params, P1: 21, P2: 48 } }
        : setup),
      binBanks: memory.binBanks.map(bank => bank.number === 1
        ? { ...bank, setups: [99, ...bank.setups.slice(1)] }
        : bank),
    };

    const output = encodeDeviceMemory(edited, image);
    const expected = new Uint8Array(image);
    expected[0] = 98;
    expected[41] = 27;
    expected[CHECKSUM_OFFSET] = 0xb7;
    expected[CHECKSUM_OFFSET + 1] = 0x82;

    expect(output).toEqual(expected);
    expect(nvrsumMatches(output)).toBe(true);
    expect(image).toEqual(imageVector());
  });

  it('decodes and preserves wheel-mode bits while editing a full-memory image', () => {
    const image = imageVector();
    const instrumentOffset = 2414;
    image[instrumentOffset + 6] = 0x99;
    image[instrumentOffset + 7] = 0xc0;
    image[instrumentOffset + 8] = 0x80;
    image[CHECKSUM_OFFSET] = 0x26;
    image[CHECKSUM_OFFSET + 1] = 0x67;

    const memory = decodeDeviceMemory(image);
    const instrument = memory.instruments[0];
    expect(instrument.params.P5).toBe(2);
    expect(instrument.params.P6).toBe(2);
    expect(instrument.params.P14).toBe(25);
    expect(instrument.params.P16).toBe(64);

    const edited: DeviceMemory = {
      ...memory,
      instruments: memory.instruments.map(item => item.number === 1 && item.bank === 'main'
        ? { ...item, params: { ...item.params, P2: 5 } }
        : item),
    };
    const output = encodeDeviceMemory(edited, image);

    expect(output[instrumentOffset + 1]).toBe(5);
    expect(Array.from(output.subarray(instrumentOffset + 6, instrumentOffset + 9)))
      .toEqual([0x99, 0xc0, 0x80]);
    expect(output[CHECKSUM_OFFSET]).toBe(0x3a);
    expect(output[CHECKSUM_OFFSET + 1]).toBe(0x67);
    expect(nvrsumMatches(output)).toBe(true);
  });

  it('rejects invalid image lengths and checksum mismatches', () => {
    const image = imageVector();
    const memory = decodeDeviceMemory(image);
    expect(() => decodeDeviceMemory(image.subarray(1))).toThrow(/exactly 8192 bytes/);
    expect(() => encodeDeviceMemory(memory, image.subarray(1))).toThrow(/exactly 8192 bytes/);

    image[100] ^= 0x01;
    expect(() => decodeDeviceMemory(image)).toThrow(/NVRCSUM checksum mismatch/);
    expect(() => encodeDeviceMemory(memory, image)).toThrow(/NVRCSUM checksum mismatch/);
  });
});
