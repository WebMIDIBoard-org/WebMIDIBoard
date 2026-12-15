// Acknowledge (`7F`) — the only reply to a Write Memory
// (docs/memory-layout.md §4.1.4, §4.1.5).
//
// The complete Ack is the fixed six-byte header with no payload:
// `F0 07 <MP2> 4D 7F F7`. It is the *only* reply to a Write; a Read is
// answered with a Write-framed message instead (never an Ack). There is no
// negative Ack and no other use of `$7F`: a failed or unrecognized message
// gets silence, and the only observable write failure over SysEx is a
// missing Ack within a timeout. Error 40 (Memory Protect) is a panel
// display, never on the wire.
//
// Pure: no DOM, no device.

import { EOX, HEADER_SIZE, MANUFACTURER_ID, PRODUCT_ID, SOX } from './dump';

/** Message type: Acknowledge (the only reply to a Write Memory). */
export const MSG_ACK = 0x7f;

/** Wire length of an Ack: the header plus EOX, no payload. */
export const ACK_SIZE = HEADER_SIZE + 1;

/**
 * A parsed Acknowledge. `mp2` is the device's current Master Parameter 2
 * (SysEx unit ID) from header byte 3 — apply the §4.1.1 match rule before
 * treating it as ours (`$00` on either side matches anything).
 */
export interface Ack {
  /** The device's MP2 (SysEx unit ID) from header byte 3. */
  mp2: number;
}

/**
 * Error 40, "Memory Protect ON" — a *panel display* error, not a wire
 * message (§4.1.5). Every panel-initiated write tests the 6522 PB7 protect
 * line and, when set, displays `40` + "err" until SHFT-CANC. There is **no
 * negative Ack** and no other use of `$7F` over the wire, and the v3.01
 * SysEx write path contains no protect check at all — the only observable
 * write failure is a missing Ack. Exposed as a constant so the app can name
 * the panel state behind a read-back mismatch on a protected unit; it is
 * never parsed out of a reply.
 */
export const ERROR_MEMORY_PROTECT = 40;

/**
 * Parse an Acknowledge message: the fixed six-byte `F0 07 <MP2> 4D 7F F7` of
 * §4.1.4. The fixed bytes (SOX, manufacturer, product, type, EOX) and the
 * exact length are validated; the MP2 byte is accepted freely, matching the
 * firmware's `$00`-wildcard rule (§4.1.1).
 *
 * @returns the parsed `Ack`, or `null` when the message is not one — the
 *   normal outcome for everything else on the wire: a failed or
 *   unrecognized message gets silence, not an error (§4.1.5).
 */
export function parseAck(sysex: ArrayLike<number>): Ack | null {
  const len = sysex.length;
  if (len !== ACK_SIZE) return null;
  if (
    sysex[0] !== SOX ||
    sysex[1] !== MANUFACTURER_ID ||
    sysex[3] !== PRODUCT_ID ||
    sysex[4] !== MSG_ACK ||
    sysex[len - 1] !== EOX
  ) {
    return null;
  }
  return { mp2: sysex[2] };
}
