// Session recorder (plan step 27, `src/transport/`).
//
// `recordTransport` wraps any `MidiTransport` and logs the wire-level
// conversation while delegating everything else: every `send` becomes an
// `out` entry, every delivered `onMessage` an `in` entry, each stamped with
// the offset in ms since the moment the wrapper was created (the session
// start). The log is the format of
// `docs/hardware-sessions/log-format.md` — read it back with
// `parseSessionLog`, save it with `formatLog()`, or replay it with
// `ReplayTransport` (same step).
//
// The recording is a *wire tap*, honest in both directions:
//
//   - a `send` that the inner transport *rejects* (it throws — e.g. the
//     transport is closed) is never recorded: the entry is popped and the
//     error rethrown, so the log contains only what the device was actually
//     asked;
//   - every `in` message is recorded by the tap the moment the transport
//     delivers it — independent of whether the app has a listener. The log
//     is the record of the conversation, and a message the device sent is
//     in it whether or not the app was reading;
//   - an `in` entry is recorded before the app's callback runs, so a
//     callback that throws still leaves the log complete.
//
// Everything else — `state`, `onState`, `close` — passes straight through
// to the inner transport.

import type { MidiTransport, MidiTransportState } from './interface';
import {
  bytesToHex,
  formatSessionLog,
  type SessionLogEntry,
} from './session-log';

/** Options for `recordTransport`. */
export interface RecordTransportOptions {
  /**
   * Clock used to stamp entries (ms); default `Date.now`. The session start
   * is captured when the wrapper is created, so a test injects a manual
   * clock to control the stamps.
   */
  now?: () => number;
}

/**
 * A `MidiTransport` that also records the wire-level session log. Every
 * method behaves exactly like the wrapped transport; the additions are the
 * `entries` view and `formatLog()`.
 */
export interface RecordedTransport extends MidiTransport {
  /**
   * The recorded entries in arrival order. The getter returns a *copy* —
   * mutating the result does not change the log; `formatLog()` reads the
   * live log.
   */
  readonly entries: SessionLogEntry[];
  /** The log as JSON Lines text (the `docs/hardware-sessions/` format). */
  formatLog(): string;
}

/**
 * Wrap `inner` and record the wire-level session (see the file header for
 * the semantics). The returned transport *is* a `MidiTransport` — pass it
 * anywhere the app takes one.
 */
export function recordTransport(
  inner: MidiTransport,
  options: RecordTransportOptions = {},
): RecordedTransport {
  const now = options.now ?? Date.now;
  const start = now();
  const entries: SessionLogEntry[] = [];
  const stamp = () => Math.max(0, Math.round(now() - start));

  // The wire tap: one subscription that records every delivered message,
  // then forwards it to whatever the app has registered (see header).
  const appListeners = new Set<(message: Uint8Array) => void>();
  inner.onMessage((message) => {
    entries.push({ t: stamp(), dir: 'in', hex: bytesToHex(message) });
    for (const callback of [...appListeners]) callback(message);
  });

  return {
    get state(): MidiTransportState {
      return inner.state;
    },

    get mp2(): number | null {
      return inner.mp2 ?? null;
    },

    send(bytes: ArrayLike<number>): void {
      // Record first, then delegate — and pop if the delegate rejects, so
      // the log never contains a send the device was never asked.
      const hex = bytesToHex(bytes);
      entries.push({ t: stamp(), dir: 'out', hex });
      try {
        inner.send(bytes);
      } catch (error) {
        entries.pop();
        throw error;
      }
    },

    onMessage(callback: (message: Uint8Array) => void): () => void {
      appListeners.add(callback);
      return () => {
        appListeners.delete(callback);
      };
    },

    onState(callback: (state: MidiTransportState) => void): () => void {
      return inner.onState(callback);
    },

    close(): void {
      inner.close();
    },

    get entries(): SessionLogEntry[] {
      return [...entries];
    },

    formatLog(): string {
      return formatSessionLog(entries);
    },
  };
}
