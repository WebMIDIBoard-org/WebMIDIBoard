import { describe, expect, it } from 'vitest';
import {
  CHECKSUM_COVERED,
  computeNvrsum,
  computeNvrsumRange,
  nvrsumMatches,
} from '../src/sysex/checksum';
import {
  EOX,
  encodeBulkDump,
  HEADER_SIZE,
  MANUFACTURER_ID,
  MSG_BULK_DUMP,
  PRODUCT_ID,
  SOX,
  V3_SIZE,
} from '../src/sysex/dump';
import { unpackNibbles } from '../src/sysex/nibbles';

// Checksum (plan step 23) — the §3.4 worked examples reproduce by hand, and
// the encoder emits the §4.2.1 tiny-region message byte-for-byte.

const tenFF = new Uint8Array(10).fill(0xff);

// Factory Setup #1 record, 18 bytes (docs/memory-layout.md §3.4.2).
const factorySetup1 = new Uint8Array([
  0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1b, 0x3f, 0x00, 0x00, 0x20, 0x0c,
  0xc0, 0x00, 0x27, 0x0c,
]);

describe('computeNvrsum', () => {
  it('matches the §3.4.1 tiny worked example (ten $FF -> $FB04)', () => {
    expect(computeNvrsum(tenFF)).toBe(0xfb04);
  });

  it('matches the §3.4.2 record worked example (factory Setup #1 -> $801C)', () => {
    expect(computeNvrsum(factorySetup1)).toBe(0x801c);
  });

  it('starts at $0000, so an empty block is $0000', () => {
    expect(computeNvrsum(new Uint8Array(0))).toBe(0);
  });

  it('makes $00 bytes significant through the rotate (§3.1/§3.4.2)', () => {
    // A priming $01 then seven $00 bytes walks the register to $0080 even
    // though the added bytes contribute nothing — the rotate alone moves it.
    expect(computeNvrsum([0x01, 0, 0, 0, 0, 0, 0, 0])).toBe(0x0080);
    // Eight $00 bytes from an empty register stay $0000.
    expect(computeNvrsumRange(new Uint8Array(8), 0, 8)).toBe(0);
  });
});

describe('nvrsumMatches', () => {
  it('accepts a region whose stored checksum is the regenerated one', () => {
    const body = new Uint8Array(8114);
    for (let i = 0; i < body.length; i++) body[i] = (i * 7) & 0xff;
    const cs = computeNvrsum(body);
    const region = new Uint8Array(CHECKSUM_COVERED + 2);
    region.set(body);
    region[CHECKSUM_COVERED] = cs & 0xff;
    region[CHECKSUM_COVERED + 1] = cs >> 8;
    expect(nvrsumMatches(region)).toBe(true);
  });

  it('rejects a stale checksum and a corrupted covered byte', () => {
    // All-zero covered bytes compute to $0000; a nonzero stored checksum mismatches.
    const region = new Uint8Array(CHECKSUM_COVERED + 2);
    region[CHECKSUM_COVERED + 1] = 0x01; // stored $0100
    expect(nvrsumMatches(region)).toBe(false);

    // The matching $0000 checksum verifies an all-zero body; flipping one
    // covered byte breaks it.
    const good = new Uint8Array(CHECKSUM_COVERED + 2);
    expect(nvrsumMatches(good)).toBe(true);
    good[3] = 0xff;
    expect(nvrsumMatches(good)).toBe(false);
  });
});

describe('encodeBulkDump', () => {
  it('emits the §4.2.1 tiny-region message exactly (MP2 $32, region $02 $01 $81 $03)', () => {
    const got = encodeBulkDump([0x02, 0x01, 0x81, 0x03], 0x32);
    expect(Array.from(got)).toEqual([
      0xf0, 0x07, 0x32, 0x4d, 0x07, 0x00, 0x02, 0x00, 0x01, 0x08, 0x01, 0x00, 0x03, 0xf7,
    ]);
  });

  it('frames a full 8192-byte region as a 16390-byte v3 dump', () => {
    const region = new Uint8Array(V3_SIZE);
    for (let i = 0; i < region.length; i++) region[i] = (i * 31 + 7) & 0xff;
    const got = encodeBulkDump(region, 0x10);

    expect(got.length).toBe(HEADER_SIZE + V3_SIZE * 2 + 1); // 5 + 16384 + 1 = 16390
    expect(got[0]).toBe(SOX);
    expect(got[1]).toBe(MANUFACTURER_ID);
    expect(got[2]).toBe(0x10);
    expect(got[3]).toBe(PRODUCT_ID);
    expect(got[4]).toBe(MSG_BULK_DUMP);
    expect(got[HEADER_SIZE + V3_SIZE * 2]).toBe(EOX);
  });

  it('embeds the regenerated NVRCSUM at the region checksum slot, low byte first', () => {
    const region = new Uint8Array(V3_SIZE);
    for (let i = 0; i < region.length; i++) region[i] = (i * 13 + 1) & 0xff;
    const got = encodeBulkDump(region, 0x32);
    const data = unpackNibbles(got.subarray(HEADER_SIZE, HEADER_SIZE + V3_SIZE * 2));

    const cs = computeNvrsumRange(region, 0, CHECKSUM_COVERED);
    expect(data[CHECKSUM_COVERED]).toBe(cs & 0xff);
    expect(data[CHECKSUM_COVERED + 1]).toBe(cs >> 8);
    // The remaining payload bytes are unchanged from the input region.
    expect(nvrsumMatches(data)).toBe(true);
  });
});
