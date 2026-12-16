// Incoming-message reassembly for the MIDIBoard's SysEx channel (plan step 25).
//
// WebMIDI hands the app *chunks*, not messages: a single `midimessage`
// event can hold part of a SysEx, several back-to-back SysEx messages,
// stray real-time bytes, or ordinary channel traffic
// (docs/editing-capabilities.md §6.4). `SysexReassembler` accumulates
// raw bytes into complete `F0 … F7` messages:
//
//   - a message opened by SOX `$F0` is accumulated byte by byte and
//     emitted on EOX `$F7`, however the wire chunked it;
//   - messages concatenated in one chunk each come out whole, in order;
//   - real-time bytes `$F8`-`$FF` are skipped wherever they appear. The
//     firmware routes them to a separate queue and transmits them,
//     keeping them out of the SysEx stream (`MB_IOSUBS.A:704-717`); a
//     WebMIDI port may still deliver them in-band, and they never hold
//     a message open — the device's own 30 s gap timer ignores them too
//     (it only ticks while the SysEx queue is empty, §4.2.3);
//   - a second `$F0` with no EOX in between drops the half-message and
//     starts afresh, and a non-real-time status byte (channel or
//     system-common) that lands mid-SysEx terminates it: the firmware's
//     receive path inserts an EOX at that point and acts on the half
//     (`MB_IOSUBS.A:798-808`), but the app cannot tell a half the
//     device acted on from a corrupt half, so a SysEx that is not
//     EOX-terminated is dropped whole;
//   - channel bytes that belong to no SysEx (data, a stray EOX) are
//     ignored;
//   - a **size guard** aborts a message once it would exceed `maxSize`
//     (default `MAX_DEVICE_SYSEX_SIZE`: 14 + 2×65,535 = 131,084, the
//     largest SysEx the device's own protocol can carry, §4.2.3), so a
//     runaway stream cannot grow the buffer without bound;
//   - a **gap timeout** drops a message if the SysEx stream is quiet
//     for longer than `timeoutMs` (default `MAX_DEVICE_GAP_MS`: 30 s,
//     the device's own `MAXWAIT` limit, §4.2.3) — the device displays
//     "Sy Ec  t IME" and resets its receiver at the same moment, so
//     waiting any longer could only accumulate garbage.
//
// Pure: no DOM, no device, no timers — time is injected (the `now`
// option, or the `time` argument on `push`/`sweep`), and a caller that
// has nothing to feed calls `sweep()` from its own clock to let an
// expired half-message die.

import { EOX, SOX } from './dump';

/**
 * Largest SysEx the device's own protocol can carry: a Read or Write
 * naming the maximum 65,535 data bytes is 14 + 2N = 131,084 bytes
 * (§4.2.3). The reassembler is allowed to hold exactly one such
 * message; beyond it the stream is aborted.
 */
export const MAX_DEVICE_SYSEX_SIZE = 14 + 2 * 0xffff; // 131,084

/**
 * The device's inter-byte gap limit as a millisecond budget: `MAXWAIT`
 * is 30 s in v3.01 (`MIDIBORD.A:274`; 5 s in v3.0) and the gap between
 * the v3.01 and v3.0 units is what a stalled transfer must survive.
 * @see MAX_DEVICE_SYSEX_SIZE
 */
export const MAX_DEVICE_GAP_MS = 30 * 1000;

export interface SysexReassemblerOptions {
  /**
   * Maximum total message size in bytes (SOX through EOX inclusive);
   * a message that would exceed it is aborted and dropped.
   * @default MAX_DEVICE_SYSEX_SIZE
   */
  maxSize?: number;
  /**
   * Drop the message in flight if the SysEx stream (not real-time
   * bytes) is quiet for this long; `0` disables the timeout.
   * @default MAX_DEVICE_GAP_MS
   */
  timeoutMs?: number;
  /**
   * Millisecond clock consulted for the gap timeout; defaults to
   * `Date.now`. Inject a fake one in tests.
   */
  now?: () => number;
}

/**
 * Reassembles complete SysEx messages (`F0 … F7`) out of raw MIDI byte
 * chunks. See the file header for the framing rules.
 */
export class SysexReassembler {
  private maxSize: number;
  private timeoutMs: number;
  private now: () => number;

  private buffer = new Uint8Array(256);
  private length = 0;
  private inMessage = false;
  /** Time of the last SysEx byte of the message in flight (0 = none). */
  private lastByteAt = 0;

  constructor(options: SysexReassemblerOptions = {}) {
    this.maxSize = options.maxSize ?? MAX_DEVICE_SYSEX_SIZE;
    this.timeoutMs = options.timeoutMs ?? MAX_DEVICE_GAP_MS;
    this.now = options.now ?? Date.now;
  }

  /** Bytes buffered for the message in flight (0 when idle). */
  get pending(): number {
    return this.inMessage ? this.length : 0;
  }

  /**
   * Feed a chunk of incoming MIDI bytes, timestamped with `time`
   * (defaults to the `now` clock). Returns the SysEx messages
   * completed by this chunk, in order — each a copy, safe to retain.
   * A message in flight that already outlived the gap timeout is
   * dropped before the chunk is read.
   */
  push(bytes: ArrayLike<number>, time?: number): Uint8Array[] {
    const t = time ?? this.now();
    const out: Uint8Array[] = [];
    if (this.isExpired(t)) this.reset();
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (b === SOX) {
        // Opens a message; if one is already open it never saw its EOX
        // and is dropped in favour of the fresh start.
        this.length = 0;
        this.inMessage = true;
        this.append(b, t);
        continue;
      }
      if (!this.inMessage) continue; // channel data, stray EOX, …
      if (b === EOX) {
        if (this.append(b, t)) out.push(this.emit(t));
        continue;
      }
      if (b >= 0xf8) continue; // real-time: skipped, timer untouched
      if (b < 0x80) {
        this.append(b, t); // SysEx data byte (or: size guard aborts)
        continue;
      }
      // 0x80-0xF7 high status (channel, or system-common $F1-$F6): a
      // SysEx cannot legally continue past it — drop the half.
      this.reset();
    }
    return out;
  }

  /**
   * Check the gap timeout without feeding bytes — for a caller that
   * runs a timer. Returns `true` if an expired half-message was
   * dropped.
   */
  sweep(time?: number): boolean {
    const t = time ?? this.now();
    if (!this.isExpired(t)) return false;
    this.reset();
    return true;
  }

  /** Drop any in-flight partial message. */
  reset(): void {
    this.length = 0;
    this.inMessage = false;
    this.lastByteAt = 0;
  }

  private isExpired(t: number): boolean {
    return (
      this.inMessage && this.timeoutMs > 0 && t - this.lastByteAt > this.timeoutMs
    );
  }

  /** Append if within the size guard; returns `false` (aborted) otherwise. */
  private append(b: number, t: number): boolean {
    if (this.length + 1 > this.maxSize) {
      this.reset();
      return false;
    }
    if (this.length === this.buffer.length) this.grow();
    this.buffer[this.length++] = b;
    this.lastByteAt = t;
    return true;
  }

  /** The buffered bytes as a fresh copy; the reassembler returns to idle. */
  private emit(t: number): Uint8Array {
    const msg = this.buffer.slice(0, this.length);
    this.length = 0;
    this.inMessage = false;
    this.lastByteAt = t;
    return msg;
  }

  private grow(): void {
    const next = new Uint8Array(this.buffer.length * 2);
    next.set(this.buffer);
    this.buffer = next;
  }
}
