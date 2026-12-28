// Production-region writes for the Setup-memory safe region.
//
// The capture controller uses this for ordinary editor saves and guarded
// flows. Callers must validate the complete image and keep pending edits when
// a write cannot be verified.

import { bytesToHex, type MidiTransport, type MidiTransportState } from '../transport';
import {
  buildWrite,
  CHECKSUM_OFFSET,
  DEFAULT_WRITE_CHUNK_SIZE,
  HEADER_SIZE,
  MANUFACTURER_ID,
  MSG_WRITE,
  MSG_READ,
  nvrsumMatches,
  parseAck,
  planWrites,
  PRODUCT_ID,
  REGION_LIMIT,
  REGION_SIZE,
  REGION_START,
  SOX,
  unpackNibbles,
} from '../sysex';
import { readAll, readChunk, VERIFICATION_READ_CHUNK_SIZE } from './read-all';
import { SyncDisconnectError, SyncTimeoutError } from './errors';
import { WriteGateError, type WriteGate } from './write-gate';
import type { WriteScope } from './write-gate';

export type RegionWriteErrorCode =
  | 'validation'
  | 'timeout'
  | 'disconnected'
  | 'preflight'
  | 'mismatch'
  | 'malformed';

export class RegionWriteError extends Error {
  readonly code: RegionWriteErrorCode;
  readonly comparison?: { firstDifference: number; expected: string; actual: string };
  readonly cause?: unknown;

  constructor(
    code: RegionWriteErrorCode,
    message: string,
    comparison?: { firstDifference: number; expected: string; actual: string },
    cause?: unknown,
  ) {
    super(message);
    this.name = 'RegionWriteError';
    this.code = code;
    this.comparison = comparison;
    this.cause = cause;
  }
}

export interface RegionWriteOptions {
  chunkSize?: number;
  timeoutMs?: number;
  ackTimeoutMs?: number;
  /** Overrides the positional mp2 argument when present. */
  mp2?: number;
  /** Full reviewed baseline required for a single-region write. */
  backup?: ArrayLike<number>;
  /** Current full image expected on the device after prior verified edits. */
  expectedImage?: ArrayLike<number>;
  /** Stable browser/device identity used to isolate persisted write eligibility. */
  deviceKey?: string;
  allowedReplyIds?: readonly number[];
  onProgress?: (bytesWritten: number, totalBytes: number) => void;
  gate?: WriteGate;
  scope?: WriteScope;
}

export interface RegionWriteDirectOptions extends RegionWriteOptions {
  gate: WriteGate;
  backup: ArrayLike<number>;
  deviceKey: string;
}

export interface RegionWriteImageOptions extends RegionWriteOptions {
  gate: WriteGate;
  deviceKey: string;
  /** Re-read the whole image and compare it before the gate is released. */
  verifyImage?: boolean;
  /** Preflight and write only the specified record; the device regenerates NVRCSUM. */
  targetRange?: { address: number; length: number };
}

export interface RegionWriteResult {
  bytesWritten: number;
  chunks: number;
}

const DEFAULT_ACK_TIMEOUT_MS = 4000;

function disconnected(state: MidiTransportState): boolean {
  return state !== 'ready';
}

