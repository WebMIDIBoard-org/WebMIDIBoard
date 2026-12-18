// Capture page view-model (plan step 29): the status-line text helpers.

import { describe, expect, it } from 'vitest';
import {
  formatHexView,
  progressText,
  sessionStatusText,
  transportStatusText,
  unitIdText,
} from '../src/ui/diagnostics/capture';
import type { MidiTransportState } from '../src/transport';
import type { DeviceSessionState } from '../src/sync';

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

describe('sessionStatusText', () => {
  it('produces a non-empty sentence for every session state', () => {
    const states: DeviceSessionState[] = [
      'disconnected',
      'connecting',
      'syncing',
      'ready',
      'error',
    ];
    for (const state of states) {
      expect(sessionStatusText(state, null).length).toBeGreaterThan(0);
    }
  });

  it('reports the failure message while in error', () => {
    expect(sessionStatusText('error', 'Timed out waiting for a reply.')).toContain(
      'Timed out',
    );
  });

  it('names the 8192-byte region when in sync', () => {
    expect(sessionStatusText('ready', null)).toContain('8192');
  });
});

describe('progressText', () => {
  it('reports bytes read and a rounded percent', () => {
    expect(progressText(0, 8192)).toBe('Reading 0 of 8192 bytes (0%)');
    expect(progressText(4096, 8192)).toBe('Reading 4096 of 8192 bytes (50%)');
    expect(progressText(8192, 8192)).toBe('Reading 8192 of 8192 bytes (100%)');
  });

  it('rounds partial progress to the nearest percent', () => {
    expect(progressText(1, 3)).toBe('Reading 1 of 3 bytes (33%)');
    expect(progressText(2, 3)).toBe('Reading 2 of 3 bytes (67%)');
  });
});

describe('formatHexView', () => {
  it('renders rows of 16 with a four-digit offset and uppercase bytes', () => {
    const bytes = [
      0x00, 0x01, 0x7f, 0x80, 0xff, 0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0x70, 0x80,
      0x90, 0xa0, 0xb0, 0xc0,
    ];
    expect(formatHexView(bytes)).toBe(
      '0000: 00 01 7F 80 FF 10 20 30 40 50 60 70 80 90 A0 B0\n0010: C0',
    );
  });

  it('honors a custom row width', () => {
    expect(formatHexView([1, 2, 3, 4, 5], 4)).toBe('0000: 01 02 03 04\n0004: 05');
  });

  it('renders an empty view for an empty read', () => {
    expect(formatHexView(new Uint8Array(0))).toBe('');
  });

  it('throws for a non-positive row width', () => {
    expect(() => formatHexView([1], 0)).toThrow(RangeError);
    expect(() => formatHexView([1], 1.5)).toThrow(RangeError);
  });
});
