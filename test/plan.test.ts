import { describe, expect, it } from 'vitest';
import { DEFAULT_WRITE_CHUNK_SIZE, planWrites } from '../src/sysex/plan';

// Write planner (plan step 24) — the §4.2.4 chunking: a full-region save is
// 16 × 512-byte Writes, remainders and custom chunk sizes behave, and a
// crossing range is refused (a write is destructive).

/** A full 8192-byte region image with distinct, predictable bytes. */
function makeRegion(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 7) & 0xff;
  return out;
}

/** The last byte each chunk must cover, in order (continuity without a copy). */
function tailOf(chunk: { bytes: Uint8Array }): number {
  return chunk.bytes[chunk.bytes.length - 1];
}

describe('planWrites', () => {
  it('defaults to the §4.2.4 recommendation: 512 bytes per Write', () => {
    expect(DEFAULT_WRITE_CHUNK_SIZE).toBe(512);
  });

  it('splits a full-region 8192-byte save at $2000 into 16 × 512 chunks', () => {
    const plan = planWrites(0x2000, makeRegion(8192));
    expect(plan).toHaveLength(16);
    for (const chunk of plan) {
      expect(chunk.bytes.length).toBe(512);
    }
    // Contiguous from $2000 through $3FFF.
    expect(plan[0].address).toBe(0x2000);
    expect(plan[15].address).toBe(0x3e00); // $2000 + 15 × 512
    expect(plan[15].address + plan[15].bytes.length).toBe(0x4000); // ends exactly at the region limit
    // Consecutive: every byte covered exactly once, in order.
    expect(plan.map(tailOf)).toEqual(
      Array.from({ length: 16 }, (_, i) => (i * 512 + 511) * 7 & 0xff),
    );
    // No chunk crosses the region end.
    for (const chunk of plan) {
      expect(chunk.address + chunk.bytes.length).toBeLessThanOrEqual(0x4000);
    }
  });

  it('leaves the remainder in a final shorter chunk (1300 -> 512 + 512 + 276)', () => {
    const data = makeRegion(1300);
    const plan = planWrites(0x2000, data);
    expect(plan.map((c) => c.bytes.length)).toEqual([512, 512, 276]);
    expect(plan.map((c) => c.address)).toEqual([0x2000, 0x2200, 0x2400]);
    // The tail of each chunk is the tail of the corresponding data slice.
    expect(tailOf(plan[0])).toBe(data[511]);
    expect(tailOf(plan[1])).toBe(data[1023]);
    expect(tailOf(plan[2])).toBe(data[1299]);
  });

  it('plans a single byte as one one-byte chunk', () => {
    const plan = planWrites(0x201f, [0x7e]);
    expect(plan).toEqual([{ address: 0x201f, bytes: new Uint8Array([0x7e]) }]);
  });

  it('plans nothing for zero bytes', () => {
    expect(planWrites(0x2000, new Uint8Array(0))).toEqual([]);
  });

  it('honors a custom chunkSize (1000 bytes at 300 -> 300 + 300 + 300 + 100)', () => {
    const plan = planWrites(0x2000, makeRegion(1000), { chunkSize: 300 });
    expect(plan.map((c) => c.bytes.length)).toEqual([300, 300, 300, 100]);
    expect(plan.map((c) => c.address)).toEqual([0x2000, 0x212c, 0x2258, 0x2384]);
  });

  it('accepts the firmware-legal chunk extremes (1 and 65535)', () => {
    expect(planWrites(0x2000, makeRegion(4), { chunkSize: 1 })).toHaveLength(4);
    expect(
      planWrites(0x2000, makeRegion(8192), { chunkSize: 65535 }),
    ).toHaveLength(1); // one message may carry the whole region (§4.2.3)
  });

  it('throws on a non-16-bit or zero chunkSize', () => {
    expect(() => planWrites(0x2000, makeRegion(4), { chunkSize: 0 })).toThrow(RangeError);
    expect(() => planWrites(0x2000, makeRegion(4), { chunkSize: 1.5 })).toThrow(RangeError);
    expect(() => planWrites(0x2000, makeRegion(4), { chunkSize: 65536 })).toThrow(RangeError);
    expect(() => planWrites(0x2000, makeRegion(4), { chunkSize: -1 })).toThrow(RangeError);
  });

  it('clamps the base address into $2000–$3FFF', () => {
    const below = planWrites(0x1fff, [0x01]);
    expect(below[0].address).toBe(0x2000);
    const above = planWrites(0x4000, [0x01]);
    expect(above[0].address).toBe(0x3fff);
  });

  it('throws when the range would cross the region end', () => {
    expect(() => planWrites(0x3fe0, makeRegion(33))).toThrow(RangeError); // $4001
    expect(() => planWrites(0x2000, makeRegion(8193))).toThrow(RangeError);
    // A clamped-up base can still cross with a long range.
    expect(() => planWrites(0x1fff, makeRegion(8193))).toThrow(RangeError);
  });

  it('throws on data values that are not 8-bit integers', () => {
    // A plan is what the send loop feeds to buildWrite — corrupting values
    // here would surface later as a stored-but-wrong byte.
    expect(() => planWrites(0x2000, [0x100])).toThrow(RangeError);
    expect(() => planWrites(0x2000, [-1])).toThrow(RangeError);
    expect(() => planWrites(0x2000, [1.5])).toThrow(RangeError);
  });

  it('throws on a base address that does not fit the 16-bit field', () => {
    expect(() => planWrites(0x10000, [0x01])).toThrow(RangeError);
    expect(() => planWrites(-1, [0x01])).toThrow(RangeError);
  });
});
