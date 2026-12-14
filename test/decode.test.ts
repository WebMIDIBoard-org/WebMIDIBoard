import { describe, expect, it } from 'vitest';
import { CHECKSUM_COVERED, computeNvrsumRange } from '../src/sysex/checksum';
import {
  EOX,
  encodeBulkDump,
  HEADER_SIZE,
  MANUFACTURER_ID,
  MSG_BULK_DUMP,
  PRODUCT_ID,
  SOX,
  V2X_SIZE,
  V3_DATA_NIBBLES,
  V3_SIZE,
  V2X_DATA_NIBBLES,
  decodeBulkDump,
} from '../src/sysex/dump';
import { packNibbles } from '../src/sysex/nibbles';

// Decode classification (plan step 23) — v3 / v2x / malformed per
// docs/memory-layout.md §3.5.3 and §3.5.4.

/** Build a bare bulk-dump frame: header (MP2) + packed data + EOX. */
function frame(data: Uint8Array, mp2 = 0x32): Uint8Array {
  const out = new Uint8Array(HEADER_SIZE + data.length + 1);
  out[0] = SOX;
  out[1] = MANUFACTURER_ID;
  out[2] = mp2;
  out[3] = PRODUCT_ID;
  out[4] = MSG_BULK_DUMP;
  out.set(data, HEADER_SIZE);
  out[HEADER_SIZE + data.length] = EOX;
  return out;
}

/** A full 8192-byte v3 region with a valid, self-consistent NVRCSUM. */
function validV3Region(seed = 31): Uint8Array {
  const region = new Uint8Array(V3_SIZE);
  for (let i = 0; i < region.length; i++) region[i] = (i * seed + seed) & 0xff;
  const cs = computeNvrsumRange(region, 0, CHECKSUM_COVERED);
  region[CHECKSUM_COVERED] = cs & 0xff;
  region[CHECKSUM_COVERED + 1] = cs >> 8;
  return region;
}

describe('decodeBulkDump — v3', () => {
  it('round-trips a full v3 dump: class, mp2, checksumOk, and exact data', () => {
    const region = validV3Region();
    const dec = decodeBulkDump(encodeBulkDump(region, 0x32));
    expect(dec.class).toBe('v3');
    expect(dec.mp2).toBe(0x32);
    expect(dec.checksumOk).toBe(true);
    expect(dec.data.length).toBe(V3_SIZE);
    expect(Array.from(dec.data)).toEqual(Array.from(region));
  });

  it('reports checksumOk false when a covered byte is corrupted', () => {
    const out = encodeBulkDump(validV3Region(), 0x32);
    out[HEADER_SIZE] ^= 0x01; // flip a high nibble in the first data byte
    const dec = decodeBulkDump(out);
    expect(dec.class).toBe('v3');
    expect(dec.checksumOk).toBe(false);
  });
});

describe('decodeBulkDump — v2x', () => {
  it('recognizes exactly 8192 data bytes (4096 unpacked) as a v2.x image, no checksum', () => {
    const image = new Uint8Array(V2X_SIZE);
    for (let i = 0; i < image.length; i++) image[i] = (i * 5 + 2) & 0xff;
    const dec = decodeBulkDump(frame(packNibbles(image), 0x10));
    expect(dec.class).toBe('v2x');
    expect(dec.mp2).toBe(0x10);
    expect(dec.data.length).toBe(V2X_SIZE);
    expect('checksumOk' in dec).toBe(false); // a v2.x image has no NVRCSUM (§3.5.2)
    expect(Array.from(dec.data)).toEqual(Array.from(image));
  });
});

describe('decodeBulkDump — malformed', () => {
  it('rejects a truncated dump (fewer than 8192 data bytes)', () => {
    const dec = decodeBulkDump(frame(packNibbles(new Uint8Array(4)), 0x32));
    expect(dec.class).toBe('malformed');
    expect(dec.mp2).toBe(0x32);
    expect(dec.reason).toMatch(/8 data bytes/);
  });

  it('rejects a length between the two valid sizes', () => {
    const dec = decodeBulkDump(frame(packNibbles(new Uint8Array(5000)), 0x32));
    expect(dec.class).toBe('malformed');
    expect(dec.reason).toMatch(/unexpected dump length/);
  });

  it('rejects an oversized dump (more than 16384 data bytes)', () => {
    const dec = decodeBulkDump(frame(packNibbles(new Uint8Array(9000)), 0x32));
    expect(dec.class).toBe('malformed');
    expect(dec.reason).toMatch(/unexpected dump length/);
  });

  it('rejects a stream ending on an unpaired nibble (odd data-byte count)', () => {
    const data = packNibbles(new Uint8Array(4)); // 8 nibbles, then drop one
    const odd = frame(data.subarray(0, 7), 0x32);
    const dec = decodeBulkDump(odd);
    expect(dec.class).toBe('malformed');
    expect(dec.reason).toMatch(/unpaired nibble/);
  });

  it('rejects a header that is not a MIDIBoard bulk dump', () => {
    const out = encodeBulkDump(validV3Region(), 0x32);
    out[4] = 0x06; // message type = Read, not bulk dump
    const dec = decodeBulkDump(out);
    expect(dec.class).toBe('malformed');
    expect(dec.reason).toMatch(/not a MIDIBoard bulk-dump/);
  });

  it('rejects a message with no EOX (a stream that never ends)', () => {
    const out = encodeBulkDump(validV3Region(), 0x32);
    const noEox = out.subarray(0, out.length - 1); // drop the trailing F7
    const dec = decodeBulkDump(noEox);
    expect(dec.class).toBe('malformed');
    expect(dec.mp2).toBeNull();
    expect(dec.reason).toMatch(/not a complete SysEx/);
  });

  it('still returns the received partial data for a valid-but-wrong-length stream', () => {
    const dec = decodeBulkDump(frame(packNibbles(new Uint8Array(5000)), 0x32));
    expect(dec.class).toBe('malformed');
    expect(dec.data.length).toBe(5000);
  });
});

// Sanity: the two valid sizes are the exact discriminators.
it('discriminates v3 from v2x on the exact 16384 boundary', () => {
  const full = decodeBulkDump(frame(packNibbles(new Uint8Array(V3_SIZE)), 0x32));
  const half = decodeBulkDump(frame(packNibbles(new Uint8Array(V2X_SIZE)), 0x32));
  expect(full.class).toBe('v3');
  expect(half.class).toBe('v2x');
  expect(V3_DATA_NIBBLES).toBe(16384);
  expect(V2X_DATA_NIBBLES).toBe(8192);
});
