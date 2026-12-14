// Setup-memory checksum — `NVRCSUM` (docs/memory-layout.md §3.1 and §3.2).
//
// A single 16-bit checksum over the whole Setup-memory region. The register
// starts at `$0000` and, for every covered byte, is first rotated left one bit
// (the old bit 15 wraps into bit 0) and then has the byte added, keeping 16
// bits. The rotation is what makes *bit position* (not just byte value)
// significant — `$00` bytes change the register — and what makes transposed
// or single-bit-difference errors detectable (firmware `ADDCKSM`,
// `MB_MATHSUBS.A:782-793`; worked examples in §3.4).
//
// Region geometry (all from §1.1 and §3.1):
//   - the full v3 region is 8192 bytes (`$2000`–`$3FFF`);
//   - the checksum covers the first 8114 bytes (offsets 0–8113);
//   - the checksum is *stored* in the region at offsets 8114 (low byte) and
//     8115 (high byte), and rides along in a dump as ordinary data bytes;
//   - the 76-byte unused tail after it is not covered.
//
// Pure: no DOM, no device. `ArrayLike<number>` accepts `Uint8Array`/`number[]`.

/** Number of bytes the `NVRCSUM` covers (region offsets 0–8113). */
export const CHECKSUM_COVERED = 8114;

/** Region offset of the stored `NVRCSUM` low byte (high byte at +1). */
export const CHECKSUM_OFFSET = CHECKSUM_COVERED;

/** Size of the full v3 Setup-memory region in bytes. */
export const NVRAM_SIZE = 8192;

/**
 * Rotate a 16-bit word left by one bit. The old bit 15 wraps to bit 0 and the
 * low byte's old MSB enters bit 8, so every register position (including
 * `$00` bytes) affects the result. The `x` argument is kept within 16 bits by
 * the caller.
 */
function rotl16(x: number): number {
  return ((x << 1) | (x >> 15)) & 0xffff;
}

/**
 * Run the `NVRCSUM` loop over `bytes[start .. end)`. For each byte the 16-bit
 * register is rotated left one bit, then the byte is added (mod 2^16). The
 * register starts at `$0000`. Returns the 16-bit result.
 */
export function computeNvrsumRange(
  bytes: ArrayLike<number>,
  start: number,
  end: number,
): number {
  let cs = 0;
  for (let i = start; i < end; i++) {
    cs = rotl16(cs);
    cs = (cs + (bytes[i] & 0xff)) & 0xffff;
  }
  return cs;
}

/**
 * Compute the `NVRCSUM` over every byte of `bytes` (the §3.1 loop). Returns
 * the 16-bit checksum; split it with `& 0xff` (low) and `>> 8` (high) to
 * store, low byte first, exactly as `NVRCKSG` does.
 */
export function computeNvrsum(bytes: ArrayLike<number>): number {
  return computeNvrsumRange(bytes, 0, bytes.length);
}

/**
 * Verify a checksum embedded in a region. `region` must hold `covered` covered
 * bytes (offsets 0–`covered-1`) followed by the stored checksum at offsets
 * `covered` (low) and `covered + 1` (high). Returns `true` when the
 * regenerated checksum matches the stored one (§3.2: match = carry set).
 * `covered` defaults to the full-region value (`CHECKSUM_COVERED`).
 */
export function nvrsumMatches(
  region: ArrayLike<number>,
  covered: number = CHECKSUM_COVERED,
): boolean {
  if (region.length < covered + 2) return false;
  const stored = (region[covered] & 0xff) | ((region[covered + 1] & 0xff) << 8);
  return computeNvrsumRange(region, 0, covered) === stored;
}
