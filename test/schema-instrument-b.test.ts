import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findDescriptor, readValue, writeValue } from '../src/schema/descriptor';
import { INSTRUMENT_B_DESCRIPTORS as fields, INSTRUMENT_DESCRIPTORS } from '../src/schema/instrument-b';
import { decodeDestination, destinationLabel, encodeDestination } from '../src/schema/destination';

// Independent record positions and panel ranges from §§2.4.14–15.
const rows: [string, number, number, number, number, number][] = [
  ['P21', 18, 7, 1, 0, 1], ['P22', 14, 0, 8, 0, 128],
  ['P23', 22, 0, 7, 0, 127], ['P24', 18, 0, 7, 0, 127],
  ['P25', 19, 7, 1, 0, 1], ['P26', 15, 0, 8, 0, 128],
  ['P27', 23, 0, 7, 0, 127], ['P28', 19, 0, 7, 0, 127],
  ['P29', 20, 7, 1, 0, 1], ['P30', 16, 0, 8, 0, 128],
  ['P31', 24, 0, 7, 0, 127], ['P32', 20, 0, 7, 0, 127],
  ['P33', 21, 7, 1, 0, 1], ['P34', 17, 0, 8, 0, 128],
  ['P35', 25, 0, 7, 0, 127], ['P36', 21, 0, 7, 0, 127],
  ['P37', 29, 0, 8, 0, 128], ['P38', 31, 0, 7, 0, 127],
  ['P39', 30, 0, 7, 0, 127], ['P40', 26, 0, 8, 0, 128],
  ['P41', 28, 0, 7, 0, 127], ['P42', 27, 0, 7, 0, 127],
  ['P43', 8, 0, 7, 0, 125], ['P44', 9, 0, 7, 0, 125],
  ['P45', 27, 7, 1, 1, 4], ['P46', 30, 7, 1, 1, 2],
  ['P47', 4, 0, 7, 1, 127], ['P48', 5, 7, 1, 0, 1],
];

describe('Instrument B', () => {
  it('completes the 48 unique IDs with distinct labels and documented ranges', () => {
    expect(INSTRUMENT_DESCRIPTORS.map(d => d.id)).toEqual(
      Array.from({ length: 48 }, (_, i) => 'P' + (i + 1)));
    expect(new Set(INSTRUMENT_DESCRIPTORS.map(d => d.label)).size).toBe(48);
    for (const [id, offset, shift, width, min, max] of rows) {
      const d = findDescriptor(fields, id);
      expect([d.offset, d.shift, d.width, d.transform.range]).toEqual([offset, shift, width, { min, max }]);
    }
  });

  it('round-trips all legal values and preserves unrelated bits', () => {
    for (const [id, offset, shift, width, min, max] of rows) {
      const d = findDescriptor(fields, id);
      for (let value = min; value <= max; value++) {
        const record = new Uint8Array(32).fill(0x55);
        writeValue(record, d, value);
        expect(readValue(record, d)).toBe(value);
        const mask = ((1 << width) - 1) << shift;
        const second = id === 'P45' ? 28 : id === 'P46' ? 31 : -1;
        expect(record[offset] & ~mask).toBe(0x55 & ~mask);
        if (second >= 0) expect(record[second] & 127).toBe(0x55);
        for (let i = 0; i < 32; i++) {
          if (i !== offset && i !== second) expect(record[i]).toBe(0x55);
        }
      }
      expect(() => writeValue(new Uint8Array(32), d, min - 1)).toThrow(RangeError);
      expect(() => writeValue(new Uint8Array(32), d, max + 1)).toThrow(RangeError);
    }
  });

  it('matches independent storage examples', () => {
    const fixture = JSON.parse(readFileSync('test/fixtures/storage-vectors.json', 'utf8')) as {
      seed: number; vectors: [string, string, number, [number, string][], string][];
    };
    for (const [kind, id, value, changes] of fixture.vectors) {
      if (kind !== 'instrument' || !fields.some(d => d.id === id)) continue;
      const record = new Uint8Array(32).fill(fixture.seed);
      // The sequencer example starts with legal zero switch values.
      if (id === 'P22' && value === 128) { record[18] = 0; record[22] = 0; }
      const expected = record.slice();
      for (const [offset, hex] of changes) expected[offset] = parseInt(hex, 16);
      writeValue(record, findDescriptor(fields, id), value);
      expect(record).toEqual(expected);
    }
  });

  it('rejects reserved pressure-map encodings and short split records', () => {
    const d = findDescriptor(fields, 'P46');
    const record = new Uint8Array(32);
    record[30] = 128;
    expect(() => readValue(record, d)).toThrow(RangeError);
    expect(() => writeValue(new Uint8Array(31), d, 1)).toThrow(RangeError);
  });
});

describe('logical destinations', () => {
  for (const family of ['continuous', 'discrete'] as const) {
    it('round-trips every ' + family + ' destination', () => {
      const max = family === 'continuous' ? 125 : 128;
      for (let stored = 0; stored <= max; stored++) {
        expect(encodeDestination(decodeDestination(stored, family), family)).toBe(stored);
        expect(destinationLabel(stored, family).length).toBeGreaterThan(0);
      }
      expect(() => decodeDestination(max + 1, family)).toThrow(RangeError);
      expect(() => encodeDestination({ type: 'cc', number: 121 }, family)).toThrow(RangeError);
    });
  }
  it('labels offset CCs and unoffset specials at boundaries', () => {
    expect(decodeDestination(0, 'continuous')).toEqual({ type: 'off' });
    expect(decodeDestination(1, 'continuous')).toEqual({ type: 'cc', number: 0 });
    expect(destinationLabel(8, 'continuous')).toBe('MIDI CC 7 · Data entry');
    expect(decodeDestination(121, 'continuous')).toEqual({ type: 'cc', number: 120 });
    expect(destinationLabel(122, 'continuous')).toBe('Pitch bend');
    expect(destinationLabel(128, 'discrete')).toBe('Sequencer Stop');
    expect(() => encodeDestination({ type: 'special', number: 126 }, 'continuous')).toThrow(RangeError);
    expect(() => encodeDestination({ type: 'special', number: 121 }, 'discrete')).toThrow(RangeError);
  });
});
