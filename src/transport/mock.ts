// Scripted transport for unit tests (plan step 26).
//
// `MockTransport` is a `MidiTransport` that plays the MIDIBoard's side of the
// conversation: send a scripted request, get the scripted reply. It is a
// *test helper* — the standing integration vehicle is `FakeTransport` (plan
// step 51) — and stays deliberately dumb: no timers, no device behavior
// beyond exact request→reply matching.
//
// Matching is whole-message and byte-exact: an exchange fires the first time
// a `send()` equals its `request`, and each exchange fires once (a second
// identical send matches the next exchange with the same request, if scripted).
// Sends that match no pending exchange are recorded, not dropped, so a test
// can assert what the peer actually received. Replies are delivered as
// complete messages on a microtask after the send — WebMIDI never delivers
// synchronously — in the order they are scripted.

import type { MidiTransport, MidiTransportState } from './interface';
import { TransportStateError } from './interface';

/** One scripted request→reply exchange. */
export interface MockExchange {
  /** The exact complete message (bytes) that triggers this exchange. */
  request: ArrayLike<number>;
  /**
   * Complete reply messages, delivered in order. Empty: the request is
   * consumed silently, like a bulk-dump load that draws no reply.
   */
  replies: ReadonlyArray<ArrayLike<number>>;
}

/** A scripted `MidiTransport`; see the file header for the semantics. */
export class MockTransport implements MidiTransport {
  private current: MidiTransportState = 'ready';
  private readonly exchanges: MockExchange[];
  private readonly fired = new Set<MockExchange>();
  private messageListeners = new Set<(message: Uint8Array) => void>();
  private stateListeners = new Set<(state: MidiTransportState) => void>();

  /** Every message queued through `send`, in order (copies). */
  readonly sent: Uint8Array[] = [];
  /** Sends that matched no pending exchange (copies). */
  readonly unmatched: Uint8Array[] = [];

  constructor(script: ReadonlyArray<MockExchange> = []) {
    this.exchanges = [...script];
  }

  get state(): MidiTransportState {
    return this.current;
  }

  send(bytes: ArrayLike<number>): void {
    if (this.current === 'closed') {
      throw new TransportStateError(this.current, 'send');
    }
    const message = copyOf(bytes);
    this.sent.push(message);
    const exchange = this.exchanges.find(
      (e) => !this.fired.has(e) && sameBytes(e.request, message),
    );
    if (!exchange) {
      this.unmatched.push(message);
      return;
    }
    this.fired.add(exchange);
    for (const reply of exchange.replies) {
      const data = copyOf(reply);
      queueMicrotask(() => this.emitMessage(data));
    }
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
    this.current = 'closed';
    for (const callback of [...this.stateListeners]) callback(this.current);
  }

  /** Add an exchange at runtime (e.g. after observing the peer's request). */
  script(exchange: MockExchange): void {
    this.exchanges.push(exchange);
  }

  private emitMessage(message: Uint8Array): void {
    for (const callback of [...this.messageListeners]) callback(message);
  }
}

function copyOf(bytes: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = bytes[i];
  return out;
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
