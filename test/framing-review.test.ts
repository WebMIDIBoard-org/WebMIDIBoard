import { describe, expect, it } from 'vitest';
import { computeNvrsum, nvrsumMatches } from '../src/sysex/checksum';
import { decodeBulkDump } from '../src/sysex/dump';
import { packNibbles, unpackNibbles } from '../src/sysex/nibbles';
import { buildRead } from '../src/sysex/read';
import { buildWrite } from '../src/sysex/write';

// Expected values come from the firmware's rotate-and-add operations and
// the binary-string reference recorded in the local Step 31 ledger.
describe('firmware framing and checksum vectors', () => {
  it.each([
    [[0x12, 0x34, 0x80, 0xff], 0x035f],
    [[0xff, 0x00], 0x01fe],
    [[0x80, 0, 0, 0, 0, 0, 0, 0, 0], 0x8000],
    [[0x01, 0x00, 0x02], 0x0006],
  ])('checksums %j', (bytes, expected) => {
    expect(computeNvrsum(bytes)).toBe(expected);
  });

  it('checks only the bytes before the little-endian stored checksum', () => {
    const region = new Uint8Array(8192);
    region[8113] = 0x12;
    region[8114] = 0x12;
    region[8191] = 0xff;
    expect(nvrsumMatches(region)).toBe(true);
    region[8113] = 0x13;
    expect(nvrsumMatches(region)).toBe(false);
    region[8113] = 0x12;
    region[8114] = 0;
    region[8115] = 0x12;
    expect(nvrsumMatches(region)).toBe(false);
  });

  it('packs high nibbles first in fields and payload', () => {
    expect([...packNibbles([0x12, 0x80, 0xff])]).toEqual([1, 2, 8, 0, 15, 15]);
    expect([...unpackNibbles([1, 2, 8, 0, 15, 15])]).toEqual([0x12, 0x80, 0xff]);
    expect([...buildRead(0x2f00, 4, 0x32)]).toEqual([
      0xf0, 0x07, 0x32, 0x4d, 0x06, 2, 15, 0, 0, 0, 0, 0, 4, 0xf7,
    ]);
    expect([...buildWrite(0x2020, [0x81, 0x01, 0x02], 0)]).toEqual([
      0xf0, 0x07, 0x00, 0x4d, 0x05, 2, 0, 2, 0, 0, 0, 0, 3, 8, 1, 0, 1, 0, 2, 0xf7,
    ]);
  });

  it('classifies literal dump frames by length and verifies only the full image', () => {
    for (const [length, expected] of [[8198, 'v2x'], [16390, 'v3'], [8196, 'malformed']] as const) {
      const frame = new Uint8Array(length);
      frame.set([0xf0, 0x07, 0x32, 0x4d, 0x07]);
      frame[length - 1] = 0xf7;
      const decoded = decodeBulkDump(frame);
      expect(decoded.class).toBe(expected);
      expect(decoded.checksumOk).toBe(expected === 'v3' ? true : undefined);
    }
  });

  it('reports invalid data nibbles separately from an unpaired nibble', () => {
    const frame = [0xf0, 0x07, 0x32, 0x4d, 0x07, 0x10, 0x01, 0xf7];
    expect(decodeBulkDump(frame).reason).toMatch(/not a 4-bit nibble/);
  });
});
