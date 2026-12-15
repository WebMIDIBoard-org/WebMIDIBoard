import { describe, expect, it } from 'vitest';
import { SysexReassembler } from '../src/sysex/reassembler';
import { buildRead } from '../src/sysex/read';
import { buildWrite } from '../src/sysex/write';

// Reassembler (plan step 25): the F0…F7 accumulator core — a message split
// across chunks, several messages in one chunk, strays that belong to no
// SysEx, and reset.

const read14 = buildRead(0x2100, 4, 0x32); // a complete 14-byte Read request
const data256 = new Uint8Array(256);
for (let i = 0; i < data256.length; i++) data256[i] = i & 0xff;
const write526 = buildWrite(0x2000, data256, 0x32); // 14 + 2×256 = 526 bytes

describe('push — basic framing', () => {
  it('returns a complete message pushed whole', () => {
    const reassembler = new SysexReassembler();
    expect(reassembler.push(read14)).toEqual([read14]);
  });

  it('reassembles a message split across several chunks', () => {
    const reassembler = new SysexReassembler();
    expect(reassembler.push(read14.slice(0, 5))).toEqual([]);
    expect(reassembler.push(read14.slice(5, 10))).toEqual([]);
    expect(reassembler.pending).toBe(10);
    expect(reassembler.push(read14.slice(10))).toEqual([read14]);
    expect(reassembler.pending).toBe(0);
  });

  it('reassembles a larger message split unevenly', () => {
    const reassembler = new SysexReassembler();
    expect(reassembler.push(write526.slice(0, 1))).toEqual([]);
    expect(reassembler.push(write526.slice(1, 500))).toEqual([]);
    expect(reassembler.push(write526.slice(500))).toEqual([write526]);
  });

  it('emits a fresh copy, not the internal buffer', () => {
    const reassembler = new SysexReassembler();
    const [msg] = reassembler.push(read14);
    msg[4] ^= 0xff; // corrupt the copy
    expect(reassembler.push(read14)).toEqual([read14]);
  });
});

describe('push — several messages in one chunk', () => {
  it('returns both, in order, for a concatenated chunk', () => {
    const reassembler = new SysexReassembler();
    const chunk = new Uint8Array(read14.length + write526.length);
    chunk.set(read14);
    chunk.set(write526, read14.length);
    expect(reassembler.push(chunk)).toEqual([read14, write526]);
  });

  it('splits the concatenation between chunks too', () => {
    const reassembler = new SysexReassembler();
    const mid = read14.length + 10; // inside the write, after its first 10 bytes
    const chunk = new Uint8Array(read14.length + write526.length);
    chunk.set(read14);
    chunk.set(write526, read14.length);
    expect(reassembler.push(chunk.slice(0, mid))).toEqual([read14]);
    expect(reassembler.push(chunk.slice(mid))).toEqual([write526]);
  });
});

describe('push — bytes that belong to no SysEx', () => {
  it('ignores channel data and status when idle', () => {
    const reassembler = new SysexReassembler();
    expect(reassembler.push([0x90, 0x3c, 0x64, 0x80, 0x90])).toEqual([]);
    expect(reassembler.pending).toBe(0);
  });

  it('ignores a stray EOX when idle', () => {
    const reassembler = new SysexReassembler();
    expect(reassembler.push([0xf7])).toEqual([]);
    expect(reassembler.push(read14)).toEqual([read14]);
  });

  it('drops a half-message when a channel status lands inside it', () => {
    // A non-real-time status terminates a SysEx (the firmware inserts an
    // EOX); the half the app saw is incomplete, so it is dropped.
    const reassembler = new SysexReassembler();
    expect(reassembler.push(read14.slice(0, 8))).toEqual([]);
    expect(reassembler.push([0x90, 0x3c, 0x64])).toEqual([]);
    expect(reassembler.pending).toBe(0);
    expect(reassembler.push(read14)).toEqual([read14]);
  });

  it('drops a half-message and starts afresh on a second SOX', () => {
    const reassembler = new SysexReassembler();
    expect(reassembler.push(read14.slice(0, 8))).toEqual([]);
    expect(reassembler.push(read14)).toEqual([read14]);
  });
});

describe('reset', () => {
  it('drops an in-flight partial message', () => {
    const reassembler = new SysexReassembler();
    reassembler.push(read14.slice(0, 10));
    expect(reassembler.pending).toBe(10);
    reassembler.reset();
    expect(reassembler.pending).toBe(0);
    // and a fresh message still reassembles
    expect(reassembler.push(read14)).toEqual([read14]);
  });

  it('is a no-op when idle', () => {
    const reassembler = new SysexReassembler();
    reassembler.reset();
    expect(reassembler.push(read14)).toEqual([read14]);
  });
});