function equal(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function comparison(
  expected: Uint8Array,
  actual: Uint8Array,
): NonNullable<RegionWriteError['comparison']> {
  let firstDifference = 0;
  while (firstDifference < Math.min(expected.length, actual.length) &&
      expected[firstDifference] === actual[firstDifference]) firstDifference++;
  return {
    firstDifference,
    expected: bytesToHex(expected),
    actual: bytesToHex(actual),
  };
}

function validateImage(name: string, image: ArrayLike<number>): Uint8Array {
  if (image.length !== REGION_SIZE) {
    throw new RegionWriteError(
      'validation',
      `${name} must contain exactly ${REGION_SIZE} Setup-memory bytes.`,
    );
  }
  const copy = new Uint8Array(image.length);
  for (let i = 0; i < image.length; i++) {
    const byte = image[i];
    if (!Number.isInteger(byte) || byte < 0 || byte > 0xff) {
      throw new RegionWriteError(
        'validation',
        `${name} byte ${i} is not an 8-bit value.`,
      );
    }
    copy[i] = byte;
  }
  return copy;
}

function validateMp2(mp2: number): void {
  if (!Number.isInteger(mp2) || mp2 < 0 || mp2 > 0x7f) {
    throw new RegionWriteError(
      'validation',
      `mp2 ${mp2} is not a MIDI unit ID ($00-$7F).`,
    );
  }
}

function waitForAck(
  transport: MidiTransport,
  message: Uint8Array,
  mp2: number,
  timeoutMs: number,
  allowedReplyIds?: readonly number[],
): Promise<void> {
  if (disconnected(transport.state)) {
    return Promise.reject(
      new SyncDisconnectError(
        `cannot write while transport is "${transport.state}"`,
      ),
    );
  }

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let unsubMessage: (() => void) | null = null;
    let unsubState: (() => void) | null = null;

    const cleanup = (): void => {
      if (timer !== null) clearTimeout(timer);
      unsubMessage?.();
      unsubState?.();
      unsubMessage = null;
      unsubState = null;
    };
    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve();
    };

    timer = setTimeout(() => {
      const fields = unpackNibbles(message.subarray(HEADER_SIZE, HEADER_SIZE + 8));
      const address = (fields[0] << 8) | fields[1];
      finish(
        new SyncTimeoutError(
          `Write acknowledgement timed out at $${address.toString(16).padStart(4, '0')}.`,
        ),
      );
    }, timeoutMs);

    unsubState = transport.onState((state) => {
      if (disconnected(state)) {
        finish(new SyncDisconnectError(`MIDI transport disconnected during write ("${state}")`));
      }
    });

    unsubMessage = transport.onMessage((reply) => {
      // MIDI merge forwards the host's own Write before the real Ack.
      if (reply.length === message.length && equal(reply, message)) return;
      if (
        reply.length < HEADER_SIZE ||
        reply[0] !== SOX ||
        reply[1] !== MANUFACTURER_ID ||
        reply[3] !== PRODUCT_ID
      ) return;

      const ack = parseAck(reply);
      if (!ack) {
        if (reply[4] !== MSG_READ && reply[4] !== MSG_WRITE) {
          finish(new RegionWriteError('malformed', 'Unexpected reply during write acknowledgement.'));
        }
        return;
      }
      if (
        (allowedReplyIds && !allowedReplyIds.includes(ack.mp2)) ||
        (ack.mp2 !== mp2 && ack.mp2 !== 0 && mp2 !== 0)
      ) {
        finish(new RegionWriteError('malformed', 'Unexpected unit ID in write acknowledgement.'));
        return;
      }
      finish();
    });

    try {
      transport.send(message);
    } catch (error) {
      finish(
        error instanceof Error
          ? new SyncDisconnectError(error.message)
          : new SyncDisconnectError(String(error)),
      );
    }
  });
}

function diffRegions(original: Uint8Array, next: Uint8Array): Array<{ address: number; bytes: Uint8Array }> {
  const regions: Array<{ address: number; bytes: Uint8Array }> = [];
  let start = -1;
  for (let i = 0; i <= REGION_SIZE; i++) {
    const changed = i < REGION_SIZE && original[i] !== next[i];
    if (changed && start < 0) start = i;
    if (!changed && start >= 0) {
      regions.push({
        address: REGION_START + start,
        bytes: next.slice(start, i),
      });
      start = -1;
    }
  }
  return regions;
}

