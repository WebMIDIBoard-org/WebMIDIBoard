import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PROBES } from '../src/verification/catalog';
import { absoluteOffset } from '../tools/lib/layout-offsets.mjs';

type Group = 'setup' | 'instrument' | 'list' | 'arp' | 'master';
type Vector = [Group, string, number, [number, string][], string];
const fixture = JSON.parse(readFileSync('test/fixtures/storage-vectors.json', 'utf8')) as {
  firmware: string;
  seed: number;
  vectors: Vector[];
};
const layout = JSON.parse(readFileSync('docs/memory-layout.data.json', 'utf8'));
const sizes: Record<Group, number> = { setup: 18, instrument: 32, list: 30, arp: 30, master: 2 };

describe('independent storage examples', () => {
  it('pins provenance and covers each record family', () => {
    expect(fixture.firmware).toBe(layout.source.firmwareCommit);
    expect(new Set(fixture.vectors.map(([group]) => group)).size).toBe(5);
  });

  for (const [group, id, value, changes, section] of fixture.vectors) {
    it(group + '.' + id + ' = ' + value + ' (§' + section + ')', () => {
      const expected = new Uint8Array(sizes[group]).fill(fixture.seed);
      for (const [offset, hex] of changes) {
        expect(offset).toBeGreaterThanOrEqual(0);
        expect(offset).toBeLessThan(expected.length);
        expect(hex).toMatch(/^[0-9a-f]{2}$/);
        expected[offset] = parseInt(hex, 16);
      }
      // The catalog is a diagnostic probe, not the source of expected bytes.
      if (group !== 'master') {
        const probe = PROBES.find(p => p.group === group && p.id === id);
        expect(probe?.apply).toBeDefined();
        const actual = new Uint8Array(sizes[group]).fill(fixture.seed);
        probe!.apply!(actual, value);
        expect(actual).toEqual(expected);
      }
      const field = layout.fields.find((f: { recordType: string; id: string }) =>
        f.recordType === group && f.id === id.replace(/\.(high|low)$/, ''));
      expect(field).toBeDefined();
      if (group === 'master') {
        expect(absoluteOffset(layout, group, id === 'MP1' ? 0 : 1, id)).toBe(30 + field.offset);
      } else {
        const start = { setup: 32, instrument: 2414, list: 1814, arp: 1814 }[group];
        expect(absoluteOffset(layout, group, 0, field.id)).toBe(start + field.offset);
      }
    });
  }
});

describe('reviewed storage evidence', () => {
  it('accounts for each catalog sample in the replacement report', () => {
    const report = JSON.parse(readFileSync('docs/hardware-verification/report.json', 'utf8')) as {
      mode: string;
      results: { id: string; sample?: number; status: string }[];
    };
    expect(report.mode).toBe('hardware');
    for (const probe of PROBES) {
      for (const sample of probe.samples) {
        const result = report.results.find(r => r.id === probe.group + '.' + probe.id && (probe.unavailable || r.sample === sample));
        expect(result?.status, probe.group + '.' + probe.id + ':' + sample)
          .toBe(probe.unavailable ? 'skipped' : 'pass');
      }
    }
    for (const [id, samples] of [['master.MP1', [0, 8, 16, 99]], ['master.MP2', [0, 1, 64, 127]]] as const) {
      for (const sample of samples) {
        expect(report.results.some(r => r.id === id && r.sample === sample && r.status === 'pass')).toBe(true);
      }
    }
  });
});
