// Bulk Setup-memory dump — the one message that carries the whole region
// (docs/memory-layout.md §4.2, §3.1, §3.5).
//
// The device sends it as a single SysEx: a five-byte header (`F0 07 <MP2>
// 4D 07` — command `$07` = bulk dump, §4.1.1), then two data nibbles per
// region byte (high nibble first, §3.1/§4.2.2), then EOX `$F7`. The header
// carries no address or count, so a dump is always the whole region: 16384
// data bytes (8192 unpacked) for a v3 stream, or 8192 (4096 unpacked) for a
// v2.x stream — data length is the sole version discriminator (§3.5.1). The
// embedded `NVRCSUM` is the single checksum of §3.1.
//
// Pure: no DOM, no device. This file owns the wire geometry and the
// encoder/decoder; `decodeBulkDump` returns the typed `v3`/`v2x`/`malformed`
// outcome of §3.5.3 (v2.x detected and refused, no cross-version import).

import { CHECKSUM_COVERED, CHECKSUM_OFFSET, computeNvrsumRange, nvrsumMatches } from './checksum';
import { packNibbles, unpackNibbles } from './nibbles';

// --- Common SysEx header fields (§4.1.1) ------------------------------

/** Start-of-Exclusive. */
export const SOX = 0xf0;
/** Kurzweil manufacturer ID. */
export const MANUFACTURER_ID = 0x07;
/** MIDIBoard product ID. */
export const PRODUCT_ID = 0x4d;
/** Message type: bulk dump. */
export const MSG_BULK_DUMP = 0x07;
/** End-of-Exclusive. */
export const EOX = 0xf7;

/** Size of the common five-byte header (SOX … message type). */
export const HEADER_SIZE = 5;

// --- Bulk-dump geometry (§3.5.1, §4.2.1) ------------------------------

/** Data nibbles in a v3 dump: 8192 region bytes × 2. */
export const V3_DATA_NIBBLES = 16384;
/** Data nibbles in a v2.x dump: 4096 image bytes × 2 ("half the data"). */
export const V2X_DATA_NIBBLES = 8192;
/** Unpacked region size of a v3 dump. */
export const V3_SIZE = V3_DATA_NIBBLES / 2;
/** Unpacked image size of a v2.x dump. */
export const V2X_SIZE = V2X_DATA_NIBBLES / 2;

/**
 * Encode a Setup-memory region as the bulk-dump SysEx message the device sends
 * (§4.2.1): header `F0 07 <mp2> 4D 07`, two data nibbles per region byte
 * (high first), EOX `$F7`.
 *
 * The `NVRCSUM` is computed over the covered bytes (§3.1) and written into the
 * payload at the region's checksum slot (offsets 8114/8115, low byte first), so
 * the encoded stream is self-consistent — a full 8192-byte region yields a
 * stream that verifies. A region too short to contain the checksum slot
 * (offset 8114) is packed as-is with no checksum embedded, matching the
 * §4.2.1 tiny-region example.
 *
 * `mp2` is the device's Master Parameter 2 (SysEx unit ID, `$00`–`$7F`).
 */
export function encodeBulkDump(region: ArrayLike<number>, mp2: number): Uint8Array {
  const buf = Uint8Array.from(region);
  if (buf.length >= CHECKSUM_OFFSET + 2) {
    const cs = computeNvrsumRange(buf, 0, CHECKSUM_COVERED);
    buf[CHECKSUM_OFFSET] = cs & 0xff; // low byte first (NVRCKSG)
    buf[CHECKSUM_OFFSET + 1] = cs >> 8; // high byte
  }
  const data = packNibbles(buf);
  const out = new Uint8Array(HEADER_SIZE + data.length + 1);
  out[0] = SOX;
  out[1] = MANUFACTURER_ID;
  out[2] = mp2 & 0x7f;
  out[3] = PRODUCT_ID;
  out[4] = MSG_BULK_DUMP;
  out.set(data, HEADER_SIZE);
  out[HEADER_SIZE + data.length] = EOX;
  return out;
}

// --- Decoding ----------------------------------------------------------

