// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { MockTransport, TransportStateError } from '../src/transport';
import type { MidiTransport, MidiTransportState } from '../src/transport';
import {
  MIDI_CHANNEL_MAX,
  MIDI_CHANNEL_MIN,
  PROGRAM_CHANGE_STATUS,
  PROGRAM_NUMBER_MAX,
  PROGRAM_NUMBER_MIN,
  buildProgramChangeMessage,
  createProgramChangePanel,
  isSendableTransportState,
  programChangeDescription,
} from '../src/ui/program-change';

/** A `MidiTransport` whose state and send behavior a test can steer. */
class TestTransport implements MidiTransport {
  state: MidiTransportState = 'idle';
  sent: Uint8Array[] = [];
  failSend = false;
  private listeners = new Set<(state: MidiTransportState) => void>();

  send(bytes: ArrayLike<number>): void {
    if (this.failSend) throw new TransportStateError(this.state, 'send');
    this.sent.push(new Uint8Array(bytes));
  }
  onMessage(): () => void {
    return () => {};
  }
  onState(callback: (state: MidiTransportState) => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }
  close(): void {
    this.setState('closed');
  }
  setState(next: MidiTransportState): void {
    this.state = next;
    for (const listener of this.listeners) listener(next);
  }
}

describe('buildProgramChangeMessage', () => {
  it('builds the two-byte message for panel channel and program values', () => {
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
  it('allows sends exactly where the transport output is open', () => {
    expect(isSendableTransportState('ready')).toBe(true);
    expect(isSendableTransportState('probing')).toBe(true);
    for (const state of [
      'idle',
      'requesting',
      'denied',
      'insecure',
      'unsupported',
      'awaiting-ports',
      'device-lost',
      'closed',
    ] satisfies MidiTransportState[]) {
      expect(isSendableTransportState(state), state).toBe(false);
    }
  });
});

describe('Program Change panel', () => {
  function statusOf(panel: HTMLElement): HTMLParagraphElement {
    return panel.querySelector<HTMLElement>('[role="status"]') as HTMLParagraphElement;
  }
  function sendButton(panel: HTMLElement): HTMLButtonElement {
    return panel.querySelector('button') as HTMLButtonElement;
  }
  function channelSelect(panel: HTMLElement): HTMLSelectElement {
    return panel.querySelector('select') as HTMLSelectElement;
  }
  function programInput(panel: HTMLElement): HTMLInputElement {
    return panel.querySelector('input') as HTMLInputElement;
  }

  it('is disabled with a disconnected-status line until the transport is ready', () => {
    const transport = new TestTransport();
    const panel = createProgramChangePanel(transport);
    expect(sendButton(panel).disabled).toBe(true);
    expect(channelSelect(panel).disabled).toBe(true);
    expect(programInput(panel).disabled).toBe(true);
    expect(statusOf(panel).textContent).toBe('Connect a unit to send Program Changes.');

    transport.setState('ready');
    expect(sendButton(panel).disabled).toBe(false);
    expect(channelSelect(panel).disabled).toBe(false);
    expect(programInput(panel).disabled).toBe(false);
    expect(statusOf(panel).textContent).toBe('');
  });

  it('re-disables on device loss and re-enables on re-probe', () => {
    const transport = new TestTransport();
    transport.setState('ready');
    const panel = createProgramChangePanel(transport);
    expect(sendButton(panel).disabled).toBe(false);

    transport.setState('device-lost');
    expect(sendButton(panel).disabled).toBe(true);
    expect(statusOf(panel).textContent).toBe('Connect a unit to send Program Changes.');

    transport.setState('probing');
    expect(sendButton(panel).disabled).toBe(false);
  });

  it('sends the exact Program Change bytes for the picked channel and program', () => {
    const transport = new TestTransport();
    transport.setState('ready');
    const panel = createProgramChangePanel(transport);
    channelSelect(panel).value = '3';
    channelSelect(panel).dispatchEvent(new Event('change'));
    programInput(panel).value = '42';
    programInput(panel).dispatchEvent(new Event('input'));
    sendButton(panel).click();

    expect(transport.sent).toHaveLength(1);
    expect(Array.from(transport.sent[0])).toEqual([0xc2, 0x29]);
    expect(statusOf(panel).textContent).toBe(
      'Sent channel 3, program 42 (C2 29). Session-only: not written to the device.',
    );
  });

  it('sends through a real MockTransport byte-for-byte', () => {
    const transport = new MockTransport(); // starts ready
    const panel = createProgramChangePanel(transport, { channel: 16, program: 128 });
    expect(channelSelect(panel).value).toBe('16');
    expect(programInput(panel).value).toBe('128');
    sendButton(panel).click();
    expect(transport.sent).toHaveLength(1);
    expect(Array.from(transport.sent[0])).toEqual([0xcf, 0x7f]);
  });

  it('disables sending and explains invalid program numbers', () => {
    const transport = new TestTransport();
    transport.setState('ready');
    const panel = createProgramChangePanel(transport);

    for (const value of ['0', '129', '12.5', '']) {
      programInput(panel).value = value;
      programInput(panel).dispatchEvent(new Event('input'));
      expect(sendButton(panel).disabled, value).toBe(true);
    }
    expect(statusOf(panel).textContent).toBe('Program number must be an integer 1–128.');

    programInput(panel).value = '64';
    programInput(panel).dispatchEvent(new Event('input'));
    expect(sendButton(panel).disabled).toBe(false);
  });

  it('reports a mid-send disconnect instead of throwing', () => {
    const transport = new TestTransport();
    transport.setState('ready');
    transport.failSend = true;
    const panel = createProgramChangePanel(transport);
    sendButton(panel).click();
    expect(transport.sent).toHaveLength(0);
    expect(statusOf(panel).textContent).toBe(
      'The unit disconnected while sending — reconnect to continue.',
    );
  });

  it('persists nothing across sends (session-only)', () => {
    const transport = new TestTransport();
    transport.setState('ready');
    const panel = createProgramChangePanel(transport);
    channelSelect(panel).value = '7';
    programInput(panel).value = '100';
    sendButton(panel).click();
    expect(localStorage.length).toBe(0);
  });
});
