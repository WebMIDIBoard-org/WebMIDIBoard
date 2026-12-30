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
// Once both a selected input and output port are open the transport probes
// the chosen SysEx unit ID (or uses `$00`, the wildcard, for Any unit). A
// matching Kurzweil `07` / product `4D` reply confirms the device before the
// state settles `ready`. Port plug/unplug is tracked on `access.onstatechange`
// (`device-lost`, re-probe on re-plug).

import type { MidiTransport, MidiTransportState } from './interface';
import { TransportStateError } from './interface';
import { SysexReassembler, MAX_DEVICE_GAP_MS } from '../sysex/reassembler';
import type { SysexReassemblerOptions } from '../sysex/reassembler';
import {
  EOX,
  HEADER_SIZE,
  MANUFACTURER_ID,
  MSG_WRITE,
  PRODUCT_ID,
  SOX,
  buildRead,
} from '../sysex';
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

/**
 * The address the probe reads: the board's own MP2 byte (`$201F`,
 * memory-layout §4.1.3's worked example). A Read is not destructive, and one
 * byte is the smallest meaningful ask.
 */
const PROBE_ADDRESS = 0x201f;

/** Default probe patience; see `startProbe`. */
const DEFAULT_PROBE_TIMEOUT_MS = 2000;

/**
 * The probe reads the board's MP2 byte at this address. Unit `$00` is the
 * wildcard that matches any device (memory-layout §4.1.1).
 */
const PROBE_REQUEST = buildRead(PROBE_ADDRESS, 1, 0x00);

/**
 * Does a completed message match the board's reply to the probe? The board
 * answers a Read with a *Write-framed* message that echoes the request's
 * address/count nibbles (memory-layout §4.1.2): `F0 07 <unit> 4D 05` +
 * eight nibbles + two data nibbles + `F7` — 16 bytes. The header's unit ID
 * (byte 3) is the board's current MP2 — the confirmed unit ID. Returns it,
 * or `null` when the message is not the reply.
 */
