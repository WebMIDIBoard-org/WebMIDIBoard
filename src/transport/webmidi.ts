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
// Port *selection* is the user's (later checkpoints): WebMIDI exposes only
// opaque ids and system names — never manufacturer/product ids — so the app
// must not filter by Kurzweil at the port level. It lists everything, lets
// the user choose, then confirms with a probe.
//
// The class depends on an injectable `WebMidiEnvironment` (a narrowed view of
// `globalThis`): a bare Node test environment has no WebMIDI API at all, so
// tests pass fakes.

import type { MidiTransport, MidiTransportState } from './interface';
import { TransportStateError } from './interface';
import { SysexReassembler } from '../sysex/reassembler';
import type { SysexReassemblerOptions } from '../sysex/reassembler';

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

export interface WebMidiTransportOptions {
  /** Host environment; defaults to `globalThis`. */
  environment?: WebMidiEnvironment;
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
  private access: MIDIAccess | null = null;
  private input: MIDIInput | null = null; // selected in a later checkpoint
  private output: MIDIOutput | null = null; // selected in a later checkpoint
  private current: MidiTransportState;
  private messageListeners = new Set<(message: Uint8Array) => void>();
  private stateListeners = new Set<(state: MidiTransportState) => void>();

  constructor(options: WebMidiTransportOptions = {}) {
    this.env = options.environment ?? hostEnvironment();
    this.reassembler = new SysexReassembler(options.reassembly ?? {});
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
    if (this.state === 'closed') return;
    this.access = null; // a request still in flight settles into nothing
    for (const port of [this.input, this.output]) {
      if (port) port.close().catch(() => { /* the port is already gone */ });
    }
    this.input = null;
    this.output = null;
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
    // Ports exist; the user picks them (a later checkpoint).
    this.setState('awaiting-ports');
  }

  private onAccessDenied(): void {
    if (this.current === 'closed') return;
    this.setState('denied');
  }

  /** Deliver one complete message to `onMessage` subscribers. */
  private emitMessage(message: Uint8Array): void {
    for (const callback of [...this.messageListeners]) callback(message);
  }

  private setState(next: MidiTransportState): void {
    if (next === this.current) return;
    this.current = next;
    for (const callback of [...this.stateListeners]) callback(next);
  }
}
