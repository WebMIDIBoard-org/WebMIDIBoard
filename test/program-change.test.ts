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
  type ProgramChangeSender,
} from '../src/ui/program-change';

/** A `ProgramChangeSender` whose state, busy flag, and send result a test can steer. */
class TestSender implements ProgramChangeSender {
  state: MidiTransportState = 'idle';
  busy = false;
  sent: Uint8Array[] = [];
  failSend = false;
  private listeners = new Set<() => void>();

  send(message: Uint8Array): void {
    if (this.busy) throw new TransportStateError(this.state, 'send');
    if (this.state !== 'ready') throw new TransportStateError(this.state, 'send');
    if (this.failSend) throw new TransportStateError(this.state, 'send');
    this.sent.push(message);
  }
  onChange(callback: () => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }
  setState(next: MidiTransportState): void {
    this.state = next;
    this.notify();
  }
  setBusy(busy: boolean): void {
    this.busy = busy;
    this.notify();
  }
  /** Re-fire the change listeners (a re-render without a state change). */
  notify(): void {
    for (const listener of this.listeners) listener();
  }
}

/** Adapt a plain `MidiTransport` (no busy concept) to the panel's sender. */
function transportSender(transport: MidiTransport): ProgramChangeSender {
  return {
    get state() {
      return transport.state;
    },
    busy: false,
    send: (message) => transport.send(message),
    onChange: (callback) => transport.onState(() => callback()),
  };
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
    const sender = new TestSender();
    const panel = createProgramChangePanel(sender);
    expect(sendButton(panel).disabled).toBe(true);
    expect(channelSelect(panel).disabled).toBe(true);
    expect(programInput(panel).disabled).toBe(true);
    expect(statusOf(panel).textContent).toBe('Connect a unit to send Program Changes.');

    sender.setState('ready');
    expect(sendButton(panel).disabled).toBe(false);
    expect(channelSelect(panel).disabled).toBe(false);
    expect(programInput(panel).disabled).toBe(false);
    expect(statusOf(panel).textContent).toBe('');
  });

  it('stays disabled while probing, before the port is confirmed to be a MIDIBoard', () => {
    const sender = new TestSender();
    sender.setState('probing');
    const panel = createProgramChangePanel(sender);
    expect(sendButton(panel).disabled).toBe(true);
    expect(statusOf(panel).textContent).toBe('Connect a unit to send Program Changes.');

    sender.setState('ready');
    expect(sendButton(panel).disabled).toBe(false);
  });

  it('re-disables on device loss and re-enables when ready again', () => {
    const sender = new TestSender();
    sender.setState('ready');
    const panel = createProgramChangePanel(sender);
    expect(sendButton(panel).disabled).toBe(false);

    sender.setState('device-lost');
    expect(sendButton(panel).disabled).toBe(true);
    expect(statusOf(panel).textContent).toBe('Connect a unit to send Program Changes.');

    sender.setState('probing');
    expect(sendButton(panel).disabled).toBe(true);

    sender.setState('ready');
    expect(sendButton(panel).disabled).toBe(false);
  });

  it('locks all controls with a busy message while the app is busy, then re-enables', () => {
    const sender = new TestSender();
    sender.setState('ready');
    const panel = createProgramChangePanel(sender);
    expect(sendButton(panel).disabled).toBe(false);

    sender.setBusy(true);
    expect(sendButton(panel).disabled).toBe(true);
    expect(channelSelect(panel).disabled).toBe(true);
    expect(programInput(panel).disabled).toBe(true);
    expect(statusOf(panel).textContent).toBe(
      'The app is busy — Program Change sending is locked until the current operation finishes.',
    );

    sender.setBusy(false);
    expect(sendButton(panel).disabled).toBe(false);
    expect(channelSelect(panel).disabled).toBe(false);
    expect(programInput(panel).disabled).toBe(false);
    expect(statusOf(panel).textContent).toBe('');
  });

  it('sends the exact Program Change bytes for the picked channel and program', () => {
    const sender = new TestSender();
    sender.setState('ready');
    const panel = createProgramChangePanel(sender);
    channelSelect(panel).value = '3';
    channelSelect(panel).dispatchEvent(new Event('change'));
    programInput(panel).value = '42';
    programInput(panel).dispatchEvent(new Event('input'));
    sendButton(panel).click();

    expect(sender.sent).toHaveLength(1);
    expect(Array.from(sender.sent[0])).toEqual([0xc2, 0x29]);
    expect(statusOf(panel).textContent).toBe('Sent channel 3, program 42 (C2 29) to the unit.');
  });

  it('sends through a real MockTransport byte-for-byte', () => {
    const transport = new MockTransport(); // starts ready
    const panel = createProgramChangePanel(transportSender(transport), { channel: 16, program: 128 });
    expect(channelSelect(panel).value).toBe('16');
    expect(programInput(panel).value).toBe('128');
    sendButton(panel).click();
    expect(transport.sent).toHaveLength(1);
    expect(Array.from(transport.sent[0])).toEqual([0xcf, 0x7f]);
  });

  it('disables sending and explains invalid program numbers', () => {
    const sender = new TestSender();
    sender.setState('ready');
    const panel = createProgramChangePanel(sender);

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

  it('reports a refused send instead of throwing', () => {
    const sender = new TestSender();
    sender.setState('ready');
    sender.failSend = true;
    const panel = createProgramChangePanel(sender);
    sendButton(panel).click();
    expect(sender.sent).toHaveLength(0);
    expect(statusOf(panel).textContent).toBe(
      'The unit is not available to receive the Program Change — reconnect, or wait for the current operation to finish.',
    );
  });

  it('drops a stale confirmation on disconnect so it does not reappear', () => {
    const sender = new TestSender();
    sender.setState('ready');
    const panel = createProgramChangePanel(sender);
    sendButton(panel).click();
    expect(statusOf(panel).textContent).toBe('Sent channel 1, program 1 (C0 00) to the unit.');

    sender.setState('device-lost');
    expect(statusOf(panel).textContent).toBe('Connect a unit to send Program Changes.');

    sender.setState('ready');
    expect(statusOf(panel).textContent).toBe('');
  });

  it('does not restore a Sent note after a failed send and a re-render', () => {
    const sender = new TestSender();
    sender.setState('ready');
    const panel = createProgramChangePanel(sender);
    sendButton(panel).click();
    expect(statusOf(panel).textContent).toBe('Sent channel 1, program 1 (C0 00) to the unit.');

    sender.failSend = true;
    sendButton(panel).click();
    expect(statusOf(panel).textContent).not.toContain('Sent');

    sender.notify();
    expect(statusOf(panel).textContent).toBe('');
  });

  it('persists nothing across sends (session-only)', () => {
    const sender = new TestSender();
    sender.setState('ready');
    const panel = createProgramChangePanel(sender);
    channelSelect(panel).value = '7';
    programInput(panel).value = '100';
    sendButton(panel).click();
    expect(localStorage.length).toBe(0);
  });
});
