import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { absoluteOffset, recordRange } from '../tools/lib/layout-offsets.mjs';

const data = JSON.parse(readFileSync('docs/memory-layout.data.json', 'utf8'));
describe('layout offsets', () => {
  it('keeps every region within NVRAM and every field within its record', () => {
    for (const region of data.regions) {
      expect(region.baseOffset).toBeGreaterThanOrEqual(0);
      expect(region.baseOffset + (region.count - 1) * region.stride + region.recordSize).toBeLessThanOrEqual(8192);
    }
    for (const kind of ['setup', 'instrument', 'list', 'arp', 'master']) {
      const range = recordRange(data, kind, 0);
      const ids = new Set<string>();
      for (const field of data.fields.filter((f: { recordType: string }) => f.recordType === kind)) {
        expect(ids.has(field.id)).toBe(false);
        ids.add(field.id);
        if (field.offset === null) continue;
        if (kind === 'master') continue;
        expect(field.offset).toBeGreaterThanOrEqual(0);
        expect(field.offset + field.size).toBeLessThanOrEqual(range.end - range.start);
        expect(absoluteOffset(data, kind, 0, field.id)).toBe(range.start + field.offset);
      }
    }
  });
  it('rejects invalid indices and nonstored fields', () => {
    expect(() => recordRange(data, 'setup', -1)).toThrow();
    expect(() => absoluteOffset(data, 'setup', 0, 'P3')).toThrow();
    expect(() => absoluteOffset(data, 'master', 0, 'MP2')).toThrow();
  });
});
