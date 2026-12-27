// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { MidiTransportState } from '../src/transport';
import {
  MIDI_CHANNEL_MAX,
  MIDI_CHANNEL_MIN,
  PROGRAM_CHANGE_STATUS,
  PROGRAM_NUMBER_MAX,
  PROGRAM_NUMBER_MIN,
  buildProgramChangeMessage,
  isSendableTransportState,
  programChangeDescription,
} from '../src/ui/program-change';

describe('buildProgramChangeMessage', () => {
  it('builds the two-byte message for channel and program values', () => {
    expect(Array.from(buildProgramChangeMessage(1, 1))).toEqual([0xc0, 0x00]);
    expect(Array.from(buildProgramChangeMessage(1, 128))).toEqual([0xc0, 0x7f]);
    expect(Array.from(buildProgramChangeMessage(16, 1))).toEqual([0xcf, 0x00]);
    expect(Array.from(buildProgramChangeMessage(16, 128))).toEqual([0xcf, 0x7f]);
    expect(Array.from(buildProgramChangeMessage(3, 42))).toEqual([0xc2, 0x29]);
  });

  it('covers all 16 channels with the C0H status base', () => {
    for (const channel of [1, 8, 15, 16]) {
      const [status] = buildProgramChangeMessage(channel, 1);
      expect(status).toBe(PROGRAM_CHANGE_STATUS + channel - 1);
    }
    expect(MIDI_CHANNEL_MIN).toBe(1);
    expect(MIDI_CHANNEL_MAX).toBe(16);
    expect(PROGRAM_NUMBER_MIN).toBe(1);
    expect(PROGRAM_NUMBER_MAX).toBe(128);
  });

  it('rejects out-of-range and non-integer channel and program values', () => {
    expect(() => buildProgramChangeMessage(0, 1)).toThrow(RangeError);
    expect(() => buildProgramChangeMessage(17, 1)).toThrow(RangeError);
    expect(() => buildProgramChangeMessage(1, 0)).toThrow(RangeError);
    expect(() => buildProgramChangeMessage(1, 129)).toThrow(RangeError);
    expect(() => buildProgramChangeMessage(1.5, 1)).toThrow(RangeError);
    expect(() => buildProgramChangeMessage(1, 1.5)).toThrow(RangeError);
    expect(() => buildProgramChangeMessage(Number.NaN, 1)).toThrow(RangeError);
    expect(() => buildProgramChangeMessage(1, Number.NaN)).toThrow(RangeError);
  });
});

describe('programChangeDescription', () => {
  it('names the channel and program with the exact wire bytes', () => {
    expect(programChangeDescription(3, 42)).toBe('channel 3, program 42 (C2 29)');
    expect(programChangeDescription(1, 1)).toBe('channel 1, program 1 (C0 00)');
    expect(programChangeDescription(16, 128)).toBe('channel 16, program 128 (CF 7F)');
  });
});

describe('isSendableTransportState', () => {
  it('allows sends only once the probe has confirmed the unit', () => {
    expect(isSendableTransportState('ready')).toBe(true);
    for (const state of [
      'idle',
      'requesting',
      'denied',
      'insecure',
      'unsupported',
      'awaiting-ports',
      'probing',
      'device-lost',
      'closed',
    ] satisfies MidiTransportState[]) {
      expect(isSendableTransportState(state), state).toBe(false);
    }
  });
});
