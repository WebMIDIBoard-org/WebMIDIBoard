import { describe, expect, it } from 'vitest';
import { arpeggiate } from '../src/ui/piano-roll/arp-engine';
import type { ArpSettings } from '../src/ui/piano-roll/arp-engine';

const base: ArpSettings = { order: 0, glissando: 0, shift: 0, limit: 12, option: 1 };
const pitches = (notes: number[], settings: Partial<ArpSettings>, steps: number): number[] =>
  arpeggiate(notes, { ...base, ...settings }, steps).map(n => n.pitch);

describe('arpeggio preview engine', () => {
  it('orders notes', () => {
    expect(pitches([64, 60, 67], {}, 3)).toEqual([64, 60, 67]);
    expect(pitches([64, 60, 67], { order: 1 }, 3)).toEqual([60, 64, 67]);
    expect(pitches([64, 60, 67], { order: 3 }, 8)).toEqual([60, 64, 67, 64, 60, 64, 67, 64]);
    expect(pitches([64, 60, 67], { order: 4 }, 6)).toEqual([60, 64, 67, 67, 64, 60]);
  });

  it('bounces bipolar shift like the manual example', () => {
    expect(pitches([60], { shift: 4, limit: 12, option: 4 }, 10).map(p => p - 60))
      .toEqual([0, 4, 8, 12, 8, 4, 0, -4, -8, -12]);
  });

  it('stops at the limit, resets, and fills glissandi', () => {
    expect(pitches([60], { shift: 12, limit: 12, option: 1 }, 8)).toEqual([60, 72]);
    expect(pitches([60], { shift: 12, limit: 12, option: 2 }, 4)).toEqual([60, 72, 60, 72]);
    expect(pitches([60, 63], { glissando: 1 }, 4)).toEqual([60, 61, 62, 63]);
  });

  it('is repeatable for random orders and drops out-of-range notes', () => {
    expect(pitches([60, 64, 67], { order: 5 }, 12)).toEqual(pitches([60, 64, 67], { order: 5 }, 12));
    expect(pitches([108], { shift: 12, limit: 24, option: 2 }, 4)).toEqual([108, 108]);
    expect(pitches([], {}, 4)).toEqual([]);
  });
});
