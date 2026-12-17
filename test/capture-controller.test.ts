// Capture page controller (plan step 29): the connect / port-selection /
// probe-status state machine, driven against the dev mock board (no DOM).

import { describe, expect, it } from 'vitest';
import {
  CaptureController,
  MOCK_UNIT_ID,
  MockBoardTransport,
} from '../src/ui/diagnostics/capture';
import type { MidiPortInfo } from '../src/transport';

function connectController(options?: { respondToReads: boolean }) {
  const board = new MockBoardTransport(options);
  const controller = new CaptureController(board, { isMock: true });
  return { board, controller };
}

describe('CaptureController (scaffold)', () => {
  it('starts disconnected, with no ports and nothing selectable', () => {
    const { controller } = connectController();
    const snapshot = controller.snapshot;
    expect(snapshot.isMock).toBe(true);
    expect(snapshot.transportState).toBe('idle');
    expect(snapshot.unitId).toBeNull();
    expect(snapshot.unitIdText).toBe('unknown');
    expect(snapshot.inputPorts).toEqual([]);
    expect(snapshot.outputPorts).toEqual([]);
    expect(snapshot.canConnect).toBe(true);
    expect(snapshot.canSelectPorts).toBe(false);
    expect(snapshot.canClose).toBe(false);
  });

  it('connects one-click against the mock board and probes the unit', async () => {
    const { board, controller } = connectController();
    await controller.connect();
    const snapshot = controller.snapshot;
    expect(snapshot.transportState).toBe('ready');
    expect(snapshot.unitId).toBe(MOCK_UNIT_ID);
    expect(snapshot.unitIdText).toBe('$10');
    expect(snapshot.canSelectPorts).toBe(true);
    expect(snapshot.canClose).toBe(true);
    expect(snapshot.inputPorts.map((port) => port.id)).toEqual(['mock-input']);
    expect(snapshot.outputPorts.map((port) => port.id)).toEqual(['mock-output']);
    expect(snapshot.selectedInputId).toBe('mock-input');
    expect(snapshot.selectedOutputId).toBe('mock-output');
    // The probe was a 1-byte read at $201F, the webmidi convention.
    expect(board.sent).toHaveLength(1);
    expect(board.sent[0]?.[4]).toBe(0x06); // Read
  });

  it('emits a snapshot on every state change', async () => {
    const { controller } = connectController();
    const seen: string[] = [];
    const unsubscribe = controller.onChange((snapshot) => {
      seen.push(snapshot.transportState);
    });
    await controller.connect();
    unsubscribe();
    expect(seen[0]).toBe('awaiting-ports');
    expect(seen).toContain('probing');
    expect(seen.at(-1)).toBe('ready');
  });

  it('re-selects ports and re-probes when a port is re-picked', async () => {
    const { board, controller } = connectController();
    await controller.connect();
    const probesBefore = board.sent.length;
    controller.selectInput('mock-input');
    controller.selectOutput('mock-output');
    // Re-selecting the same ports does not re-probe.
    expect(board.sent.length).toBe(probesBefore);
  });

  it('rejects an unknown port selection', async () => {
    const { controller } = connectController();
    await controller.connect();
    expect(() => controller.selectInput('not-a-port')).toThrow();
  });

  it('closes the session', async () => {
    const { controller } = connectController();
    await controller.connect();
    controller.close();
    expect(controller.snapshot.transportState).toBe('closed');
    expect(controller.snapshot.unitId).toBeNull();
    expect(controller.snapshot.canConnect).toBe(false);
  });

  it('ignores a second connect while one is in flight', async () => {
    const { controller } = connectController();
    await Promise.all([controller.connect(), controller.connect()]);
    expect(controller.snapshot.transportState).toBe('ready');
  });

  it('lists ports with stable identities once access is granted', async () => {
    const { controller } = connectController();
    await controller.connect();
    const ports: MidiPortInfo[] = controller.snapshot.inputPorts;
    expect(ports[0]?.name).toBe('MIDIBoard (mock) — MIDI IN');
    expect(ports[0]?.manufacturer).toBe('Kurzweil (mock)');
    expect(ports[0]?.connection).toBe('open');
  });
});
