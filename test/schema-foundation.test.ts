import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contains, findDescriptor, readValue, writeValue } from '../src/schema/descriptor';
import { ARP_DESCRIPTORS, LIST_DESCRIPTORS, MASTER_DESCRIPTORS } from '../src/schema/master-list';
import type { Descriptor } from '../src/schema/descriptor';

const groups = { master: MASTER_DESCRIPTORS, list: LIST_DESCRIPTORS, arp: ARP_DESCRIPTORS };
type Group = keyof typeof groups;
const sizes = { master: 2, list: 30, arp: 30 };
const layout = JSON.parse(readFileSync('docs/memory-layout.data.json', 'utf8')) as {
  fields: { recordType: string; id: string; offset: number }[];
};
const vectors = JSON.parse(readFileSync('test/fixtures/storage-vectors.json', 'utf8')) as {
  seed: number; vectors: [string, string, number, [number, string][], string][];
};

describe('schema foundation', () => {
  for (const kind of Object.keys(groups) as Group[]) {
    const descriptors = groups[kind];
    it(kind + ' has unique IDs and non-overlapping fields at documented offsets', () => {
      expect(new Set(descriptors.map(d => d.id)).size).toBe(descriptors.length);
      const masks = new Uint8Array(sizes[kind]);
      for (const d of descriptors) {
        expect(d.label.length).toBeGreaterThan(0);
        expect(d.evidence.source).toBe('src');
        expect(d.offset).toBeGreaterThanOrEqual(0);
        expect(d.offset).toBeLessThan(sizes[kind]);
        expect(d.shift + d.width).toBeLessThanOrEqual(8);
        const mask = ((1 << d.width) - 1) << d.shift;
        expect(masks[d.offset] & mask).toBe(0);
        masks[d.offset] |= mask;
        const layoutId = d.id.replace(/\.(high|low)$/, '');
        const field = layout.fields.find(f => f.recordType === kind && f.id === layoutId);
        expect(field?.offset).toBe(d.offset);
      }
      expect(() => findDescriptor(descriptors, 'missing')).toThrow(RangeError);
    });

    it(kind + ' round-trips every legal panel value without changing adjacent bits', () => {
      for (const d of descriptors) {
        const { min, max, extras } = d.transform.range;
        const values = [...Array.from({ length: max - min + 1 }, (_, i) => min + i), ...(extras ?? [])];
        for (const value of values) {
          expect(contains(d.transform.range, value)).toBe(true);
          const record = new Uint8Array(sizes[kind]).fill(0xa5);
          if (d.readOnly) {
            expect(() => writeValue(record, d, value)).toThrow(RangeError);
            expect(d.transform.decode(value)).toBe(value);
            continue;
          }
          writeValue(record, d, value);
          expect(readValue(record, d)).toBe(value);
          const mask = ((1 << d.width) - 1) << d.shift;
          expect(record[d.offset] & ~mask).toBe(0xa5 & ~mask);
          for (let i = 0; i < record.length; i++) if (i !== d.offset) expect(record[i]).toBe(0xa5);
        }
        expect(() => d.transform.encode(-1)).toThrow(RangeError);
        expect(() => d.transform.encode(1.5)).toThrow(RangeError);
      }
    });
  }

  it('normalizes channel entries and rejects invalid stored values', () => {
    for (const d of [MASTER_DESCRIPTORS[0], LIST_DESCRIPTORS[1]]) {
      expect([0, 16, 17, 98, 99].map(d.transform.encode)).toEqual([0, 16, 99, 99, 99]);
      expect(() => d.transform.encode(100)).toThrow(RangeError);
      expect(() => d.transform.decode(17)).toThrow(RangeError);
      expect(() => readValue(new Uint8Array(), d)).toThrow(RangeError);
      expect(() => writeValue(new Uint8Array(), d, 0)).toThrow(RangeError);
    }
  });

  for (const [group, id, value, changes] of vectors.vectors) {
    if (!(group in groups)) continue;
    it('matches independent bytes for ' + group + '.' + id, () => {
      const kind = group as Group;
      const d: Descriptor = findDescriptor(groups[kind], id);
      const actual = new Uint8Array(sizes[kind]).fill(vectors.seed);
      const expected = actual.slice();
      for (const [offset, hex] of changes) expected[offset] = parseInt(hex, 16);
      writeValue(actual, d, value);
      if (kind === 'arp') actual[1] = 99;
      expect(actual).toEqual(expected);
      expect(readValue(actual, d)).toBe(value);
    });
  }
});
