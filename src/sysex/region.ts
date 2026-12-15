// The Setup-memory safe region (docs/memory-layout.md §4.2.2, §1.1).
//
// `$2000`–`$3FFF` is the manual's "only safe region". The firmware never
// bounds-checks a 16-bit address: the *only* address logic in the receive
// path is a high-byte re-map — `$20`–`$3F` is replaced with the NVRAM base
// byte, an identity on the shipped long board (`NVRAM = $2000`) — and any
// other address is read from or written to verbatim. There is **no clamping
// and no rejection** on the device; `$0000`–`$1FFF` is operational memory /
// I/O, `$4000`–`$9FFF` is undefined and revision-dependent, and
// `$A000`–`$FFFF` is read-only EPROM, so the app must clamp its *own*
// addresses to `$2000`–`$3FFF` or a write can crash the unit.
//
// Pure: no DOM, no device.

import { NVRAM_SIZE } from './checksum';

/** Base address of the Setup-memory region (board `$2000`). */
export const REGION_START = 0x2000;

/** Last address of the region (board `$3FFF`, inclusive). */
export const REGION_END = 0x3fff;

/** Exclusive end of the region (`$4000`) — one past `REGION_END`. */
export const REGION_LIMIT = REGION_END + 1;

/**
 * Size of the region in bytes — the same 8192 as `NVRAM_SIZE` (§1.1/§3.1),
 * named for the address range. Single source of truth: `checksum.ts`.
 */
export const REGION_SIZE = NVRAM_SIZE;

/**
 * Clamp a 16-bit address into the safe region `$2000`–`$3FFF` — the
 * protection the device does not do itself (§4.2.2). Any address outside the
 * region maps to the nearest boundary (`$1FFF` → `$2000`, `$4000` → `$3FFF`).
 * A value that does not fit the 16-bit field at all (non-integer, negative,
 * or ≥ `$10000`) is a programming error and throws.
 */
export function clampAddress(address: number): number {
  if (!Number.isInteger(address) || address < 0 || address > 0xffff) {
    throw new RangeError(`clampAddress: ${address} is not a 16-bit address`);
  }
  return Math.min(Math.max(address, REGION_START), REGION_END);
}
