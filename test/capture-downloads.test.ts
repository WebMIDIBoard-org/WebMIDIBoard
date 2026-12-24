// Capture downloads (plan step 29): file naming from the label, and the
// acceptance round-trip — three files that parse back.

import { describe, expect, it } from 'vitest';
import { decodeBulkDump } from '../src/sysex';
import {
  hexToBytes,
  parseSessionLog,
  ReplayTransport,
} from '../src/transport';
import {
  buildCaptureFiles,
  captureFileBase,
  createMockBoardRegion,
  fileNameFor,
  MOCK_UNIT_ID,
} from '../src/ui/diagnostics/capture';

describe('captureFileBase / fileNameFor', () => {
  it('collapses unsafe character runs to a single dash', () => {
    expect(captureFileBase('my board (v3)!')).toBe('my-board-v3');
    expect(captureFileBase('a..b--c')).toBe('a..b--c');
  });

  it('trims leading and trailing dots and dashes', () => {
    expect(captureFileBase('.hidden.')).toBe('hidden');
    expect(captureFileBase('-a-')).toBe('a');
    expect(captureFileBase('...')).toBe('capture');
  });

  it('caps at 64 characters and never ends on a dot or dash', () => {
    expect(captureFileBase('a'.repeat(100))).toBe('a'.repeat(64));
    const long = captureFileBase(`${'a'.repeat(63)}-.`);
    expect(long).toHaveLength(63);
    expect(long).not.toMatch(/[.-]$/);
  });

  it('falls back to "capture" for empty or all-unsafe labels', () => {
    expect(captureFileBase('')).toBe('capture');
    expect(captureFileBase('!!??')).toBe('capture');
    expect(fileNameFor('', 'bin')).toBe('capture.bin');
    expect(fileNameFor('my board (v3)!', 'syx')).toBe('my-board-v3.syx');
    expect(fileNameFor('my board (v3)!', 'log')).toBe('my-board-v3.log');
  });
});

describe('buildCaptureFiles', () => {
  // The probe exchange (unit ID $10), in the session-log's JSON Lines form.
  const LOG = [
    '{"t":12,"dir":"out","hex":"F0 07 00 4D 06 20 00 1F 00 00 00 00 01 F7"}',
    '{"t":40,"dir":"in","hex":"F0 07 10 4D 06 20 00 1F 00 00 00 00 01 F7"}',
  ].join('\n');

  it('names one file per format, all from the label', () => {
    const files = buildCaptureFiles(new Uint8Array(8192), MOCK_UNIT_ID, LOG, 'my board (v3)!');
    expect(files.map((file) => file.name)).toEqual([
      'my-board-v3.bin',
      'my-board-v3.syx',
      'my-board-v3.json',
      'my-board-v3.log',
    ]);
    expect(files.map((file) => file.mime)).toEqual([
      'application/octet-stream',
      'audio/midi',
      'application/json',
      'text/plain',
    ]);
  });

  it('acceptance: a full 8192-byte read parses back — .bin equals the .syx payload, .log round-trips', () => {
    const region = createMockBoardRegion();
    expect(region.length).toBe(8192);
    const files = buildCaptureFiles(region, MOCK_UNIT_ID, LOG, 'my board (v3)!');
    const [bin, syx, json, logFile] = files;

    // The .bin is the raw read, byte for byte.
    expect(bin.data).toEqual(region);

    // The .syx decodes as a v3 dump whose payload is the read itself.
    const dump = decodeBulkDump(syx.data as Uint8Array);
    expect(dump.class).toBe('v3');
    expect(dump.mp2).toBe(MOCK_UNIT_ID);
    expect(dump.checksumOk).toBe(true);
    expect(dump.data).toEqual(region);

    expect(JSON.parse(json.data as string)).toEqual({
      format: 'webmidiboard-backup',
      version: 1,
      image: Array.from(region),
    });

    // The .log parses back to the same entries.
    const entries = parseSessionLog(logFile.data as string);
    expect(entries).toEqual([
      { t: 12, dir: 'out', hex: 'F0 07 00 4D 06 20 00 1F 00 00 00 00 01 F7' },
      { t: 40, dir: 'in', hex: 'F0 07 10 4D 06 20 00 1F 00 00 00 00 01 F7' },
    ]);
  });

  it('the .log replays: a strict ReplayTransport re-delivers every in', async () => {
    const files = buildCaptureFiles(new Uint8Array(8192), MOCK_UNIT_ID, LOG, 'unit');
    const text = files[3]?.data as string;
    const replay = new ReplayTransport(text, { strict: true, timing: 'instant' });
    const received: Uint8Array[] = [];
    replay.onMessage((message) => received.push(message));
    for (const entry of parseSessionLog(text)) {
      if (entry.dir === 'out') replay.send(hexToBytes(entry.hex));
    }
    await Promise.resolve(); // `instant` delivers via queueMicrotask.
    expect(received).toEqual([
      Uint8Array.from([0xf0, 0x07, 0x10, 0x4d, 0x06, 0x20, 0x00, 0x1f, 0x00, 0x00, 0x00, 0x00, 0x01, 0xf7]),
    ]);
  });
});
