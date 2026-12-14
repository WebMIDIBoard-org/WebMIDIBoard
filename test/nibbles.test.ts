import { describe, expect, it } from 'vitest';
import { packNibbles, unpackNibbles } from '../src/sysex/nibbles';

// Nibble packing (plan step 23). The MIDIBoard sends every Setup-memory byte
// as two 4-bit MIDI data bytes, high nibble first; the vectors below are the
// worked examples from docs/memory-layout.md plus hand-built round trips.
describe('packNibbles', () => {
  it('splits each byte into high-then-low nibble (the §4.2.1 tiny-region example)', () => {
    // §4.2.1 hex example: region $02 $01 $81 $03 -> data 00 02 00 01 08 01 00 03.
    expect(Array.from(packNibbles([0x02, 0x01, 0x81, 0x03]))).toEqual([
      0x00, 0x02, 0x00, 0x01, 0x08, 0x01, 0x00, 0x03,
    ]);
  });

  it('packs a single byte with a high-nibble bit set', () => {
    expect(Array.from(packNibbles([0x81]))).toEqual([0x08, 0x01]);
  });

  it('packs 0x00 and 0xff edge values', () => {
    expect(Array.from(packNibbles([0x00, 0xff]))).toEqual([0x00, 0x00, 0x0f, 0x0f]);
  });

  it('produces an empty array for an empty input', () => {
    expect(Array.from(packNibbles([]))).toEqual([]);
  });

  it('masks the low byte when a value above 0xff is passed', () => {
    expect(Array.from(packNibbles([0x181]))).toEqual([0x08, 0x01]);
  });
});

describe('unpackNibbles', () => {
  it('recombines a high/low nibble pair into a byte', () => {
    expect(Array.from(unpackNibbles([0x08, 0x01]))).toEqual([0x81]);
  });

  it('reverses the §4.2.1 tiny-region data back into the region bytes', () => {
    expect(Array.from(unpackNibbles([0x00, 0x02, 0x00, 0x01, 0x08, 0x01, 0x00, 0x03]))).toEqual(
      [0x02, 0x01, 0x81, 0x03],
    );
  });

  it('round-trips all 256 byte values', () => {
    const all = new Uint8Array(256).map((_, i) => i);
    expect(Array.from(unpackNibbles(packNibbles(all)))).toEqual(Array.from(all));
  });

  it('throws on an odd data-byte count (unpaired high nibble)', () => {
    expect(() => unpackNibbles([0x08, 0x01, 0x08])).toThrow(/odd data-byte count/);
  });

  it('throws when a data byte is not a 4-bit value', () => {
    expect(() => unpackNibbles([0x08, 0x10])).toThrow(/not a 4-bit nibble/);
    expect(() => unpackNibbles([0x1f, 0x01])).toThrow(/not a 4-bit nibble/);
  });

  it('throws on a single stray data byte', () => {
    expect(() => unpackNibbles([0x05])).toThrow(/odd data-byte count/);
  });
});
