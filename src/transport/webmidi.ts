// WebMIDI transport (plan step 26, part 1 of `src/transport/`).
//
// The real-device `MidiTransport`: `navigator.requestMIDIAccess({ sysex: true })`
// on the deployed Pages site — WebMIDI SysEx only works over HTTPS, not on
// `localhost` or `file://` (the app's Pages constraint, AGENTS.md), so a real
// board is only reachable there; everything else uses the fakes.
//
// Environment states are explicit and testable: the constructor classifies
// the host (`insecure` / `unsupported`), and `connect()` drives
// `idle → requesting → denied | awaiting-ports`. A grant with SysEx disabled
// is reported as `denied`, not a mysterious half-connection.
//
// Port *selection* is the user's: WebMIDI exposes only opaque ids and system
// names — never manufacturer/product ids — so the app must not filter by
// Kurzweil at the port level. It lists everything, lets the user choose
// (input and output are picked separately), and remembers the choice per
// browser (`PortMemory`, `localStoragePortMemory`).
//
// The class depends on an injectable `WebMidiEnvironment` (a narrowed view of
// `globalThis`) and `PortMemory`: a bare Node test environment has neither
// WebMIDI API nor localStorage, so tests pass fakes.
//
// Once both a selected input and output port are open the transport settles
// `ready` — tentatively: a later checkpoint confirms the output really is a
// MIDIBoard with a probe before trusting it.

import type { MidiTransport, MidiTransportState } from './interface';
import { TransportStateError } from './interface';
import { SysexReassembler, MAX_DEVICE_GAP_MS } from '../sysex/reassembler';
import type { SysexReassemblerOptions } from '../sysex/reassembler';
import { localStoragePortMemory } from './port-memory';
import type { PortMemory, PortSelection } from './port-memory';

/**
 * The WebMIDI surface the transport depends on. In a real page this is just
 * `globalThis`; tests inject fakes (see `test/transport-webmidi.test.ts`).
 */
export interface WebMidiEnvironment {
  /** `navigator`, or `null` where the host has none (a bare Node host). */
  navigator: {
    requestMIDIAccess?: (options?: MIDIOptions) => Promise<MIDIAccess>;
  } | null;
  /**
   * `window.isSecureContext`: false on plain-HTTP pages, where browsers
   * refuse WebMIDI outright (the `insecure` state). Hosts without the flag
   * (not a browser) are treated as secure.
   */
  isSecureContext: boolean;
}

/**
 * A WebMIDI port as shown in the pickers: the opaque id plus everything the
 * spec hands over (name/manufacturer are *strings*, connection is the live
 * state). WebMIDI deliberately exposes no manufacturer/product IDs — a probe,
 * not the list, is what confirms the device.
 */
export interface MidiPortInfo {
  id: string;
  name: string | null;
  manufacturer: string | null;
  connection: MIDIPortConnectionState;
}

export interface WebMidiTransportOptions {
  /** Host environment; defaults to `globalThis`. */
  environment?: WebMidiEnvironment;
  /**
   * Where the user's port choice is remembered; defaults to
   * `localStoragePortMemory()`.
   */
  portMemory?: PortMemory;
  /** Passthrough to `SysexReassembler` (gap timeout, size guard). */
  reassembly?: SysexReassemblerOptions;
}

/** `globalThis` viewed as a `WebMidiEnvironment`. */
function hostEnvironment(): WebMidiEnvironment {
  const nav = globalThis.navigator;
  return {
    navigator: nav
      ? { requestMIDIAccess: nav.requestMIDIAccess ? nav.requestMIDIAccess.bind(nav) : undefined }
      : null,
    isSecureContext:
      typeof globalThis.isSecureContext === 'boolean' ? globalThis.isSecureContext : true,
  };
}

/**
 * The real `MidiTransport` over WebMIDI. See the file header for the
 * environment contract; `connect()` must be called from a user gesture for
 * the browser permission prompt to appear.
 */
export class WebMidiTransport implements MidiTransport {
  private readonly env: WebMidiEnvironment;
  private readonly reassembler: SysexReassembler;
  private readonly portMemory: PortMemory;
  private readonly reassembly: SysexReassemblerOptions;
  private access: MIDIAccess | null = null;
  private input: MIDIInput | null = null;
  private output: MIDIOutput | null = null;
  private current: MidiTransportState;
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private messageListeners = new Set<(message: Uint8Array) => void>();
  private stateListeners = new Set<(state: MidiTransportState) => void>();

