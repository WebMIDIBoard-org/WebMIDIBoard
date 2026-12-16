import { describe, expect, it } from 'vitest';
import {
  MAX_DEVICE_GAP_MS,
  MAX_DEVICE_SYSEX_SIZE,
  SysexReassembler,
} from '../src/sysex/reassembler';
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

describe('push — real-time bytes (F8-FF)', () => {
  // Real-time bytes may legally appear anywhere in MIDI; the firmware
  // routes them to a separate queue, and a WebMIDI port may deliver
  // them in-band inside a SysEx stream — they are skipped, not framing.
  const allRealTime = [0xf8, 0xf9, 0xfa, 0xfb, 0xfc, 0xfd, 0xfe, 0xff];

  it('skips a real-time run spliced between chunks of one message', () => {
    const reassembler = new SysexReassembler();
    expect(reassembler.push(read14.slice(0, 5))).toEqual([]);
    expect(reassembler.push(allRealTime)).toEqual([]);
    expect(reassembler.pending).toBe(5);
    expect(reassembler.push(read14.slice(5))).toEqual([read14]);
  });

  it('skips real-time bytes inside a message in one chunk', () => {
    const reassembler = new SysexReassembler();
    const spliced = new Uint8Array(read14.length + allRealTime.length);
    spliced.set(read14.slice(0, 8));
    spliced.set(allRealTime, 8);
    spliced.set(read14.slice(8), 8 + allRealTime.length);
    expect(reassembler.push(spliced)).toEqual([read14]);
  });

  it('skips real-time bytes between messages', () => {
    const reassembler = new SysexReassembler();
    const chunk = new Uint8Array(read14.length * 2 + allRealTime.length);
    chunk.set(read14);
    chunk.set(allRealTime, read14.length);
    chunk.set(read14, read14.length + allRealTime.length);
    expect(reassembler.push(chunk)).toEqual([read14, read14]);
  });

  it('does not let real-time bytes hold an expired message open', () => {
    // The device's gap timer only ticks on the SysEx stream, so a
    // flowing clock stream cannot keep a stalled dump alive.
    let clock = 0;
    const reassembler = new SysexReassembler({ timeoutMs: 100, now: () => clock });
    reassembler.push(read14.slice(0, 5), 0);
    for (const t of [150, 160, 170, 300, 400]) {
      expect(reassembler.push(allRealTime, t)).toEqual([]);
    }
    // the expired half is dead, not waiting for a stalled stream
    expect(reassembler.pending).toBe(0);
  });
});

describe('gap timeout', () => {
  it('defaults to the device 30 s MAXWAIT limit', () => {
    expect(MAX_DEVICE_GAP_MS).toBe(30_000);
  });

  it('drops an expired half-message on the next SysEx byte', () => {
    let clock = 0;
    const reassembler = new SysexReassembler({ timeoutMs: 100, now: () => clock });
    reassembler.push(read14.slice(0, 8), 0);
    clock = 200; // 200 ms of silence > 100 ms limit
    expect(reassembler.push(read14.slice(8))).toEqual([]); // half dropped
    // a fresh message still reassembles
    expect(reassembler.push(read14)).toEqual([read14]);
  });

  it('does not drop a message whose gaps stay under the limit', () => {
    let clock = 0;
    const reassembler = new SysexReassembler({ timeoutMs: 100, now: () => clock });
    reassembler.push(read14.slice(0, 5), 0);
    reassembler.push(read14.slice(5, 10), 90); // 90 ms gap: under the limit
    expect(reassembler.push(read14.slice(10), 180)).toEqual([read14]);
  });

  it('sweep() kills a stalled message from a caller timer', () => {
    let clock = 0;
    const reassembler = new SysexReassembler({ timeoutMs: 100, now: () => clock });
    reassembler.push(read14.slice(0, 8), 0);
    expect(reassembler.sweep(50)).toBe(false);
    clock = 150;
    expect(reassembler.sweep()).toBe(true);
    expect(reassembler.pending).toBe(0);
    expect(reassembler.sweep(151)).toBe(false);
  });

  it('timeoutMs 0 disables the timeout', () => {
    let clock = 0;
    const reassembler = new SysexReassembler({ timeoutMs: 0, now: () => clock });
    reassembler.push(read14.slice(0, 8), 0);
    clock = 1_000_000; // an hour of silence
    expect(reassembler.pending).toBe(8);
    expect(reassembler.push(read14.slice(8))).toEqual([read14]);
  });
});

