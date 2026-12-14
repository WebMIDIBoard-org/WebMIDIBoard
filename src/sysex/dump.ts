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
// Pure: no DOM, no device. This file owns the wire geometry and the encoder;
// the decoder (`decodeBulkDump`) with its v2.x/malformed classification is
// added by the following commit.

import { CHECKSUM_COVERED, CHECKSUM_OFFSET, computeNvrsumRange } from './checksum';
import { packNibbles } from './nibbles';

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
