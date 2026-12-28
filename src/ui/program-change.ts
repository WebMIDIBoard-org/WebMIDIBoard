// General-MIDI Program Change message helpers (plan R27).
//
// A two-byte general-MIDI Program Change carries status `C0H + channel − 1`
// with data `program − 1` — the same door a sequencer uses
// (docs/editing-capabilities.md §5.7):
//
//   - a channel that matches the unit's receive Program Change setting
//     (Master Parameter 1: that channel, or 99 = all channels) can be read
//     as a Setup change;
//   - otherwise the message reaches instruments downstream of the board
//     only through MIDI MERGE.
//
// The docs do not settle whether a Program Change on the mapped channel is
// *also* forwarded with the merge; confirming that is a hardware check.
//
// The bin-bank editor (src/ui/bin-banks.ts) builds these messages for its
// per-bin **Select on unit** action: it passes the bin's Setup number (1–99)
// as the program number, so the data byte on the wire is `setup − 1` — the
// exact byte the unit's bin stores. The send itself rides the capture
// controller's session recorder (`CaptureController.sendProgramChange`), so
// it appears in the recorded `.log` — the traffic that may explain a
// hardware result. It is allowed only while the transport is `ready` and the
// app is not busy. The board answers nothing on the wire for a PC, and the
// receiving reassembler drops non-SysEx input bytes, so a PC can only be
// *sent*, never observed back.
//
// Semantics: session-only. Nothing here persists anything in browser storage
// and nothing writes device memory.

import type { MidiTransportState } from '../transport';

/** General-MIDI Program Change status base (`C0H` = channel 1). */
export const PROGRAM_CHANGE_STATUS = 0xc0;

/** General-MIDI channel numbers: 1–16 (docs/editing-capabilities.md §3.8). */
export const MIDI_CHANNEL_MIN = 1;
export const MIDI_CHANNEL_MAX = 16;

/** Program numbers: 1–128 as entered (the wire value is number − 1). */
export const PROGRAM_NUMBER_MIN = 1;
export const PROGRAM_NUMBER_MAX = 128;

/**
 * The two-byte Program Change message for a channel and program number:
 * status `C0H + (channel − 1)`, data `program − 1`
 * (channel 3, program 42 → `C2 29`).
 * @throws {RangeError} on a non-integer value or a value outside
 *   `MIDI_CHANNEL_MIN`–`MIDI_CHANNEL_MAX` / `PROGRAM_NUMBER_MIN`–`PROGRAM_NUMBER_MAX`.
 */
export function buildProgramChangeMessage(channel: number, program: number): Uint8Array {
  if (!Number.isInteger(channel) || channel < MIDI_CHANNEL_MIN || channel > MIDI_CHANNEL_MAX) {
    throw new RangeError(`MIDI channel must be an integer ${MIDI_CHANNEL_MIN}–${MIDI_CHANNEL_MAX}, got ${channel}`);
  }
  if (!Number.isInteger(program) || program < PROGRAM_NUMBER_MIN || program > PROGRAM_NUMBER_MAX) {
    throw new RangeError(`Program number must be an integer ${PROGRAM_NUMBER_MIN}–${PROGRAM_NUMBER_MAX}, got ${program}`);
  }
  return new Uint8Array([PROGRAM_CHANGE_STATUS + channel - 1, program - 1]);
}

function hexByte(value: number): string {
  return value.toString(16).toUpperCase().padStart(2, '0');
}

/**
 * Human-readable description of a Program Change, with the exact wire bytes,
 * e.g. `channel 3, program 42 (C2 29)`. Takes the same values as
 * {@link buildProgramChangeMessage} (which validates them).
 */
export function programChangeDescription(channel: number, program: number): string {
  const [status, data] = buildProgramChangeMessage(channel, program);
  return `channel ${channel}, program ${program} (${hexByte(status)} ${hexByte(data)})`;
}

/**
 * Whether a Program Change can be sent in the given transport state. Only
 * `ready`: the probe must have confirmed the port is a MIDIBoard. (`probing`
 * no longer qualifies, so a send can never go to a port that has not yet
 * been confirmed; the app's busy lock, checked separately, is what keeps
 * sends off during operations.)
 */
export function isSendableTransportState(state: MidiTransportState): boolean {
  return state === 'ready';
}
