import { describe, expect, it } from 'vitest';
import {
  decodeMaster,
  decodeSetup,
  encodeMaster,
  encodeSetup,
  MASTER_RECORD_LENGTH,
  SETUP_RECORD_LENGTH,
} from '../../src/codec/setup-master';
import type { Master, Setup, SetupSlots } from '../../src/model/models';
import { readValue, writeValue } from '../../src/schema/descriptor';
import { SETUP_DESCRIPTORS } from '../../src/schema/setup';
import { MASTER_DESCRIPTORS } from '../../src/schema/master-list';

function setupParams(): Setup['params'] {
  return {
    P1: 21, P2: 108, P10: 0, P11: 10, P12: 5, P13: 10,
    P14: 0, P20: 7, P21: 4, P22: 4, P23: 7, P24: 1,
    P25: -12, P26: 999, P27: 19, P28: 7, P29: 88, P30: 7,
  };
}

const instrument = { bank: 'main', number: 1, kind: 'instrument' } as const;
const emptySlots: SetupSlots = [instrument, null, null, null, null, null, null, null];

describe('Setup record codec', () => {
  it.each([
    ['reversed splits', { items: emptySlots, params: { ...setupParams(), P1: 84, P2: 48 } }, /params\.P2/],
    ['duplicate items', { items: [instrument, instrument, null, null, null, null, null, null] as SetupSlots,
      params: setupParams() }, /items\.1/],
    ['no instrument', { items: [null, null, null, null, null, null, null, null] as SetupSlots,
      params: setupParams() }, /items: Keep at least one Instrument/],
  ])('rejects %s before encoding', (_, fields, message) => {
    const original = new Uint8Array(18).fill(0x55);
    expect(() => encodeSetup({ number: 1, ...fields }, original)).toThrow(message);
    expect(original).toEqual(new Uint8Array(18).fill(0x55));
  });

  it('rejects malformed record lengths', () => {
    expect(() => decodeSetup(new Uint8Array(17))).toThrow(/exactly 18 bytes/);
    expect(() => encodeSetup({
      number: 1,
      items: emptySlots,
      params: setupParams(),
    }, new Uint8Array(19))).toThrow(/exactly 18 bytes/);
  });

  it('round-trips every Setup parameter and independent item encoding', () => {
    const setup: Setup = {
      number: 99,
      items: [
        { bank: 'main', number: 1, kind: 'instrument' },
        { bank: 'aux', number: 89, kind: 'instrument' },
        { bank: 'main', number: 90, kind: 'list' },
        { bank: 'aux', number: 99, kind: 'list' },
        null, null, null, null,
      ],
      params: setupParams(),
    };
    const record = encodeSetup(setup);
    expect(record).toHaveLength(SETUP_RECORD_LENGTH);
    expect(Array.from(record.slice(0, 8))).toEqual([1, 0xd9, 0x5a, 0xe3, 0, 0, 0, 0]);
    expect(record[8]).toBe(0);
    expect(record[9]).toBe(87);
    expect(record[12]).toBe(0xe0);
    expect(record[13]).toBe(0xfc);
    expect(record[15]).toBe(255);
    expect(record[17]).toBe(88);
    expect(decodeSetup(record, 99)).toEqual(setup);
  });

  it('preserves unrelated and reserved bits while editing fields', () => {
    const original = new Uint8Array(18).fill(0xa5);
    const setup: Setup = {
      number: 1,
      items: emptySlots,
      params: setupParams(),
    };
    const record = encodeSetup(setup, original);
    expect(record[0]).toBe(1);
    expect(record[10]).toBe(0x0a);
    expect(record[11]).toBe(0x5a);
    expect(record[14]).toBe(0xe7);
    expect(record[16]).toBe(0xf3);
  });

  it('round-trips the stored sign of a zero note shift', () => {
    const setup: Setup = {
      number: 1,
      items: emptySlots,
      params: { ...setupParams(), P25: 0 },
    };
    const original = encodeSetup(setup);
    original[12] |= 0x80;
    expect(encodeSetup(decodeSetup(original), original)).toEqual(original);
  });

  it('writes independent storage vectors', () => {
    const setup: Setup = {
      number: 1,
      items: emptySlots,
      params: { ...setupParams(), P1: 21, P2: 48, P25: 12, P26: 100 },
    };
    const record = new Uint8Array(18).fill(0x55);
    const edited = encodeSetup(setup, record);
    expect(edited[8]).toBe(0);
    expect(edited[9]).toBe(27);
    expect(edited[12]).toBe(0x60);
    expect(edited[13]).toBe(0xfc);
    expect(edited[15]).toBe(0x50);
  });

  it('exercises every Setup field boundary and leaves unrelated bits unchanged', () => {
    for (const descriptor of SETUP_DESCRIPTORS) {
      const original = new Uint8Array(18).fill(0);
      const boundaries = [
        descriptor.transform.range.min,
        descriptor.transform.range.max,
        ...(descriptor.transform.range.extras ?? []),
        ...(descriptor.transform.range.intervals?.flatMap(r => [r.min, r.max]) ?? []),
      ];
      for (const panel of [...new Set(boundaries)]) {
        const record = new Uint8Array(original);
        writeValue(record, descriptor, panel);
        expect(readValue(record, descriptor)).toBe(panel);
        for (let i = 0; i < record.length; i++) {
          if (i === descriptor.offset || i === descriptor.magnitude?.offset)
            continue;
          expect(record[i]).toBe(original[i]);
        }
      }
    }
  });
});

describe('Master record codec', () => {
  it('rejects malformed Master lengths', () => {
    expect(() => decodeMaster(new Uint8Array(1))).toThrow(/exactly 2 bytes/);
  });

  it('round-trips MP1/MP2 and normalizes intermediate MP1 entries', () => {
    const master: Master = { params: { MP1: 99, MP2: 127 } };
    const record = encodeMaster(master);
    expect(record).toHaveLength(MASTER_RECORD_LENGTH);
    expect(Array.from(record)).toEqual([0x63, 0x7f]);
    expect(decodeMaster(record)).toEqual(master);

    expect(Array.from(encodeMaster({ params: { MP1: 17, MP2: 0 } }))).toEqual([0x63, 0]);
  });

  it('preserves an original record while only replacing Master fields', () => {
    const record = encodeMaster({ params: { MP1: 16, MP2: 64 } }, new Uint8Array([0xff, 0xff]));
    expect(Array.from(record)).toEqual([0x10, 0x40]);
  });

  it('exercises every Master field boundary', () => {
    for (const descriptor of MASTER_DESCRIPTORS) {
      for (const panel of [descriptor.transform.range.min, descriptor.transform.range.max,
        ...(descriptor.transform.range.extras ?? [])]) {
        const record = new Uint8Array(MASTER_RECORD_LENGTH).fill(0);
        writeValue(record, descriptor, panel);
        expect(readValue(record, descriptor)).toBe(panel);
      }
    }
  });
});