  constructor(options: WebMidiTransportOptions = {}) {
    this.env = options.environment ?? hostEnvironment();
    this.portMemory = options.portMemory ?? localStoragePortMemory();
    this.reassembly = options.reassembly ?? {};
    this.reassembler = new SysexReassembler(this.reassembly);
    this.current = this.classifyEnvironment();
  }

  get state(): MidiTransportState {
    return this.current;
  }

  /**
   * Request WebMIDI access with SysEx enabled. Idempotent while a request is
   * in flight; calling it again after `denied` re-requests (the user may
   * have allowed the site in browser settings meanwhile). Resolves once the
   * request settles, whatever the outcome — the outcome is in `state`, not a
   * rejection.
   * @throws {TransportStateError} if the transport is closed.
   */
  connect(): Promise<void> {
    if (this.current === 'closed') throw new TransportStateError(this.current, 'connect');
    if (this.current !== 'idle' && this.current !== 'denied') return Promise.resolve();
    const request = this.env.navigator?.requestMIDIAccess;
    if (typeof request !== 'function') return Promise.resolve(); // defensive
    this.setState('requesting');
    return request({ sysex: true }).then(
      (access) => this.onAccessGranted(access),
      () => this.onAccessDenied(),
    );
  }

  send(bytes: ArrayLike<number>): void {
    if (this.current !== 'ready') throw new TransportStateError(this.current, 'send');
    const output = this.output;
    if (!output || output.connection !== 'open') {
      throw new TransportStateError(this.current, 'send');
    }
    output.send(Array.from(bytes));
  }

  /**
   * All input ports the browser currently reports, for the picker —
   * everything, unfiltered (see the file header on why the app must not
   * filter by Kurzweil here).
   */
  listInputPorts(): MidiPortInfo[] {
    return this.describePorts(this.access?.inputs);
  }

  /** All output ports the browser currently reports, for the picker. */
  listOutputPorts(): MidiPortInfo[] {
    return this.describePorts(this.access?.outputs);
  }

  /** The selected input port's id, or `null` before selection. */
  get selectedInputId(): string | null {
    return this.input?.id ?? null;
  }

  /** The selected output port's id, or `null` before selection. */
  get selectedOutputId(): string | null {
    return this.output?.id ?? null;
  }

  /**
   * Select the input port (the picker calls this with a listed id). Attaches
   * its `midimessage` stream to the reassembler and remembers the choice.
   * @throws {TransportStateError} if access has not been granted.
   * @throws {Error} if no input port with that id exists (unplugged).
   */
  selectInput(id: string): void {
    this.guardSelection('selectInput');
    const port = this.access?.inputs.get(id);
    if (!port) throw new Error(`WebMidiTransport: no input port with id "${id}"`);
    this.adoptInput(port);
  }

  /** Select the output port (the picker calls this with a listed id). */
  selectOutput(id: string): void {
    this.guardSelection('selectOutput');
    const port = this.access?.outputs.get(id);
    if (!port) throw new Error(`WebMidiTransport: no output port with id "${id}"`);
    this.adoptOutput(port);
  }

  onMessage(callback: (message: Uint8Array) => void): () => void {
    this.messageListeners.add(callback);
    return () => {
      this.messageListeners.delete(callback);
    };
  }

  onState(callback: (state: MidiTransportState) => void): () => void {
    this.stateListeners.add(callback);
    return () => {
      this.stateListeners.delete(callback);
    };
  }

  close(): void {
    if (this.current === 'closed') return;
    this.stopSweep();
    if (this.input) this.input.onmidimessage = null;
    if (this.input) this.input.close().catch(() => { /* the port is already gone */ });
    if (this.output) this.output.close().catch(() => { /* the port is already gone */ });
    this.input = null;
    this.output = null;
    this.access = null; // a request still in flight settles into nothing
    this.reassembler.reset();
    this.setState('closed');
  }

  /** Classify the host before any request: `insecure` / `unsupported` / `idle`. */
  private classifyEnvironment(): MidiTransportState {
    if (!this.env.isSecureContext) return 'insecure';
    if (typeof this.env.navigator?.requestMIDIAccess !== 'function') return 'unsupported';
    return 'idle';
  }

  private onAccessGranted(access: MIDIAccess): void {
    if (this.current === 'closed') return; // closed while the prompt was open
    this.access = access;
    if (!access.sysexEnabled) {
      // Granted, but without SysEx this app cannot do anything with it.
      this.setState('denied');
      return;
    }
    this.setState('awaiting-ports');
    // Re-apply the remembered choice (a later checkpoint probes from here).
    this.restoreSelection();
  }

