// Explicit restore of a complete, checksum-valid saved Setup-memory image.

import { CHECKSUM_OFFSET, REGION_SIZE } from '../sysex';
import type { MidiTransport } from '../transport';
import { readAll, VERIFICATION_READ_CHUNK_SIZE } from './read-all';
import { validateWriteBackup, type WriteGate } from './write-gate';
import { writeRecoveryDiff, writeRegionImage, type RegionWriteResult } from './write-region';

const MP2_OFFSET = 0x1f;

export type SavedImageRestoreErrorCode =
  | 'invalid-image'
  | 'unconfirmed'
  | 'unit-id-change';

export class SavedImageRestoreError extends Error {
  readonly code: SavedImageRestoreErrorCode;

  constructor(code: SavedImageRestoreErrorCode, message: string) {
    super(message);
    this.name = 'SavedImageRestoreError';
    this.code = code;
  }
}

export interface SavedImageRestoreOptions {
  confirmed: boolean;
  gate: WriteGate;
  deviceKey: string;
  mp2?: number;
  chunkSize?: number;
  timeoutMs?: number;
  ackTimeoutMs?: number;
  allowedReplyIds?: readonly number[];
  onProgress?: (bytesWritten: number, totalBytes: number) => void;
}

export interface SavedImageRecoveryOptions
  extends Omit<SavedImageRestoreOptions, 'mp2' | 'onProgress'> {
  direction: 'rollback' | 'retry';
}

export async function restoreSavedImage(
  transport: MidiTransport,
  savedImage: ArrayLike<number>,
  mp2: number,
  options: SavedImageRestoreOptions,
): Promise<RegionWriteResult> {
  if (!options.confirmed) {
    throw new SavedImageRestoreError(
      'unconfirmed',
      'A saved-image restore requires explicit confirmation.',
    );
  }
  if (savedImage.length !== REGION_SIZE) {
    throw new SavedImageRestoreError(
      'invalid-image',
      `A saved image must contain exactly ${REGION_SIZE} bytes.`,
    );
  }
  const pending = new Uint8Array(savedImage.length);
  for (let i = 0; i < savedImage.length; i++) {
    const byte = savedImage[i];
    if (!Number.isInteger(byte) || byte < 0 || byte > 0xff) {
      throw new SavedImageRestoreError(
        'invalid-image',
        `Saved image byte ${i} is not an 8-bit value.`,
      );
    }
    pending[i] = byte;
  }
  try {
    validateWriteBackup(pending);
  } catch {
    throw new SavedImageRestoreError(
      'invalid-image',
      'The saved image needs a valid NVRCSUM and the v3 KMSI marker.',
    );
  }

  const timeoutMs = options.timeoutMs ?? 2000;
  const effectiveMp2 = options.mp2 ?? mp2;
  const common = {
    mp2: effectiveMp2,
    timeoutMs,
    chunkSize: options.chunkSize,
    ackTimeoutMs: options.ackTimeoutMs,
    allowedReplyIds: options.allowedReplyIds,
  };
  const original = await readAll(transport, {
    ...common,
    chunkSize: VERIFICATION_READ_CHUNK_SIZE,
  });
  options.gate.assertCanWrite(options.deviceKey, 'saved-image-restore', original);
  if (pending[MP2_OFFSET] !== original[MP2_OFFSET]) {
    throw new SavedImageRestoreError(
      'unit-id-change',
      'The saved image has a different SysEx unit ID. No writes were sent.',
    );
  }

  // writeRegionImage marks recovery itself, and only once writing has started.
  return writeRegionImage(transport, original, pending, effectiveMp2, {
    ...common,
    gate: options.gate,
    deviceKey: options.deviceKey,
    scope: 'saved-image-restore',
    verifyImage: true,
    onProgress: options.onProgress,
  });
}

/**
 * Finish an interrupted restore by writing either the pre-restore backup or the
 * restore target. Writes nothing unless every byte outside NVRCSUM matches one
 * of those two images.
 */
export async function recoverSavedImage(
  transport: MidiTransport,
  backup: ArrayLike<number>,
  target: ArrayLike<number>,
  mp2: number,
  options: SavedImageRecoveryOptions,
): Promise<void> {
  if (!options.confirmed) {
    throw new SavedImageRestoreError('unconfirmed', 'Recovery requires explicit confirmation.');
  }
  let before: Uint8Array;
  let after: Uint8Array;
  try {
    validateWriteBackup(backup);
    validateWriteBackup(target);
    before = Uint8Array.from(backup);
    after = Uint8Array.from(target);
  } catch {
    throw new SavedImageRestoreError('invalid-image', 'Both images must be valid v3 images.');
  }
  if (before[MP2_OFFSET] !== after[MP2_OFFSET]) {
    throw new SavedImageRestoreError('unit-id-change', 'The images have different SysEx unit IDs.');
  }
  const common = {
    mp2,
    timeoutMs: options.timeoutMs ?? 2000,
    ackTimeoutMs: options.ackTimeoutMs,
    chunkSize: options.chunkSize,
    allowedReplyIds: options.allowedReplyIds,
  };
  const read = { ...common, chunkSize: VERIFICATION_READ_CHUNK_SIZE };
  const wanted = options.direction === 'rollback' ? before : after;

  options.gate.beginRestoreRecovery(options.deviceKey, before);
  try {
    const current = await readAll(transport, { ...read, allowChecksumMismatch: true });
    const unexplained = current.some((byte, i) =>
      i !== CHECKSUM_OFFSET && i !== CHECKSUM_OFFSET + 1 &&
      byte !== before[i] && byte !== after[i]);
    if (unexplained) {
      throw new Error('Device memory matches neither image. No writes were sent.');
    }
    await writeRecoveryDiff(transport, current, wanted, mp2, common);
    const final = await readAll(transport, read);
    if (final.some((byte, i) => byte !== wanted[i])) {
      throw new Error('The image after recovery differs from the requested image.');
    }
  } catch (error) {
    options.gate.markUncertain(options.deviceKey, 'saved-image-restore');
    throw error;
  }
  options.gate.completeRestoreRecovery(options.deviceKey);
}
