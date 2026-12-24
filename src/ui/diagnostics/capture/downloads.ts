// Capture downloads (plan step 29): the three files offered once a full read
// has succeeded — the raw 8192 bytes (`.bin`), the same read encoded as a
// bulk-dump SysEx (`.syx`), and the wire-level session log (`.log`).
//
// Pure: builds the file contents. The page does the browser-side part (Blob +
// object URL + anchor click). No DOM, no device.

import { encodeBulkDump } from '../../../sysex';
import { encodeBackupJson } from '../../../backup-formats';
import { fileNameFor } from './view-model';

/** One downloadable capture file. */
export interface CaptureFile {
  /** The file name to save as, including extension. */
  readonly name: string;
  /** The MIME type for the Blob. */
  readonly mime: string;
  /** Raw bytes (`.bin`/`.syx`) or text (`.log`). */
  readonly data: Uint8Array | string;
}

/**
 * The capture downloads for a completed read. `label` names all files (after
 * sanitization — see `captureFileBase`); `mp2` is the unit's SysEx ID for the
 * `.syx` header (`$00` wildcard when unknown); `log` is the session's JSON
 * Lines log.
 */
export function buildCaptureFiles(
  raw: Uint8Array,
  mp2: number,
  log: string,
  label: string,
): CaptureFile[] {
  return [
    {
      name: fileNameFor(label, 'bin'),
      mime: 'application/octet-stream',
      data: raw,
    },
    {
      name: fileNameFor(label, 'syx'),
      mime: 'audio/midi',
      data: encodeBulkDump(raw, mp2),
    },
    {
      name: fileNameFor(label, 'json'),
      mime: 'application/json',
      data: encodeBackupJson(raw),
    },
    {
      name: fileNameFor(label, 'log'),
      mime: 'text/plain',
      data: log,
    },
  ];
}
