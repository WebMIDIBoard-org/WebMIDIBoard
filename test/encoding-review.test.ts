import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Review-only models of the mappings in memory-layout.md sections 2.1 and 2.3.
// The fixture was independently derived from the pinned assembler tables and
// send/validation routines, not from these models. These are not app APIs.
// MB_MATHSUBS.A: ECODTPO, DCODTPO, INPATPO; MB_DISPSUBS.A: DISATPO.
// MB_SENDSUBS.A: GCCDEST, SWTSEND; MB_LDSTSUBS.A: VALV08, VALV10.
// Setup fields: SVLG/SVLS in MB_LDSTSUBS.A and MVTOSU/MVFRSU
// in MB_XPCMSUBS.A.
const vectors = JSON.parse(readFileSync('test/fixtures/encoding-vectors.json', 'utf8')) as {
  firmware: string;
  tempoEntries: (number | null)[];
  tempoCodes: (number | null)[];
  destinations: string[];
  continuousLimit: number;
  discreteLimit: number;
};

const tempoSegments = [
  { code: 20, bpm: 40, step: 1 },
  { code: 80, bpm: 100, step: 2 },
  { code: 155, bpm: 250, step: 5 },
  { code: 205, bpm: 500, step: 10 },
];

function decodeTempo(code: number): number | null {
  if (!Number.isInteger(code) || code < 0 || code > 255) return null;
  if (code < 14) return code + 1;
  if (code < 20) return null;
  const segment = [...tempoSegments].reverse().find(s => code >= s.code)!;
  return Math.min(999, segment.bpm + (code - segment.code) * segment.step);
}

function encodeTempo(panel: number): number | null {
  if (!Number.isInteger(panel)) return null;
  if (panel >= 1 && panel <= 14) return panel - 1;
  if (panel < 40 || panel > 999) return null;
  const segment = [...tempoSegments].reverse().find(s => panel >= s.bpm)!;
  return segment.code + Math.floor((panel - segment.bpm + Math.floor(segment.step / 2)) / segment.step);
}

const specials = [
  'pitch-bipolar', 'channel-pressure', 'pitch-up', 'pitch-down',
  'start', 'continue', 'stop',
];

function decodeDestination(stored: number, limit: number): string | null {
  if (!Number.isInteger(stored) || stored < 0 || stored >= limit) return null;
  if (stored === 0) return 'off';
  if (stored < 122) return 'cc:' + (stored - 1);
  return specials[stored - 122] ?? null;
}

function encodeDestination(logical: string, limit: number): number | null {
  if (logical === 'off') return 0;
  const cc = /^cc:(\d+)$/.exec(logical);
  let stored: number;
  if (cc) {
    const number = Number(cc[1]);
    if (number > 120) return null;
    stored = number + 1;
  } else {
    const index = specials.indexOf(logical);
    if (index < 0) return null;
    stored = 122 + index;
  }
  return stored < limit ? stored : null;
}

describe('firmware encoding review', () => {
  it('matches every keypad tempo entry and stored code', () => {
    const data = JSON.parse(readFileSync('docs/memory-layout.data.json', 'utf8'));
    expect(vectors.firmware).toBe(data.source.firmwareCommit);
    vectors.tempoEntries.forEach((expected, panel) => {
      expect(encodeTempo(panel)).toBe(expected);
    });
    vectors.tempoCodes.forEach((expected, code) => {
      expect(decodeTempo(code)).toBe(expected);
      if (expected !== null) expect(encodeTempo(expected)).toBe(code);
    });
    expect(decodeTempo(-1)).toBeNull();
    expect(decodeTempo(256)).toBeNull();
    expect(encodeTempo(1000)).toBeNull();
  });

  it('matches both destination families and their logical offsets', () => {
    for (const limit of [vectors.continuousLimit, vectors.discreteLimit]) {
      vectors.destinations.forEach((logical, stored) => {
        if (stored >= limit) {
          expect(decodeDestination(stored, limit)).toBeNull();
          expect(encodeDestination(logical, limit)).toBeNull();
        } else {
          expect(decodeDestination(stored, limit)).toBe(logical);
          expect(encodeDestination(logical, limit)).toBe(stored);
        }
      });
      expect(encodeDestination('cc:121', limit)).toBeNull();
      expect(encodeDestination('unknown', limit)).toBeNull();
      expect(decodeDestination(-1, limit)).toBeNull();
    }
  });
});

// Shared setup bytes follow MVTOSU/MVFRSU. Values outside the editor
// ranges remain distinguishable from valid values when reviewing a dump.
describe('shared setup fields', () => {
  const fields = JSON.parse(readFileSync('test/fixtures/encoding-vectors.json', 'utf8')).setupFields as
    Record<string, { panel: number; field: number; working: number }[]>;
  const specs = [
    { id: 'P20', shift: 0, mask: 7, origin: 0, workingShift: 0 },
    { id: 'P21', shift: 6, mask: 3, origin: 1, workingShift: 0 },
    { id: 'P22', shift: 3, mask: 7, origin: 0, workingShift: 0 },
    { id: 'P30', shift: 4, mask: 7, origin: 1, workingShift: 1 },
  ];

  it('matches source-derived panel, field and working values in both directions', () => {
    for (const spec of specs) {
      const rows = fields[spec.id];
      for (const row of rows) {
        const field = row.panel - spec.origin;
        expect(field).toBe(row.field);
        expect(field << spec.workingShift).toBe(row.working);
        expect((row.working >> spec.workingShift) + spec.origin).toBe(row.panel);
        for (let original = 0; original <= 255; original++) {
          const packed = (original & ~(spec.mask << spec.shift)) | (field << spec.shift);
          expect((packed >> spec.shift) & spec.mask).toBe(row.field);
          expect(packed & ~(spec.mask << spec.shift)).toBe(original & ~(spec.mask << spec.shift));
        }
      }
    }
    expect(fields.P22.map(row => row.field)).not.toContain(5);
    expect(fields.P30.map(row => row.field)).not.toContain(7);
  });
});
