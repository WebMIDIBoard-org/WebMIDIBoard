// Capture page view-model (plan step 29): the display strings the page renders
// from state. Pure — no DOM, no device, no timers. The controller feeds these
// its state; the page renders the returned text.

import { REGION_SIZE } from '../../../sysex';
import type { DeviceSessionState } from '../../../sync';
import type { MidiTransportState } from '../../../transport';

/**
 * The probed SysEx unit ID for the status line: `$10` and friends, or
 * `unknown` while the probe has not confirmed a unit yet.
 */
export function unitIdText(unitId: number | null): string {
  if (unitId === null) {
    return 'unknown';
  }
  return `$${unitId.toString(16).toUpperCase().padStart(2, '0')}`;
}

/**
 * The transport status line for the current transport state. One plain
 * sentence, always ending in what the user can do next.
 */
export function transportStatusText(
  state: MidiTransportState,
  unitId: number | null,
): string {
  switch (state) {
    case 'idle':
      return 'Not connected. Press Connect to ask the browser for MIDI access.';
    case 'requesting':
      return 'Waiting for the browser to grant MIDI access…';
    case 'denied':
      return 'MIDI access was denied. Allow it in the browser, then press Connect again.';
    case 'insecure':
      return 'WebMIDI needs a secure (HTTPS) origin, so this page cannot reach your MIDI devices.';
    case 'unsupported':
      return 'This browser does not support the Web MIDI API — use a Chromium-based browser or Firefox.';
    case 'awaiting-ports':
      return 'MIDI access granted. Choose the input and output ports and the SysEx Unit ID. Any unit sends the $00 wildcard, so a board configured as $00 cannot be uniquely selected.';
    case 'probing':
      return 'Probing the selected unit…';
    case 'ready':
      return `Connected — probed unit ${unitIdText(unitId)}. Ready to read.`;
    case 'device-lost':
      return 'The unit was unplugged. Reconnect it and the session resumes.';
    case 'closed':
      return 'The session is closed.';
  }
}

/**
 * The read status line for the current sync session state. The `error` is the
 * message of the session's most recent failure, shown only while the session
 * sits in `error`.
 */
export function sessionStatusText(
  state: DeviceSessionState,
  error: string | null,
): string {
  switch (state) {
    case 'disconnected':
      return `Not synced. Press Read all to read the unit’s ${REGION_SIZE}-byte Setup memory.`;
    case 'connecting':
    case 'syncing':
      return 'Reading the unit…';
    case 'ready':
      return `In sync — ${REGION_SIZE} bytes read; the hex view below is current.`;
    case 'error':
      return `Read failed${error ? ` — ${error}` : ''}. Press Read all to retry.`;
  }
}

/**
 * The read progress line: bytes read of the 8192-byte region, with a
 * rounded percent.
 */
export function progressText(bytesRead: number, totalBytes: number): string {
  const percent = Math.round((100 * bytesRead) / totalBytes);
  return `Reading ${bytesRead} of ${totalBytes} bytes (${percent}%)`;
}

/**
 * The hex view for the read pane: rows of `lineLength` bytes, each prefixed
 * by a four-digit uppercase row offset, space-separated uppercase two-digit
 * bytes — 512 rows for the 8192-byte Setup region at the default of 16.
 */
export function formatHexView(bytes: ArrayLike<number>, lineLength = 16): string {
  if (!Number.isInteger(lineLength) || lineLength < 1) {
    throw new RangeError(
      `formatHexView: lineLength ${lineLength} must be a positive integer`,
    );
  }
  const lines: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += lineLength) {
    const end = Math.min(offset + lineLength, bytes.length);
    const row = Array.from(
      { length: end - offset },
      (_, i) => bytes[offset + i].toString(16).toUpperCase().padStart(2, '0'),
    ).join(' ');
    lines.push(`${offset.toString(16).toUpperCase().padStart(4, '0')}: ${row}`);
  }
  return lines.join('\n');
}

/**
 * The file-name base for the capture downloads, from the user's label: runs
 * of anything that is not a letter, digit, dot, or dash collapse to a single
 * dash, leading/trailing dots and dashes are trimmed, and the length is capped
 * at 64 characters. An empty (or all-unsafe) label falls back to `capture`.
 */
export function captureFileBase(label: string): string {
  let base = label.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '');
  if (base.length > 64) {
    base = base.slice(0, 64).replace(/[.-]+$/g, '');
  }
  return base === '' ? 'capture' : base;
}

/** The download file name for a label and extension (no dot). */
export function fileNameFor(label: string, extension: string): string {
  return `${captureFileBase(label)}.${extension}`;
}

/**
 * The index of the first byte where two reads differ, or `null` when they
 * are identical. A length mismatch is a difference at the shorter length.
 */
export function findFirstDifference(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
): number | null {
  const limit = Math.min(a.length, b.length);
  for (let i = 0; i < limit; i += 1) {
    if (a[i] !== b[i]) return i;
  }
  return a.length === b.length ? null : limit;
}

/** A region offset as four-digit uppercase hex with a `$`, e.g. `$0842`. */
export function formatOffset(offset: number): string {
  return `$${offset.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** The outcome of comparing repeated reads of the same region. */
export interface ReadComparison {
  /** `true` when every read is byte-identical to the first. */
  readonly identical: boolean;
  /** The first offset at which any read differs from the first, else null. */
  readonly firstDifference: number | null;
}

/**
 * Compares a batch of repeated reads, each against the first. Two reads that
 * differ from each other must differ from the first, so this finds the
 * earliest differing offset of the whole batch.
 */
export function compareReads(reads: ReadonlyArray<ArrayLike<number>>): ReadComparison {
  let firstDifference: number | null = null;
  for (let i = 1; i < reads.length; i += 1) {
    const diff = findFirstDifference(reads[0], reads[i]);
    if (diff !== null && (firstDifference === null || diff < firstDifference)) {
      firstDifference = diff;
    }
  }
  return { identical: firstDifference === null, firstDifference };
}

/**
 * The one-line stability report the page shows under the Read ×3 button:
 * all reads agree, or the first offset where they stop agreeing.
 */
export function comparisonReport(reads: ReadonlyArray<ArrayLike<number>>): string {
  const comparison = compareReads(reads);
  if (comparison.identical) {
    return `All ${reads.length} reads identical — the unit reads stably.`;
  }
  return `Reads differ from ${formatOffset(comparison.firstDifference ?? 0)} — ${reads.length} reads compared.`;
}
