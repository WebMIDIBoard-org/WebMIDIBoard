// Capture page view-model (plan step 29): the status-line text helpers.

import { describe, expect, it } from 'vitest';
import {
  transportStatusText,
  unitIdText,
} from '../src/ui/diagnostics/capture';
import type { MidiTransportState } from '../src/transport';

describe('unitIdText', () => {
  it('reports a confirmed unit as a two-digit hex ID', () => {
    expect(unitIdText(0x10)).toBe('$10');
    expect(unitIdText(0x00)).toBe('$00');
    expect(unitIdText(0x7f)).toBe('$7F');
  });

  it('reports an unconfirmed probe as "unknown"', () => {
    expect(unitIdText(null)).toBe('unknown');
  });
});

describe('transportStatusText', () => {
  it('produces a non-empty sentence for every transport state', () => {
    const states: MidiTransportState[] = [
      'idle',
      'requesting',
      'awaiting-ports',
      'denied',
      'insecure',
      'unsupported',
      'probing',
      'ready',
      'device-lost',
      'closed',
    ];
    for (const state of states) {
      expect(transportStatusText(state, 0x10).length).toBeGreaterThan(0);
    }
  });

  it('names the probed unit when ready', () => {
    expect(transportStatusText('ready', 0x10)).toContain('$10');
  });

  it('tells the user to reconnect on device-lost', () => {
    expect(transportStatusText('device-lost', 0x10)).toContain('Reconnect');
  });

  it('asks for permission handling when denied', () => {
    expect(transportStatusText('denied', null)).toContain('denied');
  });
});
