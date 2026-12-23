import { describe, expect, it } from 'vitest';
import { createMockBoardRegion, MOCK_UNIT_ID } from '../src/ui/diagnostics/capture';
import {
  BackupFormatError,
  decodeBackupFile,
  encodeBackupJson,
} from '../src/backup-formats';
import { encodeBulkDump, V2X_SIZE } from '../src/sysex';

const image = createMockBoardRegion();

function expectBackupError(action: () => unknown, code: BackupFormatError['code']): void {
  try {
    action();
  } catch (error) {
    if (!(error instanceof BackupFormatError)) throw error;
    expect(error.code).toBe(code);
    return;
  }
  throw new Error(`Expected backup error ${code}`);
}

describe('backup formats', () => {
  it('round-trips raw binary, SysEx and versioned JSON without changing image bytes', () => {
    const binary = Uint8Array.from(image);
    const sysex = encodeBulkDump(image, MOCK_UNIT_ID);
    const json = encodeBackupJson(image);

    for (const [format, contents] of [
      ['bin', binary],
      ['syx', sysex],
      ['json', json],
    ] as const) {
      expect(decodeBackupFile(format, contents)).toEqual(image);
    }
  });

  it('returns a defensive copy for raw binary input', () => {
    const input = Uint8Array.from(image);
    const decoded = decodeBackupFile('bin', input);
    input[0] ^= 0xff;
    expect(decoded).toEqual(image);
  });

  it('rejects truncated and checksum-corrupt binary backups', () => {
    expectBackupError(() => decodeBackupFile('bin', image.subarray(0, -1)), 'invalid-length');
    const corrupt = Uint8Array.from(image);
    corrupt[100] ^= 1;
    expectBackupError(() => decodeBackupFile('bin', corrupt), 'checksum');
  });

  it('rejects malformed and checksum-corrupt SysEx backups', () => {
    expectBackupError(() => decodeBackupFile('syx', new Uint8Array([0xf0, 0xf7])), 'malformed');
    const truncated = encodeBulkDump(image, MOCK_UNIT_ID);
    const incomplete = Uint8Array.from([...truncated.slice(0, -2), 0xf7]);
    expectBackupError(() => decodeBackupFile('syx', incomplete), 'malformed');

    const corrupt = encodeBulkDump(image, MOCK_UNIT_ID);
    corrupt[5] ^= 1;
    expectBackupError(() => decodeBackupFile('syx', corrupt), 'checksum');
  });

  it('returns a typed error for v2.x SysEx backups', () => {
    const v2x = encodeBulkDump(new Uint8Array(V2X_SIZE), MOCK_UNIT_ID);
    expectBackupError(() => decodeBackupFile('syx', v2x), 'v2x');
  });

  it('rejects malformed JSON, invalid byte arrays and unsupported versions', () => {
    expectBackupError(() => decodeBackupFile('json', '{'), 'malformed');
    expectBackupError(
      () => decodeBackupFile('json', JSON.stringify({
        format: 'webmidiboard-backup',
        image: Array.from(image),
      })),
      'malformed',
    );
    expectBackupError(
      () => decodeBackupFile('json', JSON.stringify({
        format: 'webmidiboard-backup',
        version: 1,
        image: [256, ...Array.from(image).slice(1)],
      })),
      'malformed',
    );
    expectBackupError(
      () => decodeBackupFile('json', JSON.stringify({
        format: 'webmidiboard-backup',
        version: 2,
        image: Array.from(image),
      })),
      'unsupported-version',
    );
  });

  it('validates JSON image length and checksum', () => {
    expectBackupError(
      () => decodeBackupFile('json', encodeBackupJson(image.subarray(0, -1))),
      'invalid-length',
    );
    const corrupt = Uint8Array.from(image);
    corrupt[100] ^= 1;
    expectBackupError(() => decodeBackupFile('json', encodeBackupJson(corrupt)), 'checksum');
  });
});