export function writeRegion(
  transport: MidiTransport,
  address: number,
  bytes: ArrayLike<number>,
  mp2: number,
  options: RegionWriteDirectOptions,
): Promise<RegionWriteResult>;
export async function writeRegion(
  transport: MidiTransport,
  address: number,
  bytes: ArrayLike<number>,
  mp2: number,
  options: RegionWriteOptions = {},
): Promise<RegionWriteResult> {
  if (!options.backup) {
    throw new WriteGateError('backup-missing', 'A reviewed full-memory backup is required for a region write.');
  }
  if (!options.gate) {
    throw new WriteGateError(
      'scope-unreviewed',
      'A reviewed backup and write gate are required for live writes.',
    );
  }
  const scope = options.scope ?? 'ordinary-save';
  if (!options.deviceKey) {
    throw new WriteGateError('scope-unreviewed', 'A stable device key is required for region writes.');
  }
  const deviceKey = options.deviceKey;
  const baseline = validateImage('backup', options.backup);
  const expectedBaseline = options.expectedImage
    ? validateImage('expected image', options.expectedImage)
    : baseline;
  if (!nvrsumMatches(expectedBaseline)) {
    throw new RegionWriteError(
      'validation',
      'The expected Setup-memory image failed NVRCSUM validation. No writes were sent.',
    );
  }
  const effectiveMp2 = options.mp2 ?? mp2;
  validateMp2(effectiveMp2);
  if (!Number.isInteger(address) || address < REGION_START || address >= REGION_LIMIT) {
    throw new RegionWriteError(
      'validation',
      `Write address $${Number(address).toString(16).padStart(4, '0')} is outside the safe Setup-memory region.`,
    );
  }
  if (options.timeoutMs !== undefined &&
      (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)) {
    throw new RegionWriteError('validation', 'timeoutMs must be a positive number.');
  }
  if (options.ackTimeoutMs !== undefined &&
      (!Number.isFinite(options.ackTimeoutMs) || options.ackTimeoutMs <= 0)) {
    throw new RegionWriteError('validation', 'ackTimeoutMs must be a positive number.');
  }

  const plan = planWrites(address, bytes, { chunkSize: options.chunkSize ?? DEFAULT_WRITE_CHUNK_SIZE });
  if (plan.length === 0) {
    options.gate.assertCanWrite(deviceKey, scope, baseline);
    return { bytesWritten: 0, chunks: 0 };
  }

  const timeoutMs = options.timeoutMs ?? 2000;
  const ackTimeoutMs = options.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS;
  options.gate.beginWrite(deviceKey, scope, baseline);
  let actualBaseline: Uint8Array;
  try {
    actualBaseline = await readAll(transport, {
      chunkSize: VERIFICATION_READ_CHUNK_SIZE,
      mp2: effectiveMp2,
      timeoutMs,
      allowedReplyIds: options.allowedReplyIds,
    });
  } catch (error) {
    options.gate.finishWrite(deviceKey, scope);
    throw new RegionWriteError(
      'preflight',
      `Could not verify the live image before writing: ${error instanceof Error ? error.message : String(error)}`,
      undefined,
      error,
    );
  }
  if (!equal(actualBaseline, expectedBaseline)) {
    options.gate.finishWrite(deviceKey, scope);
    throw new RegionWriteError(
      'mismatch',
      'The live memory differs from the expected full-memory image. No writes were sent.',
    );
  }

  let written = 0;
  try {
    for (const chunk of plan) {
      if (disconnected(transport.state)) {
        throw new SyncDisconnectError(`MIDI transport disconnected before write at $${chunk.address.toString(16)}`);
      }
      await waitForAck(
        transport,
        buildWrite(chunk.address, chunk.bytes, effectiveMp2),
        effectiveMp2,
        ackTimeoutMs,
        options.allowedReplyIds,
      );

      const actual = await readChunk(
        transport,
        chunk.address,
        chunk.bytes.length,
        effectiveMp2,
        timeoutMs,
        options.allowedReplyIds,
      );
      if (!equal(actual, chunk.bytes)) {
        throw new RegionWriteError(
          'mismatch',
          `Read-back mismatch at $${chunk.address.toString(16).padStart(4, '0')}. ` +
            'The pending edit was retained; check the unit physical Memory Protect switch.',
          comparison(chunk.bytes, actual),
        );
      }
      written += chunk.bytes.length;
      options.onProgress?.(written, plan.reduce((n, item) => n + item.bytes.length, 0));
    }
  } catch (error) {
    options.gate.markUncertain(deviceKey, scope);
    throw error;
  }
  options.gate.finishWrite(deviceKey, scope);
  return { bytesWritten: written, chunks: plan.length };
}

