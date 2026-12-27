// Transport contract (plan step 26, part 1 of `src/transport/`).
//
// A `MidiTransport` is one live connection between the app and a MIDIBoard:
// raw bytes out to the device, *complete SysEx messages* in from it, and an
// explicit state ladder the UI can render. Implementations:
//
//   - `MockTransport` (this step) — a scripted request→reply test double;
//   - `WebMidiTransport` (this step) — the real device over WebMIDI;
//   - `FakeTransport` (step R11) — a stateful simulated device for contracts.
//
// The incoming contract is *complete* `F0 … F7` messages: every transport
// runs raw input bytes through `SysexReassembler` (plan step 25), so a
// subscriber never sees a half-message, however WebMIDI chunked it
// (docs/editing-capabilities.md §6.4). Outgoing `send()` is fire-and-forget:
// the WebMIDI output queue does not report delivery, and the MIDIBoard
// signals completion on its own — an Ack for a Write, a Write-framed reply
// for a Read (docs/editing-capabilities.md §6.2, §6.4) — which comes back
// through `onMessage`.

/**
 * Lifecycle of a transport. `MockTransport` runs `ready` → `closed`. The Web
 * ladder is `idle → requesting → denied | awaiting-ports` (plus the
 * terminal environment states `insecure` and `unsupported`, decided in the
 * constructor), then `awaiting-ports ⇄ probing → ready ⇄ device-lost`.
 * `closed` is terminal: a closed transport does no more transitions.
 */
export type MidiTransportState =
  | 'idle'
  | 'requesting'
  | 'denied'
  | 'insecure'
  | 'unsupported'
  | 'awaiting-ports'
  | 'probing'
  | 'ready'
  | 'device-lost'
  | 'closed';

/**
 * One live connection to a MIDIBoard. See the file header for the message
 * contract; each `on*` returns an unsubscribe function so a UI that re-binds
 * its handlers (e.g. when the user changes ports) does not leak listeners.
 */
export interface MidiTransport {
  /** Current state. Read this for the present; use `onState` for changes. */
  readonly state: MidiTransportState;

  /** The connected device's probed SysEx unit ID, when known. */
  readonly mp2?: number | null;

  /**
   * Queue raw bytes to the device (fire-and-forget — see the file header).
   * Accepts any byte source, including the `Uint8Array`s the `sysex`
   * builders return.
   * @throws {TransportStateError} if the transport cannot send in its
   *   current state (not yet connected, or already closed).
   */
  send(bytes: ArrayLike<number>): void;

  /**
   * Subscribe to complete SysEx messages from the device. Callbacks run on
   * the transport's own event loop of input bytes (a microtask for
   * `MockTransport`, the `midimessage` event for `WebMidiTransport`).
   * @returns an unsubscribe function.
   */
  onMessage(callback: (message: Uint8Array) => void): () => void;

  /**
   * Subscribe to state transitions. The current state is never replayed to a
   * new subscriber — read `state` for that.
   * @returns an unsubscribe function.
   */
  onState(callback: (state: MidiTransportState) => void): () => void;

  /**
   * Tear the connection down: release the device ports, stop timers, and
   * move to the terminal `closed` state. Idempotent.
   */
  close(): void;
}

/** A transport operation attempted in a state that does not allow it. */
export class TransportStateError extends Error {
  /** The state the transport was in when the operation was refused. */
  readonly state: MidiTransportState;
  /** The operation attempted, e.g. `"send"` or `"connect"`. */
  readonly action: string;

  constructor(state: MidiTransportState, action: string) {
    super(`cannot ${action} while "${state}"`);
    this.name = 'TransportStateError';
    this.state = state;
    this.action = action;
  }
}
