import { describe, expect, it } from 'vitest';
import { EOX, HEADER_SIZE, MANUFACTURER_ID, PRODUCT_ID, SOX } from '../src/sysex/dump';
import { unpackNibbles } from '../src/sysex/nibbles';
import { REGION_END, REGION_START, REGION_SIZE, clampAddress } from '../src/sysex/region';
import { MSG_READ, buildRead } from '../src/sysex/read';

// Read Memory (plan step 24) — the §4.1.2 / §4.2.2 hex examples reproduce
// byte-for-byte, and the app-side clamping the device does not do (§4.2.2).

describe('clampAddress', () => {
  it('maps below-range addresses up to $2000', () => {
    expect(clampAddress(0x0000)).toBe(REGION_START);
    expect(clampAddress(0x1fff)).toBe(REGION_START);
    expect(clampAddress(0x2000)).toBe(REGION_START);
  });

  it('maps above-range addresses down to $3FFF', () => {
    expect(clampAddress(0x3fff)).toBe(REGION_END);
    expect(clampAddress(0x4000)).toBe(REGION_END);
    expect(clampAddress(0xffff)).toBe(REGION_END);
  });

  it('keeps in-range addresses unchanged', () => {
    expect(clampAddress(0x201f)).toBe(0x201f);
    expect(clampAddress(0x2f00)).toBe(0x2f00);
  });

  it('throws on values that do not fit the 16-bit field', () => {
    expect(() => clampAddress(0x10000)).toThrow(RangeError);
    expect(() => clampAddress(-1)).toThrow(RangeError);
    expect(() => clampAddress(1.5)).toThrow(RangeError);
  });
});

describe('buildRead', () => {
  it('is a fixed 14-byte message', () => {
    expect(buildRead(0x2000, 1, 0x32).length).toBe(14);
    expect(buildRead(0x2000, 0, 0x32).length).toBe(14);
  });

  it('reproduces the §4.1.2 example (1 byte at $201F, device MP2 $32)', () => {
    expect(Array.from(buildRead(0x201f, 1, 0x32))).toEqual([
      0xf0, 0x07, 0x32, 0x4d, 0x06, 0x02, 0x00, 0x01, 0x0f, 0x00, 0x00, 0x00, 0x01, 0xf7,
    ]);
  });

  it('reproduces the §4.2.2 example (4 bytes at $2F00, device MP2 $32)', () => {
    expect(Array.from(buildRead(0x2f00, 4, 0x32))).toEqual([
      0xf0, 0x07, 0x32, 0x4d, 0x06, 0x02, 0x0f, 0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 0xf7,
    ]);
  });

  it('emits the §4.1.1 header, including the $00 wildcard (0 matches any)', () => {
    expect(Array.from(buildRead(0x2000, 1, 0x32).subarray(0, HEADER_SIZE))).toEqual([
      SOX, MANUFACTURER_ID, 0x32, PRODUCT_ID, MSG_READ,
    ]);
    expect(Array.from(buildRead(0x2000, 1, 0x00).subarray(0, HEADER_SIZE))).toEqual([
      SOX, MANUFACTURER_ID, 0x00, PRODUCT_ID, MSG_READ,
    ]);
  });

  it('accepts any $00–$7F unit ID and throws outside it', () => {
    expect(buildRead(0x2000, 1, 0x00)[2]).toBe(0x00);
    expect(buildRead(0x2000, 1, 0x7f)[2]).toBe(0x7f);
    expect(() => buildRead(0x2000, 1, 0x80)).toThrow(RangeError);
    expect(() => buildRead(0x2000, 1, -1)).toThrow(RangeError);
    expect(() => buildRead(0x2000, 1, 1.5)).toThrow(RangeError);
  });

  it('clamps the request address into $2000–$3FFF', () => {
    // Below the region → $2000: nibbles 02 00 00 00.
    expect(Array.from(buildRead(0x1fff, 1, 0x32).subarray(5, 9))).toEqual([
      0x02, 0x00, 0x00, 0x00,
    ]);
    // Above the region → $3FFF: nibbles 03 0F 0F 0F.
    expect(Array.from(buildRead(0x4000, 1, 0x32).subarray(5, 9))).toEqual([
      0x03, 0x0f, 0x0f, 0x0f,
    ]);
    // In range: unchanged.
    expect(Array.from(buildRead(0x201f, 1, 0x32).subarray(5, 9))).toEqual([
      0x02, 0x00, 0x01, 0x0f,
    ]);
  });

  it('throws on an address that does not fit the 16-bit field', () => {
    expect(() => buildRead(0x10000, 1, 0x32)).toThrow(RangeError);
    expect(() => buildRead(-1, 1, 0x32)).toThrow(RangeError);
  });

  it('packs the count as eight nibbles, high byte first, high nibble first', () => {
    // Count 0x1234 → 01 02 03 04.
    expect(Array.from(buildRead(0x2000, 0x1234, 0x32).subarray(9, 13))).toEqual([
      0x01, 0x02, 0x03, 0x04,
    ]);
  });

  it('clamps the count so the read stays inside the region', () => {
    // 100 bytes at $3FE0 → only the 32 (0x0020) bytes remaining to $3FFF.
    expect(Array.from(buildRead(0x3fe0, 100, 0x32).subarray(9, 13))).toEqual([
      0x00, 0x00, 0x02, 0x00,
    ]);
    // 65,535 from $2000 → the whole 8192 (0x2000) -byte region.
    expect(Array.from(buildRead(0x2000, 0xffff, 0x32).subarray(9, 13))).toEqual([
      0x02, 0x00, 0x00, 0x00,
    ]);
    expect(buildRead(0x2000, REGION_SIZE, 0x32).length).toBe(14);
  });

  it('accepts count 0 (a header-only read is legal on the wire)', () => {
    const msg = buildRead(0x2000, 0, 0x32);
    expect(Array.from(msg.subarray(9, 13))).toEqual([0x00, 0x00, 0x00, 0x00]);
    expect(msg[13]).toBe(EOX);
  });

  it('throws on a count that does not fit the 16-bit field', () => {
    expect(() => buildRead(0x2000, 0x10000, 0x32)).toThrow(RangeError);
    expect(() => buildRead(0x2000, -1, 0x32)).toThrow(RangeError);
    expect(() => buildRead(0x2000, 1.5, 0x32)).toThrow(RangeError);
  });

  it('frames the reply as a Write — the §4.1.2 reply example decodes as such', () => {
    // The device's reply to the one-byte read at $201F above (stored value
    // $32): header type 05, the echoed address/count nibbles, then data.
    const reply = new Uint8Array([
      0xf0, 0x07, 0x32, 0x4d, 0x05, 0x02, 0x00, 0x01, 0x0f, 0x00, 0x00, 0x00, 0x01, 0x03,
      0x02, 0xf7,
    ]);
    expect(reply[4]).toBe(0x05); // Write-framed — never an Ack
    const fields = unpackNibbles(reply.subarray(HEADER_SIZE, HEADER_SIZE + 8));
    expect((fields[0] << 8) | fields[1]).toBe(0x201f); // echoed (post-remap) address
    expect((fields[2] << 8) | fields[3]).toBe(1); // echoed count
    expect(Array.from(unpackNibbles(reply.subarray(HEADER_SIZE + 8, reply.length - 1)))).toEqual(
      [0x32],
    );
  });
});