describe('size guard', () => {
  it('defaults to the largest SysEx the device can carry (14 + 2×65,535)', () => {
    expect(MAX_DEVICE_SYSEX_SIZE).toBe(131_084);
  });

  it('aborts a message that would exceed maxSize', () => {
    const reassembler = new SysexReassembler({ maxSize: 20 });
    // the 14-byte message fits…
    expect(reassembler.push(read14)).toEqual([read14]);
    // …but the 526-byte write never can: aborted, no completion
    expect(reassembler.push(write526)).toEqual([]);
    expect(reassembler.pending).toBe(0);
  });

  it('accepts a message of exactly maxSize', () => {
    const reassembler = new SysexReassembler({ maxSize: read14.length });
    expect(reassembler.push(read14)).toEqual([read14]);
  });

  it('aborts at the guard mid-chunk; a following message must refit', () => {
    const reassembler = new SysexReassembler({ maxSize: 10 });
    const chunk = new Uint8Array(read14.length * 2);
    chunk.set(read14);
    chunk.set(read14, read14.length);
    // each 14-byte message grows to 10 bytes, then the guard fires
    expect(reassembler.push(chunk)).toEqual([]);
    expect(reassembler.pending).toBe(0);
    // and the same message still cannot complete below its true size
    expect(reassembler.push(read14.slice(0, 9))).toEqual([]);
    expect(reassembler.push(read14.slice(9))).toEqual([]);
  });
});

describe('adversarial splits', () => {
  const realTimeEverywhere = new Uint8Array(8).map((_, i) => 0xf8 + i);

  it('reassembles at every one of the 14-byte Read\'s byte boundaries', () => {
    for (let cut = 0; cut <= read14.length; cut++) {
      const reassembler = new SysexReassembler();
      const a = reassembler.push(read14.slice(0, cut));
      const b = reassembler.push(read14.slice(cut));
      expect([...a, ...b], `cut at ${cut}`).toEqual([read14]);
    }
  });

  it('reassembles the 526-byte Write at every byte boundary', () => {
    for (let cut = 0; cut <= write526.length; cut++) {
      const reassembler = new SysexReassembler();
      const a = reassembler.push(write526.slice(0, cut));
      const b = reassembler.push(write526.slice(cut));
      expect([...a, ...b], `cut at ${cut}`).toEqual([write526]);
    }
  });

  it('reassembles the Write fed one byte per push', () => {
    const reassembler = new SysexReassembler();
    const out: Uint8Array[] = [];
    for (const byte of write526) out.push(...reassembler.push([byte]));
    expect(out).toEqual([write526]);
  });

  it('splits the Read byte by byte across chunks of 1 and 2', () => {
    for (const step of [1, 2]) {
      const reassembler = new SysexReassembler();
      const out: Uint8Array[] = [];
      for (let i = 0; i < read14.length; i += step)
        out.push(...reassembler.push(read14.slice(i, i + step)));
      expect(out, `step ${step}`).toEqual([read14]);
    }
  });

  it('returns both messages for a concatenated chunk cut at every boundary', () => {
    const pair = new Uint8Array(read14.length + write526.length);
    pair.set(read14);
    pair.set(write526, read14.length);
    for (let cut = 0; cut <= pair.length; cut++) {
      const reassembler = new SysexReassembler();
      const a = reassembler.push(pair.slice(0, cut));
      const b = reassembler.push(pair.slice(cut));
      expect([...a, ...b], `cut at ${cut}`).toEqual([read14, write526]);
    }
  });

  it('survives a real-time byte spliced at every position of the Write', () => {
    for (let pos = 0; pos <= write526.length; pos++) {
      const spliced = new Uint8Array(write526.length + 1);
      spliced.set(write526.slice(0, pos));
      spliced[pos] = 0xf8 + (pos % 8);
      spliced.set(write526.slice(pos), pos + 1);
      const reassembler = new SysexReassembler();
      expect(reassembler.push(spliced), `real-time at ${pos}`).toEqual([write526]);
    }
  });

  it('survives a real-time run interleaved at every boundary of the Write', () => {
    for (let cut = 0; cut <= write526.length; cut++) {
      const reassembler = new SysexReassembler();
      const a = reassembler.push(write526.slice(0, cut));
      const mid = reassembler.push(realTimeEverywhere);
      const b = reassembler.push(write526.slice(cut));
      expect([...a, ...mid, ...b], `real-time run at ${cut}`).toEqual([write526]);
    }
  });

  it('keeps the half alive under a fast stream: 1-byte chunks with 1 ms stamps', () => {
    // Default 30 s gap limit vs. per-byte timestamps well inside it.
    const reassembler = new SysexReassembler();
    const out: Uint8Array[] = [];
    for (let i = 0; i < write526.length; i++)
      out.push(...reassembler.push([write526[i]], 1000 + i));
    expect(out).toEqual([write526]);
  });

  it('drops one half, then reassembles the next of three concatenated messages', () => {
    const triple = new Uint8Array(read14.length * 3);
    triple.set(read14);
    triple.set(read14, read14.length);
    triple.set(read14, read14.length * 2);
    // kill the middle message with a channel status, mid-byte
    triple[read14.length + 6] = 0x90; // a Note On where a data byte was
    const reassembler = new SysexReassembler();
    expect(reassembler.push(triple)).toEqual([read14, read14]);
  });
});
