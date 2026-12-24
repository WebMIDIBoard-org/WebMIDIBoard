// Explicit restore of a complete, checksum-valid saved Setup-memory image.

import { REGION_SIZE } from '../sysex';
import type { MidiTransport } from '../transport';
import { readAll, VERIFICATION_READ_CHUNK_SIZE } from './read-all';
import { validateWriteBackup, type WriteGate } from './write-gate';
import { writeRegionImage, type RegionWriteResult } from './write-region';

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
