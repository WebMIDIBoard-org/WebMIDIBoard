import { describe, expect, it } from 'vitest';
import { EOX, HEADER_SIZE, MANUFACTURER_ID, PRODUCT_ID, SOX } from '../src/sysex/dump';
import { MSG_WRITE, buildWrite } from '../src/sysex/write';

// Write Memory (plan step 24) — the §4.1.3 hex examples reproduce
// byte-for-byte, and the destructive-write geometry checks (region crossing
// throws, data bytes must be 8 bits) behave as the doc warns (§4.2.2).

describe('buildWrite', () => {
  it('is 14 + 2N bytes', () => {
    expect(buildWrite(0x2000, [], 0x32).length).toBe(14);
    expect(buildWrite(0x2000, [0x01], 0x32).length).toBe(16);
    expect(buildWrite(0x2000, new Uint8Array(3), 0x32).length).toBe(20);
    expect(buildWrite(0x2000, new Uint8Array(512), 0x32).length).toBe(1038);
  });

  it('reproduces §4.1.3 example 1 (MP2 $201F -> $7E, device MP2 $32)', () => {
    expect(Array.from(buildWrite(0x201f, [0x7e], 0x32))).toEqual([
      0xf0, 0x07, 0x32, 0x4d, 0x05, 0x02, 0x00, 0x01, 0x0f, 0x00, 0x00, 0x00, 0x01, 0x07,
      0x0e, 0xf7,
    ]);
  });

  it('reproduces §4.1.3 example 2 (ID $00, $81 $01 $02 at $2020–$2022)', () => {
    expect(Array.from(buildWrite(0x2020, [0x81, 0x01, 0x02], 0x00))).toEqual([
      0xf0, 0x07, 0x00, 0x4d, 0x05, 0x02, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00, 0x03, 0x08,
      0x01, 0x00, 0x01, 0x00, 0x02, 0xf7,
    ]);
  });

  it('emits the §4.1.1 header with message type 05', () => {
    expect(Array.from(buildWrite(0x2000, [0x01], 0x32).subarray(0, HEADER_SIZE))).toEqual([
      SOX, MANUFACTURER_ID, 0x32, PRODUCT_ID, MSG_WRITE,
    ]);
  });

  it('packs data as two nibbles per byte, high first ($81 -> 08 01)', () => {
    const msg = buildWrite(0x2000, [0x81], 0x32);
    expect(Array.from(msg.subarray(HEADER_SIZE + 8, HEADER_SIZE + 10))).toEqual([
      0x08, 0x01,
    ]);
  });

  it('packs the count as eight nibbles, high byte first', () => {
    const msg = buildWrite(0x2000, new Uint8Array(0x1234), 0x32);
    expect(Array.from(msg.subarray(9, 13))).toEqual([0x01, 0x02, 0x03, 0x04]);
  });

  it('accepts an empty write (zero count is legal; it still earns its Ack)', () => {
    const msg = buildWrite(0x2000, [], 0x32);
    expect(Array.from(msg.subarray(9, 13))).toEqual([0x00, 0x00, 0x00, 0x00]);
    expect(msg[13]).toBe(EOX);
  });

  it('clamps the request address into $2000–$3FFF', () => {
    // Below the region → $2000.
    expect(Array.from(buildWrite(0x1fff, [0x01], 0x32).subarray(5, 9))).toEqual([
      0x02, 0x00, 0x00, 0x00,
    ]);
    // Above the region → $3FFF.
    expect(Array.from(buildWrite(0x4000, [0x01], 0x32).subarray(5, 9))).toEqual([
      0x03, 0x0f, 0x0f, 0x0f,
    ]);
  });

  it('throws when the write would cross the region end ($4000)', () => {
    // 32 bytes at $3FE0 ends exactly at $3FFF: legal.
    expect(buildWrite(0x3fe0, new Uint8Array(32), 0x32).length).toBe(14 + 64);
    // One more byte crosses the end: refused.
    expect(() => buildWrite(0x3fe0, new Uint8Array(33), 0x32)).toThrow(RangeError);
    expect(() => buildWrite(0x3ff0, new Uint8Array(17), 0x32)).toThrow(RangeError);
    // A clamped-up address can still be crossed by a long write.
    expect(() => buildWrite(0x1fff, new Uint8Array(8193), 0x32)).toThrow(RangeError);
  });

  it('throws on an address that does not fit the 16-bit field', () => {
    expect(() => buildWrite(0x10000, [0x01], 0x32)).toThrow(RangeError);
    expect(() => buildWrite(-1, [0x01], 0x32)).toThrow(RangeError);
  });

  it('throws on data values that are not 8-bit integers', () => {
    // packNibbles would silently & 0xFF these — a stored-but-wrong value.
    expect(() => buildWrite(0x2000, [0x100], 0x32)).toThrow(RangeError);
    expect(() => buildWrite(0x2000, [-1], 0x32)).toThrow(RangeError);
    expect(() => buildWrite(0x2000, [1.5], 0x32)).toThrow(RangeError);
    // Full 8-bit range is fine.
    expect(buildWrite(0x2000, [0x00, 0xff], 0x32).length).toBe(18);
  });

  it('accepts any $00–$7F unit ID and throws outside it', () => {
    expect(buildWrite(0x2000, [0x01], 0x00)[2]).toBe(0x00);
    expect(buildWrite(0x2000, [0x01], 0x7f)[2]).toBe(0x7f);
    expect(() => buildWrite(0x2000, [0x01], 0x80)).toThrow(RangeError);
    expect(() => buildWrite(0x2000, [0x01], -1)).toThrow(RangeError);
    expect(() => buildWrite(0x2000, [0x01], 1.5)).toThrow(RangeError);
  });
});