/**
 * The classified version of a bulk-dump stream (docs/memory-layout.md §3.5.3).
 * `v3` (16384 data bytes — parse and verify), `v2x` (8192 data bytes — a v2.x
 * image, refused per the plan decision, never written), or `malformed` (any
 * other length, an unpaired nibble, or a non-MIDIBoard header — refused).
 */
export type DumpClass = 'v3' | 'v2x' | 'malformed';

/**
 * The typed outcome of {@link decodeBulkDump}. A `v2x` result is the app's
 * first-class, user-visible "v2.x dump — not supported" outcome (§3.5.3) —
 * distinct from a checksum failure and from a silent parse error.
 */
export interface BulkDump {
  /** Which class the stream is (`v3` | `v2x` | `malformed`). */
  class: DumpClass;
  /** The unpacked memory bytes (8192 for v3, 4096 for v2x, else what was received). */
  data: Uint8Array;
  /** The device's MP2 (SysEx unit ID) from the header, when a valid header is present. */
  mp2: number | null;
  /** v3 only: whether the embedded NVRCSUM verifies (§3.2). Absent for `v2x`/`malformed`. */
  checksumOk?: boolean;
  /** `malformed` only: a human-readable reason, e.g. the length received. */
  reason?: string;
}

function toBytes(src: ArrayLike<number>, start: number, end: number): Uint8Array {
  const out = new Uint8Array(end - start);
  for (let i = 0; i < out.length; i++) out[i] = src[start + i];
  return out;
}

/**
 * Decode a complete bulk-dump SysEx message and classify it (§3.5).
 *
 * `sysex` is one complete `F0 … F7` message. The header is checked first
 * (`F0 07 <MP2> 4D 07`; the MP2 byte is accepted freely, matching the
 * firmware's `$00`-wildcard rule, §4.1.1). Classification is then by data
 * length alone (the dump header has no count field, §3.5.1):
 *
 * - exactly 16384 data bytes (8192 unpacked) → `v3`: its NVRCSUM is verified
 *   (§3.2) and the unpacked region returned with `checksumOk`;
 * - exactly 8192 data bytes (4096 unpacked) → `v2x`: a v2.x image, returned
 *   for the caller to refuse — no checksum is applied to a v2.x payload
 *   (it has no `NVRCSUM` at offset 8114, §3.5.2);
 * - any other length, a stream ending on an unpaired nibble, or a
 *   non-MIDIBoard header → `malformed`: refused, never written to a device.
 */
export function decodeBulkDump(sysex: ArrayLike<number>): BulkDump {
  const msg = sysex;
  const len = msg.length;
  if (len < HEADER_SIZE + 1 || msg[0] !== SOX || msg[len - 1] !== EOX) {
    return {
      class: 'malformed',
      data: new Uint8Array(0),
      mp2: null,
      reason: 'not a complete SysEx message (missing SOX, header, or EOX)',
    };
  }
  const mp2 = msg[2];
  const isDump =
    msg[1] === MANUFACTURER_ID && msg[3] === PRODUCT_ID && msg[4] === MSG_BULK_DUMP;
  if (!isDump) {
    return {
      class: 'malformed',
      data: new Uint8Array(0),
      mp2,
      reason: 'header is not a MIDIBoard bulk-dump message (F0 07 <MP2> 4D 07)',
    };
  }
  const dataBytes = len - HEADER_SIZE - 1;
  const dataRegion = toBytes(msg, HEADER_SIZE, len - 1);
  let data: Uint8Array;
  try {
    data = unpackNibbles(dataRegion);
  } catch (error) {
    return {
      class: 'malformed',
      data: new Uint8Array(0),
      mp2,
      reason: dataBytes % 2 !== 0
        ? `ends on an unpaired nibble (${dataBytes} data bytes)`
        : error instanceof Error ? error.message : 'invalid data nibbles',
    };
  }
  if (dataBytes === V3_DATA_NIBBLES) {
    return { class: 'v3', data, mp2, checksumOk: nvrsumMatches(data) };
  }
  if (dataBytes === V2X_DATA_NIBBLES) {
    return { class: 'v2x', data, mp2 };
  }
  return {
    class: 'malformed',
    data,
    mp2,
    reason: `unexpected dump length: ${dataBytes} data bytes — not ${V2X_DATA_NIBBLES} (v2.x) or ${V3_DATA_NIBBLES} (v3)`,
  };
}
