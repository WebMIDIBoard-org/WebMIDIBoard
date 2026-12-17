// Capture page controller (plan step 29): the state machine between the page
// DOM and the MIDI world — transport connect, port selection, and probe
// status. DOM-free: it exposes a plain `snapshot` the view renders plus an
// `onChange` subscription, so the whole state machine is testable without a
// browser.
//
// Read-only by construction: the controller's surface (and the page's, which
// mirrors it) has no write path.

import type {
  MidiPortInfo,
  MidiTransport,
  MidiTransportState,
} from '../../../transport';
import { transportStatusText, unitIdText } from './view-model';

/**
 * The WebMIDI-shaped control surface the page drives. A deployed page passes
 * the `WebMidiTransport`; local `?mock` passes the dev `MockBoardTransport`,
 * which implements the same surface. The members beyond the plain
 * `MidiTransport` (`connect`, the port methods, `unitId`) are the WebMIDI
 * additions both implementations expose.
 */
export interface CaptureTransport extends MidiTransport {
  connect(): Promise<void>;
  /** The probed SysEx unit ID — `null` until a probe has confirmed it. */
  readonly unitId: number | null;
  readonly selectedInputId: string | null;
  readonly selectedOutputId: string | null;
  listInputPorts(): MidiPortInfo[];
  listOutputPorts(): MidiPortInfo[];
  selectInput(id: string): void;
  selectOutput(id: string): void;
  onPorts(callback: () => void): () => void;
}

/** Everything the view needs to render, in one plain object. */
export interface CaptureSnapshot {
  /** `true` when running against the dev mock board (`?mock`). */
  readonly isMock: boolean;
  readonly transportState: MidiTransportState;
  readonly transportStatus: string;
  readonly unitId: number | null;
  readonly unitIdText: string;
  readonly inputPorts: MidiPortInfo[];
  readonly outputPorts: MidiPortInfo[];
  readonly selectedInputId: string | null;
  readonly selectedOutputId: string | null;
  /** An operation is in flight; the view disables its buttons. */
  readonly busy: boolean;
  readonly canConnect: boolean;
  readonly canSelectPorts: boolean;
  readonly canClose: boolean;
}

export interface CaptureControllerOptions {
  /** `true` when the transport is the dev mock board (the badge). */
  readonly isMock?: boolean;
}

export class CaptureController {
  private readonly transport: CaptureTransport;
  private readonly isMock: boolean;
  private busy = false;
  private readonly listeners = new Set<(snapshot: CaptureSnapshot) => void>();
  private readonly unsubs: Array<() => void> = [];

  constructor(transport: CaptureTransport, options: CaptureControllerOptions = {}) {
    this.transport = transport;
    this.isMock = options.isMock ?? false;
    this.unsubs.push(
      this.transport.onState(() => this.emit()),
      this.transport.onPorts(() => this.emit()),
    );
  }

  get snapshot(): CaptureSnapshot {
    const state = this.transport.state;
    const sessionActive =
      state === 'awaiting-ports' ||
      state === 'probing' ||
      state === 'ready' ||
      state === 'device-lost';
    return {
      isMock: this.isMock,
      transportState: state,
      transportStatus: transportStatusText(state, this.transport.unitId),
      unitId: this.transport.unitId,
      unitIdText: unitIdText(this.transport.unitId),
      inputPorts: this.transport.listInputPorts(),
      outputPorts: this.transport.listOutputPorts(),
      selectedInputId: this.transport.selectedInputId,
      selectedOutputId: this.transport.selectedOutputId,
      busy: this.busy,
      canConnect: state === 'idle' || state === 'denied',
      canSelectPorts: !this.busy && sessionActive,
      canClose: !this.busy && sessionActive,
    };
  }

  /**
   * Ask the browser for MIDI access (if needed), select the unit's ports, and
   * probe it. Safe to call whenever the transport will accept it; the
   * transport's `connect` is a no-op once access is granted.
   */
  async connect(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.transport.connect();
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  selectInput(id: string): void {
    this.transport.selectInput(id);
    this.emit();
  }

  selectOutput(id: string): void {
    this.transport.selectOutput(id);
    this.emit();
  }

  /** Re-emit the current snapshot (the view calls this after a rejected user action). */
  refresh(): void {
    this.emit();
  }

  /** Close the transport. The page offers this once a session is active. */
  close(): void {
    this.transport.close();
    for (const unsubscribe of this.unsubs.splice(0)) unsubscribe();
    this.busy = false;
    this.emit();
  }

  /** Subscribe to snapshot changes; returns the unsubscribe. */
  onChange(
    callback: (snapshot: CaptureSnapshot) => void,
  ): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  private emit(): void {
    const snapshot = this.snapshot;
    for (const callback of [...this.listeners]) callback(snapshot);
  }
}