  private onAccessDenied(): void {
    if (this.current === 'closed') return;
    this.setState('denied');
  }

  /** Deliver one complete message to `onMessage` subscribers. */
  private emitMessage(message: Uint8Array): void {
    for (const callback of [...this.messageListeners]) callback(message);
  }

  private describePorts(
    map: MIDIInputMap | MIDIOutputMap | null | undefined,
  ): MidiPortInfo[] {
    const ports: MidiPortInfo[] = [];
    map?.forEach((port) => {
      ports.push({
        id: port.id,
        name: port.name,
        manufacturer: port.manufacturer,
        connection: port.connection,
      });
    });
    return ports;
  }

  private guardSelection(action: string): void {
    const allowed =
      this.current === 'awaiting-ports' ||
      this.current === 'ready' ||
      this.current === 'device-lost';
    if (!allowed) throw new TransportStateError(this.current, action);
  }

  /** Adopt a chosen input port: swap the attachment, open if pending, remember, settle. */
  private adoptInput(port: MIDIInput): void {
    if (this.input === port) {
      this.rememberSelection();
      this.settle();
      return;
    }
    this.detachInput();
    this.input = port;
    this.attachInput();
    this.openIfPending(port);
    this.rememberSelection();
    this.settle();
  }

  /** Adopt a chosen output port; a closed port stays closed until re-plugged. */
  private adoptOutput(port: MIDIOutput): void {
    if (this.output === port) {
      this.rememberSelection();
      this.settle();
      return;
    }
    this.output = port;
    this.openIfPending(port);
    this.rememberSelection();
    this.settle();
  }

  private openIfPending(port: MIDIPort): void {
    if (port.connection !== 'pending') return;
    try {
      port.open().catch(() => { /* closed again before the open landed */ });
    } catch {
      /* the port is gone */
    }
  }

  /** Re-apply the remembered choice on (re)connect; skip ids that are gone. */
  private restoreSelection(): void {
    let saved: PortSelection | null = null;
    try {
      saved = this.portMemory.load();
    } catch {
      saved = null; // a broken memory must not break the connection
    }
    if (!saved) return;
    if (saved.inputId) {
      const port = this.access?.inputs.get(saved.inputId);
      if (port) this.adoptInput(port);
    }
    if (saved.outputId) {
      const port = this.access?.outputs.get(saved.outputId);
      if (port) this.adoptOutput(port);
    }
  }

  /** Persist the current choice; a broken memory must not break selection. */
  private rememberSelection(): void {
    try {
      this.portMemory.save({
        inputId: this.input?.id ?? null,
        outputId: this.output?.id ?? null,
      });
    } catch {
      /* the app keeps working, it just forgets */
    }
  }

  private bothPortsOpen(): boolean {
    return (
      this.input !== null &&
      this.output !== null &&
      this.input.connection === 'open' &&
      this.output.connection === 'open'
    );
  }

  /**
   * Re-derive the state after a selection change. "Both ports open" is taken
   * at face value for now — a later checkpoint confirms it with a probe.
   */
  private settle(): void {
    if (this.bothPortsOpen()) this.setState('ready');
    else this.setState(this.current === 'ready' ? 'awaiting-ports' : this.current);
  }

  private attachInput(): void {
    const input = this.input;
    if (!input) return;
    this.reassembler.reset();
    input.onmidimessage = (event) => {
      const data = event.data;
      if (!data) return; // null data: guard, nothing to reassemble
      for (const message of this.reassembler.push(data)) this.emitMessage(message);
    };
    this.startSweep();
  }

  private detachInput(): void {
    if (this.input) this.input.onmidimessage = null;
    this.input = null;
    this.stopSweep();
    this.reassembler.reset();
  }

  /**
   * The reassembler's gap timeout needs a clock: WebMIDI fires
   * `midimessage` only on byte arrival, so a stalled stream must be swept on
   * a timer of its own (see `SysexReassembler.sweep`).
   */
  private startSweep(): void {
    if (this.sweepTimer !== null) return;
    const gap = this.reassembly.timeoutMs ?? MAX_DEVICE_GAP_MS;
    if (gap <= 0) return; // timeout disabled: nothing to sweep
    const interval = Math.max(250, Math.round(gap / 10));
    this.sweepTimer = setInterval(() => {
      this.reassembler.sweep();
    }, interval);
  }

  private stopSweep(): void {
    if (this.sweepTimer === null) return;
    clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  private setState(next: MidiTransportState): void {
    if (next === this.current) return;
    this.current = next;
    for (const callback of [...this.stateListeners]) callback(next);
  }
}