/** Writes and reads back each chunk. Does no gating: the caller must hold the gate. */
async function writeChunks(
  transport: MidiTransport,
  chunks: ReturnType<typeof planWrites>,
  mp2: number,
  timeoutMs: number,
  options: RegionWriteOptions,
): Promise<number> {
  const totalBytes = chunks.reduce((total, chunk) => total + chunk.bytes.length, 0);
  let written = 0;
  for (const chunk of chunks) {
    await waitForAck(
      transport,
      buildWrite(chunk.address, chunk.bytes, mp2),
      mp2,
      options.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS,
      options.allowedReplyIds,
    );
    const actual = await readChunk(
      transport, chunk.address, chunk.bytes.length, mp2, timeoutMs, options.allowedReplyIds,
    );
    if (!equal(actual, chunk.bytes)) {
      throw new RegionWriteError(
        'mismatch',
        `Read-back mismatch at $${chunk.address.toString(16).padStart(4, '0')}. ` +
          'The pending edit was retained; check the unit physical Memory Protect switch.',
      );
    }
    written += chunk.bytes.length;
    options.onProgress?.(written, totalBytes);
  }
  return written;
}

/** Ungated write of the bytes that differ. Only for restore recovery. */
export async function writeRecoveryDiff(
  transport: MidiTransport,
  current: Uint8Array,
  target: Uint8Array,
  mp2: number,
  options: RegionWriteOptions = {},
): Promise<void> {
  const chunks = diffRegions(current, target).flatMap(region =>
    planWrites(region.address, region.bytes, {
      chunkSize: options.chunkSize ?? DEFAULT_WRITE_CHUNK_SIZE,
    }),
  );
  await writeChunks(transport, chunks, mp2, options.timeoutMs ?? 2000, options);
}

