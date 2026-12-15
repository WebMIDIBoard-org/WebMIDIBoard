// Incoming-message reassembly for the MIDIBoard's SysEx channel (plan step 25).
//
// WebMIDI hands the app *chunks*, not messages: a single `midimessage`
// event can hold part of a SysEx, several back-to-back SysEx messages, or
// ordinary channel traffic (docs/editing-capabilities.md §6.4).
// `SysexReassembler` accumulates raw bytes into complete `F0 … F7`
// messages:
//
//   - a message opened by SOX `$F0` is accumulated byte by byte and
//     emitted on EOX `$F7`, however the wire chunked it;
//   - messages concatenated in one chunk each come out whole, in order;
//   - a second `$F0` with no EOX in between drops the half-message and
//     starts afresh, and a status byte (channel or system-common) that
//     lands mid-SysEx terminates it: the firmware's own receive path
//     inserts an EOX at that point and acts on the half
//     (`MB_IOSUBS.A:798-808`), but the app cannot tell a half the
//     device acted on from a corrupt half, so a SysEx that is not
//     EOX-terminated is dropped whole;
//   - channel bytes that belong to no SysEx (data, a stray EOX) are
//     ignored.
//
// Pure: no DOM, no device, no timers — the owning code (a later transport
// step) feeds it `push()` and decides what each completed message is.

import { EOX, SOX } from './dump';

/**
 * Reassembles complete SysEx messages (`F0 … F7`) out of raw MIDI byte
 * chunks. See the file header for the framing rules.
 */
export class SysexReassembler {
  private buffer = new Uint8Array(256);
  private length = 0;
  private inMessage = false;

  /** Bytes buffered for the message in flight (0 when idle). */
  get pending(): number {
    return this.inMessage ? this.length : 0;
  }

  /**
   * Feed a chunk of incoming MIDI bytes. Returns the SysEx messages
   * completed by this chunk, in order — each a copy, safe to retain.
   */
  push(bytes: ArrayLike<number>): Uint8Array[] {
    const out: Uint8Array[] = [];
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (b === SOX) {
        // Opens a message; if one is already open it never saw its EOX
        // and is dropped in favour of the fresh start.
        this.length = 0;
        this.inMessage = true;
        this.append(b);
        continue;
      }
      if (!this.inMessage) continue; // channel data, stray EOX, …
      if (b === EOX) {
        this.append(b);
        out.push(this.emit());
        continue;
      }
      if (b < 0x80) {
        this.append(b); // SysEx data byte
        continue;
      }
      // 0x80-0xFF: real-time or other status — a SysEx cannot legally
      // continue past it, so the half-message is dropped (which way the
      // high statuses are treated is decided once real-time handling
      // lands, plan step 25).
      this.reset();
    }
    return out;
  }

  /** Drop any in-flight partial message. */
  reset(): void {
    this.length = 0;
    this.inMessage = false;
  }

  private append(b: number): void {
    if (this.length === this.buffer.length) this.grow();
    this.buffer[this.length++] = b;
  }

  /** The buffered bytes as a fresh copy; the reassembler returns to idle. */
  private emit(): Uint8Array {
    const msg = this.buffer.slice(0, this.length);
    this.length = 0;
    this.inMessage = false;
    return msg;
  }

  private grow(): void {
    const next = new Uint8Array(this.buffer.length * 2);
    next.set(this.buffer);
    this.buffer = next;
  }
}
