import type { MidiTransport, SessionLogEntry } from '../transport';
import { bytesToHex } from '../transport';

export interface FailureTrace {
  error: { name: string; message: string };
  phase: string;
  messages: SessionLogEntry[];
  comparison?: { firstDifference: number; expected: string; actual: string };
}

export class ComparisonError extends Error {
  readonly comparison: NonNullable<FailureTrace['comparison']>;
  constructor(message: string, expected: Uint8Array, actual: Uint8Array) {
    super(message);
    this.name = 'ComparisonError';
    let index = 0;
    while (index < Math.min(expected.length, actual.length) && expected[index] === actual[index]) index++;
    this.comparison = { firstDifference: index, expected: bytesToHex(expected), actual: bytesToHex(actual) };
  }
}

function comparisonFrom(error: unknown): FailureTrace['comparison'] {
  if (!(error instanceof Error) || !('comparison' in error)) return undefined;
  const comparison = error.comparison;
  if (typeof comparison !== 'object' || comparison === null ||
      !('firstDifference' in comparison) || !('expected' in comparison) || !('actual' in comparison) ||
      typeof comparison.firstDifference !== 'number' ||
      typeof comparison.expected !== 'string' ||
      typeof comparison.actual !== 'string') return undefined;
  return {
    firstDifference: comparison.firstDifference,
    expected: comparison.expected,
    actual: comparison.actual,
  };
}

/** Capture the most recent complete wire messages while a verification runs. */
export function traceVerification(inner: MidiTransport) {
  const start = Date.now();
  const messages: SessionLogEntry[] = [];
  const listeners = new Set<(message: Uint8Array) => void>();
  const record = (dir: 'in' | 'out', bytes: ArrayLike<number>) => {
    messages.push({ t: Date.now() - start, dir, hex: bytesToHex(bytes) });
    if (messages.length > 16) messages.shift();
  };
  const unsubscribe = inner.onMessage(message => {
    record('in', message);
    for (const listener of [...listeners]) listener(message);
  });
  const transport: MidiTransport = {
    get state() { return inner.state; },
    send(bytes) {
      record('out', bytes);
      inner.send(bytes);
    },
    onMessage(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    onState: listener => inner.onState(listener),
    close: () => inner.close(),
  };
  return {
    transport,
    stop: unsubscribe,
    failure(error: unknown, phase: string): FailureTrace {
      const errorComparison = error instanceof ComparisonError
        ? error.comparison
        : comparisonFrom(error);
      return {
        error: error instanceof Error
          ? { name: error.name, message: error.message }
          : { name: 'Error', message: String(error) },
        phase,
        messages: messages.map(entry => ({ ...entry })),
        ...(errorComparison ? { comparison: errorComparison } : {}),
      };
    },
  };
}
