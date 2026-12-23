import { decodeBulkDump } from './sysex';
import { CHECKSUM_COVERED, NVRAM_SIZE, nvrsumMatches } from './sysex/checksum';

export const BACKUP_JSON_FORMAT = 'webmidiboard-backup';
export const BACKUP_JSON_VERSION = 1;

export type BackupFileFormat = 'bin' | 'syx' | 'json';

export type BackupFormatErrorCode =
  | 'malformed'
  | 'invalid-length'
  | 'checksum'
  | 'v2x'
  | 'unsupported-version';

export class BackupFormatError extends Error {
  readonly code: BackupFormatErrorCode;

  constructor(code: BackupFormatErrorCode, message: string) {
    super(message);
    this.name = 'BackupFormatError';
    this.code = code;
  }
}

interface BackupJson {
  readonly format: typeof BACKUP_JSON_FORMAT;
  readonly version: typeof BACKUP_JSON_VERSION;
  readonly image: number[];
}

function validateImage(image: Uint8Array): void {
  if (image.length !== NVRAM_SIZE) {
    throw new BackupFormatError(
      'invalid-length',
      `Backup must be exactly ${NVRAM_SIZE} bytes; received ${image.length}`,
    );
  }
  if (!nvrsumMatches(image, CHECKSUM_COVERED)) {
    throw new BackupFormatError('checksum', 'Backup NVRCSUM checksum mismatch');
  }
}

export function encodeBackupJson(image: Uint8Array): string {
  const backup: BackupJson = {
    format: BACKUP_JSON_FORMAT,
    version: BACKUP_JSON_VERSION,
    image: Array.from(image),
  };
  return `${JSON.stringify(backup, null, 2)}\n`;
}

function decodeBackupJson(text: string): Uint8Array {
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    throw new BackupFormatError('malformed', 'Backup JSON is not valid JSON');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BackupFormatError('malformed', 'Backup JSON must be an object');
  }
  const record = value as Record<string, unknown>;
  if (record.format !== BACKUP_JSON_FORMAT) {
    throw new BackupFormatError('malformed', 'Unrecognized backup JSON format');
  }
  if (typeof record.version !== 'number' || !Number.isInteger(record.version)) {
    throw new BackupFormatError('malformed', 'Backup JSON version must be an integer');
  }
  if (record.version !== BACKUP_JSON_VERSION) {
    throw new BackupFormatError(
      'unsupported-version',
      `Unsupported backup JSON version: ${String(record.version)}`,
    );
  }
  if (!Array.isArray(record.image)) {
    throw new BackupFormatError('malformed', 'Backup JSON image must be an array of bytes');
  }
  if (record.image.length !== NVRAM_SIZE) {
    throw new BackupFormatError(
      'invalid-length',
      `Backup must be exactly ${NVRAM_SIZE} bytes; received ${record.image.length}`,
    );
  }
  const image = new Uint8Array(record.image.length);
  for (let index = 0; index < record.image.length; index++) {
    const byte: unknown = record.image[index];
    if (typeof byte !== 'number' || !Number.isInteger(byte) || byte < 0 || byte > 0xff) {
      throw new BackupFormatError(
        'malformed',
        `Backup JSON image entry ${index} is not a byte`,
      );
    }
    image[index] = byte;
  }
  return image;
}

export function decodeBackupFile(format: BackupFileFormat, contents: Uint8Array | string): Uint8Array {
  let image: Uint8Array;
  if (format === 'json') {
    if (typeof contents !== 'string') {
      throw new BackupFormatError('malformed', 'Backup JSON must be provided as text');
    }
    image = decodeBackupJson(contents);
  } else {
    if (format !== 'bin' && format !== 'syx') {
      throw new BackupFormatError('malformed', `Unsupported backup file format: ${String(format)}`);
    }
    if (!(contents instanceof Uint8Array)) {
      throw new BackupFormatError('malformed', `Backup .${format} content must be binary data`);
    }
    if (format === 'bin') {
      image = Uint8Array.from(contents);
    } else {
      const dump = decodeBulkDump(contents);
      if (dump.class === 'v2x') {
        throw new BackupFormatError('v2x', 'MIDIBoard v2.x backups are not supported');
      }
      if (dump.class === 'malformed') {
        throw new BackupFormatError('malformed', dump.reason ?? 'Malformed SysEx backup');
      }
      image = dump.data;
    }
  }
  validateImage(image);
  return image;
}
