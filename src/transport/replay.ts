// Log replay transport (plan step 27, `src/transport/`).
//
// `ReplayTransport` is a `MidiTransport` that plays the *device's* side of a
// recorded session log (the `docs/hardware-sessions/log-format.md` format):
// send the log's next recorded `out` entry byte-exact and it emits the `in`
// entries that followed it — so a saved session can stand in for the
// hardware in the app and in tests.
//
// Construction takes the log either as a canonical JSON Lines string (parsed
// with `parseSessionLog` — a malformed file throws `SyntaxError` up front)
// or as already-parsed `SessionLogEntry[]`, plus options:
//
//   - `strict` (default `false`): a `send` that does not match the next
//     `out` entry — or arrives after the log is exhausted — throws
//     `ReplayMismatchError` (carrying `index`, `t`, `expected`, `actual`).
//     Non-strict records the send in `unmatched` and *does not advance* —
//     the correct `out` afterwards still matches and its `in` entries still
//     follow.
//   - `timing` (default `'instant'`): matched `in` entries are delivered one
//     per microtask in recorded order — WebMIDI never delivers
//     synchronously. `'fidelity'` instead schedules each `in` entry with
//     `schedule(job, delay)`, `delay = max(0, in.t − matchedOut.t)` (a
//     negative recorded delta clamps to 0).
//   - `schedule` (default `setTimeout`): injectable for deterministic,
//     timer-free tests, the way `SysexReassembler` takes an injectable
//     clock.
//
// Edge semantics, documented because they are a choice, not a consequence:
// `in` entries recorded *before* the first `out` are never emitted (replay
// is driven by `out` matching, so nothing releases them); `send` on a closed
// transport throws `TransportStateError`; pending `'fidelity'` jobs that
// fire after `close()` deliver nothing; like `MockTransport`, every `send`
// is kept (a copy) in `sent` in order, and non-strict non-matches in
// `unmatched`.

import type { MidiTransport, MidiTransportState } from './interface';
import { TransportStateError } from './interface';
import {
  bytesToHex,
  hexToBytes,
  parseSessionLog,
  type SessionLogEntry,
} from './session-log';

/** Options for `ReplayTransport`; see the file header. */
export interface ReplayTransportOptions {
  /** See the file header: `true` throws on mismatch/exhaustion. */
  strict?: boolean;
  /** `'instant'` (default) or `'fidelity'`; see the file header. */
  timing?: 'instant' | 'fidelity';
  /** Scheduling function for `'fidelity'` timing; default `setTimeout`. */
  schedule?: (job: () => void, delayMs: number) => void;
}

/**
 * A `send` the replay could not match, in strict mode. `index`/`t`/
 * `expected` describe the `out` entry that was expected (null when the log
 * was exhausted); `actual` is what was sent.
 */
export class ReplayMismatchError extends Error {
  readonly index: number | null;
  readonly t: number | null;
  readonly expected: Uint8Array | null;
  readonly actual: Uint8Array;

  constructor(
    index: number | null,
    t: number | null,
    expected: Uint8Array | null,
    actual: Uint8Array,
  ) {
    const message =
      index === null
        ? `ReplayTransport (strict): the log has no more recorded out entries (got ${bytesToHex(actual)})`
        : `ReplayTransport (strict): out #${index} (t=${t} ms) expected ${bytesToHex(expected ?? new Uint8Array(0))}, got ${bytesToHex(actual)}`;
    super(message);
    this.name = 'ReplayMismatchError';
    this.index = index;
    this.t = t;
    this.expected = expected;
    this.actual = actual;
  }
}

/** A `MidiTransport` that plays the device side of a session log; see the file header. */
export class ReplayTransport implements MidiTransport {
  private current: MidiTransportState = 'ready';
  private readonly strict: boolean;
  private readonly timing: 'instant' | 'fidelity';
  private readonly schedule: (job: () => void, delayMs: number) => void;

  /** Every `out` entry's payload, in recorded order. */
  private readonly outs: Uint8Array[] = [];
  private readonly outTimes: number[] = [];
  /** The `in` payloads (and their recorded timestamps) that follow out #k. */
  private readonly inPayloads: Uint8Array[][] = [];
  private readonly inTimes: number[][] = [];
  private outCursor = 0;

  private messageListeners = new Set<(message: Uint8Array) => void>();
  private stateListeners = new Set<(state: MidiTransportState) => void>();

  /** Every message queued through `send`, in order (copies). */
  readonly sent: Uint8Array[] = [];
  /** Sends that matched no pending `out` entry (non-strict; copies). */
  readonly unmatched: Uint8Array[] = [];

  constructor(
    log: ReadonlyArray<SessionLogEntry> | string,
    options: ReplayTransportOptions = {},
  ) {
    this.strict = options.strict ?? false;
    this.timing = options.timing ?? 'instant';
    this.schedule = options.schedule ?? ((job, delayMs) => setTimeout(job, delayMs));

    const entries =
      typeof log === 'string' ? parseSessionLog(log) : [...log];

    for (const entry of entries) {
      if (entry.dir === 'out') {
        // A new out group: the in's that precede the first out are skipped
        // on purpose (see the file header).
        this.outs.push(hexToBytes(entry.hex));
        this.outTimes.push(entry.t);
        this.inPayloads.push([]);
        this.inTimes.push([]);
      } else if (this.outs.length > 0) {
        this.inPayloads[this.outs.length - 1].push(hexToBytes(entry.hex));
        this.inTimes[this.outs.length - 1].push(entry.t);
      }
      // An in before any out: never emitted (see the file header).
    }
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

    if (this.outCursor >= this.outs.length) {
      if (this.strict) {
        throw new ReplayMismatchError(null, null, null, message);
      }
      this.unmatched.push(message);
      return;
    }
    if (!sameBytes(message, this.outs[this.outCursor])) {
      if (this.strict) {
        throw new ReplayMismatchError(
          this.outCursor,
          this.outTimes[this.outCursor],
          this.outs[this.outCursor],
          message,
        );
      }
      // Non-strict: record it and keep waiting — the cursor does not move.
      this.unmatched.push(message);
      return;
    }

    this.outCursor++;
    const k = this.outCursor - 1;
    const payloads = this.inPayloads[k];
    for (let i = 0; i < payloads.length; i++) {
      const payload = payloads[i];
      if (this.timing === 'instant') {
        queueMicrotask(() => this.deliver(payload));
      } else {
        const delay = Math.max(0, this.inTimes[k][i] - this.outTimes[k]);
        this.schedule(() => this.deliver(payload), delay);
      }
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

  /** Deliver one `in` payload; a late job after close() does nothing. */
  private deliver(payload: Uint8Array): void {
    if (this.current === 'closed') return;
    for (const callback of [...this.messageListeners]) callback(payload);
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
