import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findDescriptor, readValue, writeValue } from '../src/schema/descriptor';
import { INSTRUMENT_A_DESCRIPTORS as fields } from '../src/schema/instrument-a';

// Independently transcribed panel ranges and record locations from §§2.4.9–13.
const rows: [string, number, number, number, number, number][] = [
  ['P1', 0, 0, 4, 1, 16], ['P2', 1, 0, 8, 0, 128], ['P3', 2, 0, 8, -99, 99],
  ['P4', 0, 4, 4, 1, 16], ['P5', 6, 7, 1, 0, 2], ['P6', 6, 7, 1, 0, 2],
  ['P7', 11, 7, 1, 0, 1], ['P8', 10, 7, 1, 0, 1], ['P9', 9, 7, 1, 0, 1],
  ['P10', 3, 4, 3, 0, 4], ['P11', 4, 7, 1, 0, 1], ['P12', 5, 0, 7, 0, 125],
  ['P13', 3, 0, 2, 0, 3], ['P14', 6, 0, 7, 0, 125], ['P15', 3, 2, 2, 0, 3],
  ['P16', 7, 0, 7, 0, 125], ['P17', 10, 0, 7, 0, 125], ['P18', 11, 0, 7, 0, 125],
  ['P19', 12, 0, 7, 0, 125], ['P20', 13, 0, 7, 0, 125],
];

describe('Instrument A', () => {
  it('has exactly the documented group with distinct IDs and labels', () => {
    expect(fields.map(d => d.id)).toEqual(rows.map(r => r[0]));
    expect(new Set(fields.map(d => d.label)).size).toBe(rows.length);
    for (const [id, offset, shift, width, min, max] of rows) {
      const d = findDescriptor(fields, id);
      expect([d.offset, d.shift, d.width, d.transform.range]).toEqual([offset, shift, width, { min, max }]);
      expect(d.evidence.source).toBe('src');
    }
  });

  it('round-trips all legal values and rejects boundaries outside the range', () => {
    for (const [id, , , , min, max] of rows) {
      const d = findDescriptor(fields, id);
      for (let value = min; value <= max; value++) {
        const record = new Uint8Array(32).fill(0x55);
        writeValue(record, d, value);
        expect(readValue(record, d)).toBe(value);
      }
      expect(() => writeValue(new Uint8Array(32), d, min - 1)).toThrow(RangeError);
      expect(() => writeValue(new Uint8Array(32), d, max + 1)).toThrow(RangeError);
    }
  });

  it('matches independently recorded byte examples', () => {
    const fixture = JSON.parse(readFileSync('test/fixtures/storage-vectors.json', 'utf8')) as {
      seed: number; vectors: [string, string, number, [number, string][], string][];
    };
    for (const [kind, id, value, changes] of fixture.vectors) {
      if (kind !== 'instrument' || !fields.some(d => d.id === id)) continue;
      const record = new Uint8Array(32).fill(fixture.seed);
      const expected = record.slice();
      for (const [offset, hex] of changes) expected[offset] = parseInt(hex, 16);
      writeValue(record, findDescriptor(fields, id), value);
      expect(record).toEqual(expected);
    }
  });

  it('preserves direction when mode sending is disabled and retains destination bits', () => {
    const record = new Uint8Array(32).fill(0x7d);
    const mono = findDescriptor(fields, 'P5');
    const omni = findDescriptor(fields, 'P6');
    writeValue(record, mono, 2);
    expect([record[6], record[7], record[8]]).toEqual([0xfd, 0xfd, 0x7d]);
    writeValue(record, omni, 1);
    expect(readValue(record, mono)).toBe(2);
    writeValue(record, mono, 0);
    writeValue(record, omni, 0);
    expect([record[6], record[7], record[8]]).toEqual([0x7d, 0xfd, 0x7d]);
    expect(readValue(record, omni)).toBe(0);
    expect(() => writeValue(new Uint8Array(7), mono, 1)).toThrow(RangeError);
  });
});
