// Capture page view-model (plan step 29): the display strings the page renders
// from state. Pure — no DOM, no device, no timers. The controller feeds these
// its state; the page renders the returned text.

import type { MidiTransportState } from '../../../transport';

/**
 * The probed SysEx unit ID for the status line: `$10` and friends, or
 * `unknown` while the probe has not confirmed a unit yet.
 */
export function unitIdText(unitId: number | null): string {
  if (unitId === null) {
    return 'unknown';
  }
  return `$${unitId.toString(16).toUpperCase().padStart(2, '0')}`;
}

/**
 * The transport status line for the current transport state. One plain
 * sentence, always ending in what the user can do next.
 */
export function transportStatusText(
  state: MidiTransportState,
  unitId: number | null,
): string {
  switch (state) {
    case 'idle':
      return 'Not connected. Press Connect to ask the browser for MIDI access.';
    case 'requesting':
      return 'Waiting for the browser to grant MIDI access…';
    case 'denied':
      return 'MIDI access was denied. Allow it in the browser, then press Connect again.';
    case 'insecure':
      return 'WebMIDI needs a secure (HTTPS) origin, so this page cannot reach your MIDI devices.';
    case 'unsupported':
      return 'This browser does not support the Web MIDI API — use a Chromium-based browser or Firefox.';
    case 'awaiting-ports':
      return 'MIDI access granted. Choose the unit’s input and output ports.';
    case 'probing':
      return 'Probing the selected unit…';
    case 'ready':
      return `Connected — probed unit ${unitIdText(unitId)}. Ready to read.`;
    case 'device-lost':
      return 'The unit was unplugged. Reconnect it and the session resumes.';
    case 'closed':
      return 'The session is closed.';
  }
}
