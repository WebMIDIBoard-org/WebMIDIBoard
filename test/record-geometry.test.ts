import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { recordRange } from '../tools/lib/layout-offsets.mjs';

const data = JSON.parse(readFileSync('docs/memory-layout.data.json', 'utf8'));

// Independent geometry from MB_STORAGE.A declarations and MIDIBORD.A
// constants at the revision recorded in the layout source.
const reference = {
  base: 8192, used: 8116,
  rows: [
    { kind: "bin", count: 30, stride: 1, start: 0, first: [0, 1], last: [29, 30] },
    { kind: "master", count: 2, stride: 1, start: 30, first: [30, 31], last: [31, 32] },
    { kind: "setup", count: 99, stride: 18, start: 32, first: [32, 50], last: [1796, 1814] },
    { kind: "list", count: 10, stride: 30, start: 1814, first: [1814, 1844], last: [2084, 2114] },
    { kind: "listAux", count: 10, stride: 30, start: 2114, first: [2114, 2144], last: [2384, 2414] },
    { kind: "instrument", count: 89, stride: 32, start: 2414, first: [2414, 2446], last: [5230, 5262] },
    { kind: "instrumentAux", count: 89, stride: 32, start: 5262, first: [5262, 5294], last: [8078, 8110] },
    { kind: "marker", count: 1, stride: 4, start: 8110, first: [8110, 8114], last: [8110, 8114] },
    { kind: "checksum", count: 1, stride: 2, start: 8114, first: [8114, 8116], last: [8114, 8116] },
  ],
} as const;

describe('assembler record geometry', () => {
  it('matches the stored region starts, sizes, strides and counts', () => {
    const prefixes: Record<string, string[]> = {
      bin: ['Bin bank 1', 'Bin bank 2', 'Bin bank 3'],
      master: ['Master param MP1', 'Master param MP2'],
      setup: ['Setups ('],
      list: ['MIDI lists, main bank'],
      listAux: ['MIDI lists, auxiliary'],
      instrument: ['Instruments, main bank'],
      instrumentAux: ['Instruments, auxiliary'],
      marker: ['Factory marker'],
      checksum: ['Checksum'],
    };
    for (const row of reference.rows) {
      const regions = prefixes[row.kind].map(prefix =>
        data.regions.find((region: { id: string }) => region.id.startsWith(prefix)));
      expect(regions.every(Boolean)).toBe(true);
      expect(regions[0].absoluteStart).toBe(reference.base + row.start);
      expect(regions.reduce((sum: number, region: { count: number }) => sum + region.count, 0))
        .toBe(row.count);
      for (const region of regions) {
        expect(region.recordSize).toBe(row.stride);
        expect(region.stride).toBe(row.stride);
        expect(region.absoluteStart).toBe(reference.base + region.baseOffset);
      }
    }
  });

  it('isolates first and last records at every bank boundary', () => {
    const image = new Uint8Array(reference.used);
    for (const row of reference.rows) {
      if (!['setup', 'list', 'listAux', 'instrument', 'instrumentAux'].includes(row.kind)) continue;
      for (const [index, expected] of [[0, row.first], [row.count - 1, row.last]] as const) {
        const range = recordRange(data, row.kind, index);
        expect([range.start, range.end]).toEqual(expected);
        const before = image.slice();
        image.fill(0xa5, range.start, range.end);
        expect(image.slice(range.start, range.end).every(byte => byte === 0xa5)).toBe(true);
        expect(image.slice(0, range.start)).toEqual(before.slice(0, range.start));
        expect(image.slice(range.end)).toEqual(before.slice(range.end));
      }
      expect(() => recordRange(data, row.kind, row.count)).toThrow(RangeError);
    }
    expect(recordRange(data, 'arp', 0)).toEqual(recordRange(data, 'list', 0));
    expect(recordRange(data, 'arpAux', 0)).toEqual(recordRange(data, 'listAux', 0));
  });
});