function matchProbeReply(message: Uint8Array, selectedUnitId: number | null): number | null {
  if (message.length !== HEADER_SIZE + 8 + 2 + 1) return null;
  if (message[0] !== SOX) return null;
  if (message[1] !== MANUFACTURER_ID) return null; // $07 — Kurzweil
  if (message[2] & 0x80) return null; // unit IDs are $00–$7F
  if (selectedUnitId !== null && message[2] !== selectedUnitId) return null;
  if (message[3] !== PRODUCT_ID) return null; // $4D — MIDIBoard
  if (message[4] !== MSG_WRITE) return null; // a read reply is Write-framed
  for (let i = 0; i < 8; i += 1) {
    if (message[HEADER_SIZE + i] !== PROBE_REQUEST[HEADER_SIZE + i]) return null;
  }
  return message[HEADER_SIZE + 8 + 2] === EOX ? message[2] : null;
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
  /**
   * How long to wait for the probe's reply before giving up (back to
   * `awaiting-ports`). The board answers in milliseconds; 2 s covers a busy
   * interface.
   */
  probeTimeoutMs?: number;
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
  private probeTimer: ReturnType<typeof setTimeout> | null = null;
  private confirmedUnitId: number | null = null;
  private requestedUnitId: number | null = null;
  private readonly probeTimeoutMs: number;
  private messageListeners = new Set<(message: Uint8Array) => void>();
  private stateListeners = new Set<(state: MidiTransportState) => void>();
  private portListeners = new Set<() => void>();

  constructor(options: WebMidiTransportOptions = {}) {
    this.env = options.environment ?? hostEnvironment();
    this.portMemory = options.portMemory ?? localStoragePortMemory();
    this.reassembly = options.reassembly ?? {};
    this.reassembler = new SysexReassembler(this.reassembly);
    this.probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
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
    // `probing` counts: the output is open, and the probe only ever sends its
    // own request, so user traffic and the probe share the port safely.
    if (this.current !== 'ready' && this.current !== 'probing') {
      throw new TransportStateError(this.current, 'send');
    }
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

  /** The requested SysEx unit ID, or `null` for Any unit (the `$00` wildcard). */
  get selectedUnitId(): number | null {
    return this.requestedUnitId;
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

  /**
   * Choose a specific SysEx unit ID for the connection probe, or `null` to
   * probe with the wildcard. The choice may be made before MIDI access.
   */
  selectUnitId(unitId: number | null): void {
    if (unitId !== null && (!Number.isInteger(unitId) || unitId < 0 || unitId > 0x7f)) {
      throw new RangeError(
        'WebMidiTransport: unit ID must be null (Any unit) or an integer from 0 to 127',
      );
    }
    const allowed =
      this.current === 'idle' ||
      this.current === 'denied' ||
      this.current === 'awaiting-ports' ||
      this.current === 'probing' ||
      this.current === 'ready' ||
      this.current === 'device-lost';
    if (!allowed) throw new TransportStateError(this.current, 'selectUnitId');
    this.requestedUnitId = unitId;
    this.rememberSelection();
    this.settle();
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

  /**
   * The confirmed unit ID: the board's current Master Parameter 2, read from
   * header byte 3 of the probe reply. `null` until a probe confirms the
   * selected output; later steps address messages with it.
   */
  get unitId(): number | null {
    return this.confirmedUnitId;
  }

  get mp2(): number | null {
    return this.confirmedUnitId;
  }

  /**
   * Subscribe to any WebMIDI port change (a port added, removed, or its
   * connection state flipped). The pickers use this to re-list.
   * @returns an unsubscribe function.
   */
  onPorts(callback: () => void): () => void {
    this.portListeners.add(callback);
    return () => {
      this.portListeners.delete(callback);
    };
  }

  /** Disconnect active ports and return to `idle` so `connect()` can be used again. */
  disconnect(): void {
    if (this.current === 'closed' || this.current === 'idle') return;
    this.releaseResources();
    this.setState(this.classifyEnvironment());
  }

  close(): void {
    if (this.current === 'closed') return;
    this.releaseResources();
    this.setState('closed');
  }

  private releaseResources(): void {
    this.stopSweep();
    this.stopProbe();
    if (this.input) this.input.onmidimessage = null;
    if (this.input) this.input.close().catch(() => { /* the port is already gone */ });
    if (this.output) this.output.close().catch(() => { /* the port is already gone */ });
    this.input = null;
    this.output = null;
    this.confirmedUnitId = null;
    if (this.access) this.access.onstatechange = null;
    this.access = null; // a request still in flight settles into nothing
    this.reassembler.reset();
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
    access.onstatechange = (event) => this.onPortStateChange(event);
    if (!access.sysexEnabled) {
      // Granted, but without SysEx this app cannot do anything with it.
      this.setState('denied');
      return;
    }
    this.setState('awaiting-ports');
    // Re-apply the remembered choice; both ports open settles into the probe.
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
    // Selection stays legal while `probing`: the probe is a brief
    // confirmation, and a user re-aiming the ports mid-flight is fine —
    // the settlement re-probes.
    const allowed =
      this.current === 'awaiting-ports' ||
      this.current === 'ready' ||
      this.current === 'device-lost' ||
      this.current === 'probing';
    if (!allowed) throw new TransportStateError(this.current, action);
  }

  /** Adopt a chosen input port: swap the attachment, open if not open, remember, settle. */
  private adoptInput(port: MIDIInput): void {
    if (this.input === port) {
      this.rememberSelection();
      this.settle();
      return;
    }
    this.detachInput();
    this.input = port;
    this.attachInput();
    this.openIfNotOpen(port);
    this.rememberSelection();
    this.settle();
  }

  /** Adopt a chosen output port; a closed (unplugged) port is opened anyway. */
  private adoptOutput(port: MIDIOutput): void {
    if (this.output === port) {
      this.rememberSelection();
      this.settle();
      return;
    }
    this.output = port;
    this.openIfNotOpen(port);
    this.rememberSelection();
    this.settle();
  }

  /**
   * Open a selected port that is not open yet (`pending` or `closed`).
   * Fire-and-forget: a `closed` port may be a device that is unplugged;
   * WebMIDI settles the `open()` when the connection lands, and the
   * `onstatechange` handler settles the state when it does.
   */
  private openIfNotOpen(port: MIDIPort): void {
    if (port.connection === 'open') return;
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
    this.requestedUnitId = saved.unitId;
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
    let inputId = this.input?.id ?? null;
    let outputId = this.output?.id ?? null;
    if (this.access === null || this.current === 'denied') {
      try {
        const saved = this.portMemory.load();
        inputId ??= saved?.inputId ?? null;
        outputId ??= saved?.outputId ?? null;
      } catch {
        /* a broken memory must not break selection */
      }
    }
    try {
      this.portMemory.save({
        inputId,
        outputId,
        unitId: this.requestedUnitId,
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
   * Re-derive the state after a selection or plug event. Both ports open →
   * confirm the device with a probe. A port gone while `ready`/`probing` →
   * `awaiting-ports` (a full loss of the *selected* device is `device-lost`,
   * reported by the `onstatechange` handler, not here).
   */
  private settle(): void {
    if (this.bothPortsOpen()) {
      this.startProbe();
    } else if (this.current === 'ready' || this.current === 'probing') {
      this.stopProbe();
      this.setState('awaiting-ports');
    }
  }

  private attachInput(): void {
    const input = this.input;
    if (!input) return;
    this.reassembler.reset();
    input.onmidimessage = (event) => {
      const data = event.data;
      if (!data) return; // null data: guard, nothing to reassemble
      for (const message of this.reassembler.push(data)) {
        if (this.current === 'probing') {
          const unit = matchProbeReply(message, this.requestedUnitId);
          if (unit !== null) {
            this.onProbeConfirmed(unit);
            continue; // the reply is the probe's own: consumed, not forwarded
          }
        }
        this.emitMessage(message);
      }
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

  /**
   * Confirm the selected output is really a MIDIBoard (the step 26 probe):
   * send a one-byte Read of the board's MP2 byte (`$201F`) addressed to the
   * selected unit, or `$00` for Any unit (memory-layout §4.1.1).
   * A board answers with a Write-framed reply whose header carries its unit
   * ID; `matchProbeReply` checks it and records it as `unitId`. No answer
   * within `probeTimeoutMs` → back to `awaiting-ports`.
   */
  private startProbe(): void {
    if (!this.bothPortsOpen()) return;
    const output = this.output;
    if (!output) return;
    this.stopProbe();
    this.confirmedUnitId = null;
    this.setState('probing');
    output.send(Array.from(buildRead(PROBE_ADDRESS, 1, this.requestedUnitId ?? 0x00)));
    this.probeTimer = setTimeout(() => this.onProbeTimeout(), this.probeTimeoutMs);
  }

  private stopProbe(): void {
    if (this.probeTimer === null) return;
    clearTimeout(this.probeTimer);
    this.probeTimer = null;
  }

  private onProbeConfirmed(unitId: number): void {
    this.stopProbe();
    this.confirmedUnitId = unitId;
    if (this.current === 'probing') this.setState('ready');
  }

  private onProbeTimeout(): void {
    this.probeTimer = null;
    if (this.current === 'probing') {
      this.confirmedUnitId = null;
      this.setState('awaiting-ports');
    }
  }

  /**
   * WebMIDI port plug/unplug. Every change signals `onPorts` (the pickers
   * re-list). A *selected* port closing loses the device — cancel any
   * in-flight probe (its reply can no longer arrive) and report
   * `device-lost`; it re-opening settles again (both open → re-probe).
   */
  private onPortStateChange(event: MIDIConnectionEvent): void {
    if (this.access === null) return; // closed mid-event
    for (const callback of [...this.portListeners]) callback();
    const port = event.port;
    if (port === null) return;
    const isSelected =
      (this.input !== null && port.id === this.input.id) ||
      (this.output !== null && port.id === this.output.id);
    if (!isSelected) return;
    if (port.connection === 'closed') {
      this.stopProbe();
      this.setState('device-lost');
    } else if (port.connection === 'open') {
      this.settle();
    }
  }

  private setState(next: MidiTransportState): void {
    if (next === this.current) return;
    this.current = next;
    for (const callback of [...this.stateListeners]) callback(next);
  }
}
