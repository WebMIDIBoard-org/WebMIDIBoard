import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contains, findDescriptor, readValue, writeValue } from '../src/schema/descriptor';
import { SETUP_DESCRIPTORS, tempo } from '../src/schema/setup';

const descriptor = (id: string) => findDescriptor(SETUP_DESCRIPTORS, id);
const layout = JSON.parse(readFileSync('docs/memory-layout.data.json', 'utf8')) as {
  fields: { recordType: string; id: string; offset: number | null; stored: boolean }[];
};
const vectors = JSON.parse(readFileSync('test/fixtures/storage-vectors.json', 'utf8')) as {
  seed: number; vectors: [string, string, number, [number, string][], string][];
};

describe('setup schema', () => {
  it('covers exactly the stored IDs with documented offsets and ranges', () => {
    const fields = layout.fields.filter(f => f.recordType === 'setup' && f.stored);
    expect(SETUP_DESCRIPTORS.map(d => d.id)).toEqual(fields.map(f => f.id));
    const masks = new Uint8Array(18);
    for (const d of SETUP_DESCRIPTORS) {
      expect(d.offset).toBe(fields.find(f => f.id === d.id)?.offset);
      expect(d.evidence.source).toBe('src');
      expect(d.evidence.reference).toContain('2989d47');
      const mask = ((1 << d.width) - 1) << d.shift;
      expect(masks[d.offset] & mask).toBe(0);
      masks[d.offset] |= mask;
      if (d.magnitude) {
        const m = d.magnitude;
        const magnitudeMask = ((1 << m.width) - 1) << m.shift;
        expect(masks[m.offset] & magnitudeMask).toBe(0);
        masks[m.offset] |= magnitudeMask;
      }
    }
    expect(() => descriptor('P3')).toThrow(RangeError);
    expect(() => descriptor('P19')).toThrow(RangeError);
  });

  it('exposes complete labels for enumerated values', () => {
    for (const [id, first, last] of [
      ['P20', 0, 7], ['P21', 1, 4], ['P22', 0, 4], ['P23', 0, 7],
      ['P24', 0, 1], ['P26', 1, 14], ['P27', 0, 19], ['P28', 0, 7], ['P30', 1, 7],
    ] as const) {
      const labels = descriptor(id).labels!;
      expect(Object.keys(labels)).toHaveLength(last - first + 1);
      for (let n = first; n <= last; n++) expect(labels[n]?.length).toBeGreaterThan(0);
    }
    expect(descriptor('P21').labels?.[4]).toBe('Button 4');
    expect(descriptor('P27').labels?.[7]).toBe('1 beat');
    expect(descriptor('P30').labels?.[3]).toBe('Unipolar bounce');
  });

  it('round-trips canonical values and preserves neighboring bits', () => {
    for (const d of SETUP_DESCRIPTORS) {
      const { min, max, intervals } = d.transform.range;
      const ranges = [{ min, max }, ...(intervals ?? [])];
      for (const range of ranges) for (let n = range.min; n <= range.max; n++) {
        expect(contains(d.transform.range, n)).toBe(true);
        const record = new Uint8Array(18).fill(0x55);
        writeValue(record, d, n);
        const canonical = d.transform.decode(d.transform.encode(n));
        expect(readValue(record, d)).toBe(canonical);
        const mask = ((1 << d.width) - 1) << d.shift;
        expect(record[d.offset] & ~mask).toBe(0x55 & ~mask);
        for (let i = 0; i < record.length; i++) {
          if (i !== d.offset && i !== d.magnitude?.offset) expect(record[i]).toBe(0x55);
        }
      }
      expect(() => d.transform.encode(min - 1)).toThrow(RangeError);
      expect(() => d.transform.encode(max + 1 === 15 && intervals ? 15 : (intervals?.at(-1)?.max ?? max) + 1))
        .toThrow(RangeError);
    }
    for (const [id, invalid] of [['P22', 5], ['P29', 0], ['P30', 8]] as const) {
      expect(() => descriptor(id).transform.encode(invalid)).toThrow(RangeError);
    }
  });

  it('matches independent record rows', () => {
    for (const [group, id, value, changes] of vectors.vectors) {
      if (group !== 'setup') continue;
      const d = descriptor(id);
      const record = new Uint8Array(18).fill(vectors.seed);
      const expected = record.slice();
      for (const [offset, hex] of changes) expected[offset] = parseInt(hex, 16);
      writeValue(record, d, value);
      // Split validation can also adjust the other split in the panel.
      expect(record[d.offset]).toBe(expected[d.offset]);
      if (d.magnitude) expect(record[d.magnitude.offset]).toBe(expected[d.magnitude.offset]);
      expect(readValue(record, d)).toBe(value);
    }
  });

  it('decodes independent tempo rows and rounds entries at segment boundaries', () => {
    const rows = [[1, 0], [5, 4], [14, 13], [40, 20], [60, 40], [100, 80],
      [102, 81], [150, 105], [250, 155], [255, 156], [400, 185], [500, 205],
      [510, 206], [800, 235], [990, 254], [999, 255]];
    for (const [panel, code] of rows) {
      expect(tempo.encode(panel)).toBe(code);
      expect(tempo.decode(code)).toBe(panel);
    }
    for (const [entry, code, shown] of [[101, 81, 102], [249, 155, 250],
      [498, 205, 500], [994, 254, 990], [995, 255, 999]]) {
      expect(tempo.encode(entry)).toBe(code);
      expect(tempo.decode(code)).toBe(shown);
    }
    for (let code = 14; code <= 19; code++) expect(() => tempo.decode(code)).toThrow(RangeError);
    for (const entry of [0, 15, 39, 1000]) expect(() => tempo.encode(entry)).toThrow(RangeError);
    for (let code = 20; code <= 255; code++) expect(tempo.encode(tempo.decode(code))).toBe(code);
  });
});
