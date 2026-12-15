// Write Memory (`05`) — the Setup-memory write request (docs/memory-layout.md
// §4.1.3, §4.2.2).
//
// `14 + 2N` bytes (N = data bytes): the common five-byte header with message
// type `05`, the eight address/count nibbles (high byte first, high nibble
// first, §4.2.2), two data nibbles per byte (high first), then EOX `$F7`.
// Every completed byte is stored immediately, and on EOX the device
// recomputes the whole-region NVRCSUM (~0.2 s for a Setup-memory write) and
// sends the six-byte Ack — the only reply a Write gets (§4.1.3/§4.2.3).
//
// A write is *destructive*, so the request geometry is hard-checked: the
// address is clamped into the safe region `$2000`–`$3FFF` (§4.2.2), but a
// write that would cross the region end is rejected rather than truncated,
// and every data byte must already be 8 bits — silently storing a truncated
// value is exactly the corruption this module exists to prevent.
//
// Pure: no DOM, no device.

import { EOX, HEADER_SIZE, MANUFACTURER_ID, PRODUCT_ID, SOX } from './dump';
import { packNibbles } from './nibbles';
import { clampAddress, REGION_LIMIT } from './region';

/** Message type: Write Memory. */
export const MSG_WRITE = 0x05;

/**
 * Validate a SysEx unit ID (header byte 3): an integer in `$00`–`$7F`.
 * `$00` is the wildcard — a `$00` ID matches any unit, and a device whose
 * MP2 is `$00` listens to any unit (§4.1.1). Out of range throws rather than
 * masking: `& 0x7f` would silently re-address the message to the wildcard.
 */
function unitId(mp2: number): number {
  if (!Number.isInteger(mp2) || mp2 < 0 || mp2 > 0x7f) {
    throw new RangeError(
      `buildWrite: mp2 ${mp2} is not a MIDI unit ID ($00–$7F, §4.1.1)`,
    );
  }
  return mp2;
}

/**
 * Build a Write Memory request — `14 + 2N` bytes of §4.1.3:
 * `F0 07 <mp2> 4D 05 <address nibbles> <count nibbles> <data nibbles> F7`.
 *
 * The device stores each completed byte at once and, on EOX, recomputes the
 * whole-region NVRCSUM (~0.2 s per Setup-memory Write, §4.2.3) before sending
 * the Ack; a read-back of the address is the app's verification (§4.1.5).
 *
 * The 16-bit `address` is clamped into the safe region `$2000`–`$3FFF`
 * (§4.2.2), but a write that would cross the region end throws rather than
 * truncate — a write is destructive, so the safe resolution is a smaller
 * request, not a silently partial one. `bytes` may be empty: a zero-count
 * write is legal on the wire and still earns its Ack (§4.1.3). `mp2` is
 * `$00`–`$7F`; `$00` matches any device (§4.1.1).
 *
 * @throws {RangeError} if `address` does not fit the 16-bit field, the write
 *   would cross the region end (`$4000`), a data byte is not an integer
 *   `0`–`255`, or `mp2` is outside `$00`–`$7F`.
 */
export function buildWrite(address: number, bytes: ArrayLike<number>, mp2: number): Uint8Array {
  const addr = clampAddress(address);
  const n = bytes.length;
  if (addr + n > REGION_LIMIT) {
    throw new RangeError(
      `buildWrite: ${n} bytes at $${addr.toString(16).padStart(4, '0')} would cross the ` +
        `region end ($4000) — a write is destructive; shorten it or move its address`,
    );
  }
  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    if (!Number.isInteger(b) || b < 0 || b > 0xff) {
      throw new RangeError(
        `buildWrite: data byte ${i} (${b}) is not an 8-bit value — refusing to store a ` +
          `silently truncated value`,
      );
    }
  }
  const data = packNibbles(bytes); // two data nibbles per byte, high first (§4.2.2)
  const out = new Uint8Array(HEADER_SIZE + 8 + data.length + 1); // 14 + 2N (§4.1.3)
  out[0] = SOX;
  out[1] = MANUFACTURER_ID;
  out[2] = unitId(mp2);
  out[3] = PRODUCT_ID;
  out[4] = MSG_WRITE;
  // Eight nibbles: address high byte, address low byte, count high, count
  // low — each high nibble first (§4.2.2).
  out.set(
    packNibbles([(addr >> 8) & 0xff, addr & 0xff, (n >> 8) & 0xff, n & 0xff]),
    HEADER_SIZE,
  );
  out.set(data, HEADER_SIZE + 8);
  out[HEADER_SIZE + 8 + data.length] = EOX;
  return out;
}
