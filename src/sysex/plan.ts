// Write planning — split a region write into the chunked Write messages the
// app should actually send (docs/memory-layout.md §4.2.4, §4.2.3).
//
// The firmware forces no chunking — a single full-region 8192-byte Write is
// legal (16-bit count, no receive-side size bound). Chunking is a
// *reliability* choice: a partial Write (gap timeout, host stall, clobbered
// 32-byte input ring) leaves the stored bytes under a *stale* region
// checksum, so the inconsistent window after a failed message ≈ the chunk
// size; and every Setup-memory Write pays the ~0.2 s whole-region Ack
// regardless of size. §4.2.4 weighs that trade and recommends **512 bytes
// per Write message** — 16 messages for the whole 8192-byte region — and
// says the app should expose chunk size as a setting (tune at gate G2).
//
// Pure: no DOM, no device.

import { clampAddress, REGION_LIMIT } from './region';

/**
 * Recommended default Write chunk size: 512 bytes per Write message
 * (§4.2.4) — 16 messages for the whole 8192-byte region. The value is a
 * corruption-window + pacing-robustness choice, deliberately *not* derived
 * from the 32-byte input ring, and is meant to be a user setting: tune at
 * gate G2 on real hardware.
 */
export const DEFAULT_WRITE_CHUNK_SIZE = 512;

/**
 * One Write message in a plan: the 16-bit `address` to start at and the
 * `bytes` to store from it (≤ the chunk size, contiguous within the
 * planned range).
 */
export interface WriteChunk {
  /** First address written by this chunk (16-bit, inside `$2000`–`$3FFF`). */
  address: number;
  /** The bytes to store from `address`, in order (≤ the chunk size). */
  bytes: Uint8Array;
}

/** Options for {@link planWrites} (all optional; the defaults are §4.2.4's). */
export interface PlanOptions {
  /**
   * Maximum bytes per Write message. Defaults to
   * {@link DEFAULT_WRITE_CHUNK_SIZE} (512). Any 1–65535 value is
   * firmware-legal (§4.2.3); a value outside that range throws.
   */
  chunkSize?: number;
}

/**
 * Plan the chunked Write messages for `bytes` starting at `region` — the
 * split a "write all" must do (§4.2.4). `region` is the 16-bit base
 * address, clamped into the safe region `$2000`–`$3FFF` (§4.2.2).
 *
 * Returns consecutive, non-overlapping {@link WriteChunk}s of at most
 * `chunkSize` bytes (default 512; the §4.2.4 recommendation — 16 chunks for
 * the whole region) whose data covers `bytes` in order; the last chunk is
 * the remainder. The result is what the send loop feeds to `buildWrite`
 * one message at a time, each awaited on its Ack.
 *
 * An empty `bytes` plans nothing (`[]`). A plan whose last byte would cross
 * the region end (`$4000`) throws — the write is destructive, so it is
 * refused rather than truncated into a crossing message.
 *
 * @throws {RangeError} if `region` does not fit the 16-bit field, the range
 *   would cross the region end, a data byte is not an integer `0`–`255`
 *   (a plan must not silently corrupt the data it covers), or `chunkSize`
 *   is not an integer 1–65535.
 */
export function planWrites(
  region: number,
  bytes: ArrayLike<number>,
  options: PlanOptions = {},
): WriteChunk[] {
  const chunkSize = options.chunkSize ?? DEFAULT_WRITE_CHUNK_SIZE;
  if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > 0xffff) {
    throw new RangeError(
      `planWrites: chunkSize ${chunkSize} must be an integer 1–65535 (the 16-bit ` +
        `count field; 16384+ cannot fit a single Write message, §4.2.3)`,
    );
  }
  const base = clampAddress(region);
  const n = bytes.length;
  if (base + n > REGION_LIMIT) {
    throw new RangeError(
      `planWrites: ${n} bytes at $${base.toString(16).padStart(4, '0')} would cross the ` +
        `region end ($4000) — a write is destructive; shorten it or move its base`,
    );
  }
  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    if (!Number.isInteger(b) || b < 0 || b > 0xff) {
      throw new RangeError(
        `planWrites: data byte ${i} (${b}) is not an 8-bit value — a plan must not ` +
          `silently corrupt the data it covers`,
      );
    }
  }
  if (n === 0) return [];
  const src = Uint8Array.from(bytes);
  const chunks: WriteChunk[] = [];
  for (let offset = 0; offset < n; offset += chunkSize) {
    const len = Math.min(chunkSize, n - offset);
    const data = new Uint8Array(len);
    data.set(src.subarray(offset, offset + len));
    chunks.push({ address: base + offset, bytes: data });
  }
  return chunks;
}