export function writeRegionImage(
  transport: MidiTransport,
  original: ArrayLike<number>,
  next: ArrayLike<number>,
  mp2: number,
  options: RegionWriteImageOptions,
): Promise<RegionWriteResult>;
export async function writeRegionImage(
  transport: MidiTransport,
  original: ArrayLike<number>,
  next: ArrayLike<number>,
  mp2: number,
  options: RegionWriteOptions & {
    verifyImage?: boolean;
    targetRange?: { address: number; length: number };
  } = {},
): Promise<RegionWriteResult> {
  if (!options.gate) {
    throw new WriteGateError(
      'scope-unreviewed',
      'A reviewed backup and write gate are required for live writes.',
    );
  }
  const scope = options.scope ?? 'ordinary-save';
  if (!options.deviceKey) {
    throw new WriteGateError('scope-unreviewed', 'A stable device key is required for image writes.');
  }
  const deviceKey = options.deviceKey;
  const baseline = validateImage('original', original);
  const pending = validateImage('next', next);
  const effectiveMp2 = options.mp2 ?? mp2;
  validateMp2(effectiveMp2);

  if (!nvrsumMatches(baseline)) {
    throw new RegionWriteError(
      'validation',
      'The original Setup-memory image failed NVRCSUM validation. No writes were sent.',
    );
  }
  if (!nvrsumMatches(pending)) {
    throw new RegionWriteError(
      'validation',
      'The pending Setup-memory image failed NVRCSUM validation. No writes were sent.',
    );
  }

  const timeoutMs = options.timeoutMs ?? 2000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RegionWriteError('validation', 'timeoutMs must be a positive number.');
  }
  if (options.ackTimeoutMs !== undefined &&
      (!Number.isFinite(options.ackTimeoutMs) || options.ackTimeoutMs <= 0)) {
    throw new RegionWriteError('validation', 'ackTimeoutMs must be a positive number.');
  }
  if (options.chunkSize !== undefined &&
      (!Number.isInteger(options.chunkSize) || options.chunkSize < 1 || options.chunkSize > 0xffff)) {
    throw new RegionWriteError('validation', 'chunkSize must be an integer 1-65535.');
  }
  if (options.targetRange && options.verifyImage) {
    throw new RegionWriteError(
      'validation',
      'A targeted record write cannot request full-image verification.',
    );
  }
  let targetOffset = 0;
  let targetEnd = REGION_SIZE;
  if (options.targetRange) {
    const { address, length } = options.targetRange;
    if (!Number.isInteger(address) || !Number.isInteger(length) || length < 1 ||
        address < REGION_START || address + length > REGION_LIMIT ||
        address < REGION_START + CHECKSUM_OFFSET + 2 && address + length > REGION_START + CHECKSUM_OFFSET) {
      throw new RegionWriteError('validation', 'The targeted record range is outside Setup memory.');
    }
    targetOffset = address - REGION_START;
    targetEnd = targetOffset + length;
    for (let i = 0; i < REGION_SIZE; i++) {
      if (i >= targetOffset && i < targetEnd) continue;
      if (i >= CHECKSUM_OFFSET && i < CHECKSUM_OFFSET + 2) continue;
      if (baseline[i] !== pending[i]) {
        throw new RegionWriteError(
          'validation',
          'A targeted record write cannot include changes outside its record.',
        );
      }
    }
  }
  options.gate.beginWrite(deviceKey, scope, baseline);
  let actualBaseline: Uint8Array;
  try {
    actualBaseline = options.targetRange
      ? await readChunk(
        transport,
        options.targetRange.address,
        options.targetRange.length,
        effectiveMp2,
        timeoutMs,
        options.allowedReplyIds,
      )
      : await readAll(transport, {
        chunkSize: VERIFICATION_READ_CHUNK_SIZE,
        mp2: effectiveMp2,
        timeoutMs,
        allowedReplyIds: options.allowedReplyIds,
      });
  } catch (error) {
    options.gate.finishWrite(deviceKey, scope);
    throw error;
  }
  const expectedBaselineRange = options.targetRange
    ? baseline.subarray(targetOffset, targetEnd)
    : baseline;
  if (!equal(actualBaseline, expectedBaselineRange)) {
    options.gate.finishWrite(deviceKey, scope);
    throw new RegionWriteError(
      'mismatch',
      options.targetRange
        ? 'The live record differs from the expected record. No writes were sent.'
        : 'The live memory differs from the validated original image. No writes were sent.',
    );
  }

  const regions = options.targetRange
    ? diffRegions(baseline, pending).flatMap(region => {
      const start = Math.max(region.address, options.targetRange!.address);
      const end = Math.min(region.address + region.bytes.length, REGION_START + targetEnd);
      return start < end
        ? [{ address: start, bytes: pending.slice(start - REGION_START, end - REGION_START) }]
        : [];
    })
    : diffRegions(baseline, pending);
  const chunks = regions.flatMap(region =>
    planWrites(region.address, region.bytes, {
      chunkSize: options.chunkSize ?? DEFAULT_WRITE_CHUNK_SIZE,
    }),
  );
  if (chunks.length === 0) {
    options.gate.finishWrite(deviceKey, scope);
    return { bytesWritten: 0, chunks: 0 };
  }
  let written: number;
  try {
    written = await writeChunks(transport, chunks, effectiveMp2, timeoutMs, options);
    if (options.verifyImage) {
      const full = await readAll(transport, {
        chunkSize: VERIFICATION_READ_CHUNK_SIZE,
        mp2: effectiveMp2,
        timeoutMs,
        allowedReplyIds: options.allowedReplyIds,
      });
      if (!equal(full, pending)) {
        throw new RegionWriteError('mismatch', 'The full image differs from the pending image.');
      }
    }
  } catch (error) {
    options.gate.markUncertain(deviceKey, scope);
    throw error;
  }
  options.gate.finishWrite(deviceKey, scope);
  return { bytesWritten: written, chunks: chunks.length };
}
