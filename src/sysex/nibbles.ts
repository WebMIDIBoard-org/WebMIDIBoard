// Nibble packing — the MIDIBoard transfers every Setup-memory byte as two
// 4-bit MIDI data bytes, the most-significant nibble first (firmware
// `SENDNBB` on send, `MIMRGX7`/`MIMRGX8` on receive;
// docs/memory-layout.md §3.1 and §4.2.2). A memory byte `0x81` is the two data
// bytes `0x08`, `0x01`. A 16-bit field (address, count) is eight nibbles —
// high byte first, then low byte — each the same high-nibble-first split.
//
// Pure and synchronous: no DOM, no device, no allocation beyond the output
// buffer. `ArrayLike<number>` accepts both `Uint8Array` and `number[]`.

/**
 * Pack memory bytes into MIDI data bytes: two data bytes per byte, the high
 * nibble first. `0x81` -> `[0x08, 0x01]`. Returns a fresh `Uint8Array` of
 * `2 * bytes.length` bytes, each a 4-bit value (`0`–`15`).
 */
export function packNibbles(bytes: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(bytes.length * 2);
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] & 0xff;
    out[i * 2] = (b >> 4) & 0x0f; // high nibble first
    out[i * 2 + 1] = b & 0x0f; // then low nibble
  }
  return out;
}

/**
 * Unpack MIDI data bytes back into memory bytes: one byte per pair, the first
 * (high) nibble into bits 4–7 and the second (low) nibble into bits 0–3.
 * `0x08`, `0x01` -> `0x81`.
 *
 * Each input byte must be a 4-bit value (`0`–`15`); a value above `0x0f`
 * throws, and an odd byte count (a stream ending on an unpaired high nibble)
 * throws — both are the device-side unpaired-nibble condition it cannot
 * express on the wire (docs/memory-layout.md §3.5.4).
 */
export function unpackNibbles(data: ArrayLike<number>): Uint8Array {
  if (data.length % 2 !== 0) {
    throw new Error(
      `unpackNibbles: odd data-byte count (${data.length}) — a stream cannot end on an unpaired nibble`,
    );
  }
  const out = new Uint8Array(data.length / 2);
  for (let i = 0; i < out.length; i++) {
    const hi = data[i * 2];
    const lo = data[i * 2 + 1];
    if (hi > 0x0f || lo > 0x0f) {
      throw new Error(
        `unpackNibbles: data byte ${i * 2} (0x${(hi > 0x0f ? hi : lo).toString(16)}) is not a 4-bit nibble`,
      );
    }
    out[i] = ((hi & 0x0f) << 4) | (lo & 0x0f);
  }
  return out;
}
