// Global master storage checks. MP2 is a working ID in firmware and can
// differ from the stored byte until a panel save or power-up. Use wildcard
// requests only in this guarded phase, and constrain reply IDs and images.
import type { MidiTransport } from '../transport';
import { CHECKSUM_OFFSET, computeNvrsumRange, nvrsumMatches, REGION_START, REGION_SIZE } from '../sysex';
import { readAll, V3_KMSI_OFFSET, VERIFICATION_READ_CHUNK_SIZE } from '../sync/read-all';
import { writeMemory } from './transport';
import { ComparisonError } from './trace';

export const MASTER_SAMPLES = {
  MP1: [0, 8, 16, 99],
  MP2: [0, 1, 64, 127],
} as const;
const MP1_OFFSET = 30;
const MP2_OFFSET = 31;

function validId(id: number): boolean {
  return Number.isInteger(id) && id >= 0 && id <= 127;
}

export function validateMasterBackup(backup: Uint8Array): void {
  if (backup.length !== REGION_SIZE || !nvrsumMatches(backup) ||
      String.fromCharCode(...backup.subarray(V3_KMSI_OFFSET, V3_KMSI_OFFSET + 4)) !== 'KMSI' ||
      !(backup[MP1_OFFSET] <= 16 || backup[MP1_OFFSET] === 99) || !validId(backup[MP2_OFFSET])) {
    throw new Error('A valid v3 backup with legal master settings is required.');
  }
}

function checksum(image: Uint8Array): void {
  const value = computeNvrsumRange(image, 0, CHECKSUM_OFFSET);
  image[CHECKSUM_OFFSET] = value & 255;
  image[CHECKSUM_OFFSET + 1] = value >> 8;
}
function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}
function ids(connectedId: number, backup: Uint8Array): number[] {
  if (!validId(connectedId)) throw new Error('Invalid connected unit ID.');
  return [...new Set([connectedId, backup[MP2_OFFSET], ...MASTER_SAMPLES.MP2])];
}

/** Read using the wildcard while accepting only the known transition IDs. */
export async function readMasterImage(
  transport: MidiTransport, connectedId: number, backup: Uint8Array,
): Promise<Uint8Array> {
  return readAll(transport, { mp2: 0, chunkSize: VERIFICATION_READ_CHUNK_SIZE, allowedReplyIds: ids(connectedId, backup) });
}

/** Write one master byte and verify the entire expected image. */
export async function writeMasterByte(
  transport: MidiTransport, connectedId: number, backup: Uint8Array,
  expected: Uint8Array, offset: 30 | 31, value: number,
): Promise<Uint8Array> {
  const next = Uint8Array.from(expected);
  next[offset] = value;
  checksum(next);
  await writeMemory(transport, REGION_START + offset, [value], 0, ids(connectedId, backup));
  const actual = await readMasterImage(transport, connectedId, backup);
  if (!equal(next, actual)) {
    throw new ComparisonError('Master write read-back differs from the expected image.', next, actual);
  }
  return next;
}

/**
 * Recover only a master-only transition from a validated saved backup.
 * The caller must explicitly confirm the same isolated device after reconnect.
 * No writes occur until a complete, checksum-valid image matches the backup
 * except for allowed test values in the two master bytes and the checksum.
 */
export async function recoverMaster(
  transport: MidiTransport, connectedId: number, backup: Uint8Array,
): Promise<void> {
  const original = Uint8Array.from(backup);
  validateMasterBackup(original);
  let current = await readMasterImage(transport, connectedId, original);
  if (![original[MP1_OFFSET], ...MASTER_SAMPLES.MP1].includes(current[MP1_OFFSET]) ||
      ![original[MP2_OFFSET], ...MASTER_SAMPLES.MP2].includes(current[MP2_OFFSET])) {
    throw new Error('Master values fall outside this test’s recovery scope.');
  }
  const allowed = Uint8Array.from(original);
  allowed[MP1_OFFSET] = current[MP1_OFFSET];
  allowed[MP2_OFFSET] = current[MP2_OFFSET];
  checksum(allowed);
  if (!equal(current, allowed)) {
    throw new Error('Memory differs outside the master test. No recovery write was sent.');
  }
  // Restore MP2 last. Every request uses the wildcard and verifies the image,
  // so a change in the active ID cannot strand the next request.
  for (const offset of [MP1_OFFSET, MP2_OFFSET] as const) {
    if (current[offset] !== original[offset]) {
      current = await writeMasterByte(transport, connectedId, original, current, offset, original[offset]);
    }
  }
  if (!equal(current, original)) throw new Error('Master recovery could not be verified.');
}
