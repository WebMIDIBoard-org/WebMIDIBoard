// Read Memory (`06`) — the Setup-memory read request (docs/memory-layout.md
// §4.1.2, §4.2.2).
//
// A fixed 14-byte message: the common five-byte header with message type
// `06`, the eight address/count nibbles (high byte first, high nibble first
// within each byte, §4.2.2), then EOX `$F7`. The device answers a Read with
// a *Write-framed* message — `F0 07 <MP2> 4D 05` + the echoed address/count
// nibbles + two data nibbles per byte, high first + EOX — never an Ack
// (§4.1.2/§4.1.4). The device does no bounds check: it will happily read any
// 16-bit address, so the app keeps its own requests inside the safe region
// via `clampAddress` (§4.2.2).
//
// Pure: no DOM, no device.

import { EOX, HEADER_SIZE, MANUFACTURER_ID, PRODUCT_ID, SOX } from './dump';
import { packNibbles } from './nibbles';
import { clampAddress, REGION_LIMIT } from './region';

/** Message type: Read Memory. */
export const MSG_READ = 0x06;

/**
 * Validate a SysEx unit ID (header byte 3): an integer in `$00`–`$7F`.
 * `$00` is the wildcard — a `$00` ID matches any unit, and a device whose
 * MP2 is `$00` listens to any unit (§4.1.1). Out of range throws rather than
 * masking: `& 0x7f` would silently re-address the message to the wildcard.
 */
function unitId(mp2: number): number {
  if (!Number.isInteger(mp2) || mp2 < 0 || mp2 > 0x7f) {
    throw new RangeError(
      `buildRead: mp2 ${mp2} is not a MIDI unit ID ($00–$7F, §4.1.1)`,
    );
  }
  return mp2;
}

/**
 * Build a Read Memory request — the fixed 14-byte message of §4.1.2:
 * `F0 07 <mp2> 4D 06 <address nibbles> <count nibbles> F7`.
 *
 * The 16-bit `address` is clamped into the safe region `$2000`–`$3FFF`
 * (§4.2.2 — the device will not do it for you), and the 16-bit `count` is
 * clamped so the read stays inside the region: a read is not destructive, so
 * the safe resolution of an over-long request is fewer bytes (100 bytes
 * requested at `$3FE0` read the 32 bytes that remain to `$3FFF`). A `count`
 * of `0` is legal on the wire and produces a header-only reply (§4.1.2).
 * `mp2` is the device's current Master Parameter 2 in header byte 3; `$00`
 * matches any device (§4.1.1).
 *
 * @throws {RangeError} if `address` or `count` does not fit the 16-bit
 *   field, or `mp2` is outside `$00`–`$7F`.
 */
export function buildRead(address: number, count: number, mp2: number): Uint8Array {
  const addr = clampAddress(address);
  if (!Number.isInteger(count) || count < 0 || count > 0xffff) {
    throw new RangeError(`buildRead: count ${count} is not a 16-bit value`);
  }
  const n = Math.min(count, REGION_LIMIT - addr); // keep the read in the region
  const out = new Uint8Array(HEADER_SIZE + 8 + 1); // fixed 14 bytes (§4.1.2)
  out[0] = SOX;
  out[1] = MANUFACTURER_ID;
  out[2] = unitId(mp2);
  out[3] = PRODUCT_ID;
  out[4] = MSG_READ;
  // Eight nibbles: address high byte, address low byte, count high, count
  // low — each high nibble first (§4.2.2).
  out.set(
    packNibbles([(addr >> 8) & 0xff, addr & 0xff, (n >> 8) & 0xff, n & 0xff]),
    HEADER_SIZE,
  );
  out[HEADER_SIZE + 8] = EOX;
  return out;
}
