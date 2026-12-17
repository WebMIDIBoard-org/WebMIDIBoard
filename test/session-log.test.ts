import { describe, expect, it } from 'vitest';
import type { SessionLogEntry } from '../src/transport';
import { bytesToHex, formatSessionLog, hexToBytes, parseSessionLog } from '../src/transport';

// The real probe (docs/memory-layout.md §4.1.2): read one byte at $201F
// with the $00 any-unit wildcard; the board (MP2 $32) answers with a
// Write-framed message echoing the address/count nibbles. Verified against
// buildRead + packNibbles.
const PROBE_READ = { t: 0, dir: 'out' as const, hex: 'F0 07 00 4D 06 02 00 01 0F 00 00 00 01 F7' };
const PROBE_REPLY = { t: 118, dir: 'in' as const, hex: 'F0 07 32 4D 05 02 00 01 0F 00 00 00 01 03 02 F7' };

describe('bytesToHex', () => {
  it('serializes space-separated two-digit uppercase hex', () => {
    expect(bytesToHex([0xf0, 0x07, 0x4d, 0x06])).toBe('F0 07 4D 06');
    expect(bytesToHex([0x20, 0x1f, 0x00, 0x01, 0xf7])).toBe('20 1F 00 01 F7');
  });

  it('round-trips all 256 values through hexToBytes', () => {
    const all = new Uint8Array(256).map((_, i) => i);
    expect(hexToBytes(bytesToHex(all))).toEqual(all);
  });

  it('serializes an empty message as the empty string', () => {
    expect(bytesToHex(new Uint8Array(0))).toBe('');
  });

  it.each([256, -1, 1.5, 0x100])(
    'rejects a non-byte value (%i) rather than masking it',
    (value) => {
      expect(() => bytesToHex([0xf0, value])).toThrow(RangeError);
    },
  );
});

describe('hexToBytes', () => {
  it('parses canonical and lowercase hex into the same bytes', () => {
    const canonical = hexToBytes('F0 07 32 4D 05 20 1F 00 01 03 02 F7');
    expect(Array.from(canonical)).toEqual([
      0xf0, 0x07, 0x32, 0x4d, 0x05, 0x20, 0x1f, 0x00, 0x01, 0x03, 0x02, 0xf7,
    ]);
    expect(Array.from(hexToBytes('f0 07 32 4d 05'))).toEqual([
      0xf0, 0x07, 0x32, 0x4d, 0x05,
    ]);
  });

  it('parses the empty string to an empty message', () => {
    expect(Array.from(hexToBytes(''))).toEqual([]);
  });

  it.each(['F0 7', 'F 0', 'G0', 'F0  ', ' F0', 'F00 7', 'F0-07'])(
    'rejects malformed hex (%s)',
    (hex) => {
      expect(() => hexToBytes(hex)).toThrow(SyntaxError);
    },
  );
});

describe('formatSessionLog', () => {
  it('emits one JSON object per line, keys in order, trailing newline', () => {
    expect(formatSessionLog([PROBE_READ, PROBE_REPLY])).toBe(
      '{"t":0,"dir":"out","hex":"F0 07 00 4D 06 02 00 01 0F 00 00 00 01 F7"}\n' +
        '{"t":118,"dir":"in","hex":"F0 07 32 4D 05 02 00 01 0F 00 00 00 01 03 02 F7"}\n',
    );
  });

  it('formats an empty log as the empty string', () => {
    expect(formatSessionLog([])).toBe('');
  });

  it.each([
    [{ t: 12.5, dir: 'out', hex: 'F0' } as unknown as SessionLogEntry, /"t" must be a non-negative integer/],
    [{ t: -1, dir: 'out', hex: 'F0' } as unknown as SessionLogEntry, /"t" must be a non-negative integer/],
    [{ t: 1, dir: 'sideways', hex: 'F0' } as unknown as SessionLogEntry, /"dir" must be/],
    [{ t: 1, dir: 'out', hex: 'f0 07' } as unknown as SessionLogEntry, /uppercase/],
    [{ t: 1, dir: 'out', hex: 'F0 7' } as unknown as SessionLogEntry, /two-digit/],
    [{ t: 1, dir: 'out', hex: 42 } as unknown as SessionLogEntry, /"hex" must be/],
  ])(
    'rejects a non-canonical entry',
    (entry: SessionLogEntry, message: RegExp) => {
      expect(() => formatSessionLog([entry])).toThrow(message);
    },
  );
});

describe('parseSessionLog', () => {
  it('parses the formatted log back into equal entries', () => {
    const text = formatSessionLog([PROBE_READ, PROBE_REPLY]);
    expect(parseSessionLog(text)).toEqual([PROBE_READ, PROBE_REPLY]);
  });

  it('normalizes lowercase hex to the canonical uppercase form', () => {
    const parsed = parseSessionLog('{"t":5,"dir":"out","hex":"f0 07 32 4d"}');
    expect(parsed).toEqual([{ t: 5, dir: 'out', hex: 'F0 07 32 4D' }]);
  });

  it('tolerates blank lines and CRLF endings', () => {
    const text =
      '{"t":0,"dir":"out","hex":"F0 F7"}\r\n' +
      '\r\n' +
      '{"t":7,"dir":"in","hex":"F0 7F F7"}\r\n';
    expect(parseSessionLog(text)).toEqual([
      { t: 0, dir: 'out', hex: 'F0 F7' },
      { t: 7, dir: 'in', hex: 'F0 7F F7' },
    ]);
  });

  it('ignores unknown fields (forward compatibility)', () => {
    const parsed = parseSessionLog(
      '{"t":0,"dir":"out","hex":"F0 F7","source":"capture-page"}',
    );
    expect(parsed).toEqual([{ t: 0, dir: 'out', hex: 'F0 F7' }]);
  });

  it('parses an empty string (and blank-only text) to no entries', () => {
    expect(parseSessionLog('')).toEqual([]);
    expect(parseSessionLog('\n  \n')).toEqual([]);
  });

  it.each([
    ['{not json', /line 1/],
    ['null', /line 1/],
    ['[1, 2]', /line 1/],
    ['{"t":1.5,"dir":"out","hex":"F0"}', /line 1/],
    ['{"t":-3,"dir":"out","hex":"F0"}', /line 1/],
    ['{"dir":"out","hex":"F0"}', /line 1/],
    ['{"t":1,"hex":"F0"}', /line 1/],
    ['{"t":1,"dir":"sideways","hex":"F0"}', /line 1/],
    ['{"t":1,"dir":"out"}', /line 1/],
    ['{"t":1,"dir":"out","hex":"F0 7"}', /line 1/],
  ])('rejects %s with the offending line number', (line, message) => {
    expect(() => parseSessionLog(line)).toThrow(message);
  });

  it('reports a fault on the second line as line 2', () => {
    const text =
      '{"t":0,"dir":"out","hex":"F0 F7"}\n' + '{"t":x,"dir":"in","hex":"F0"}\n';
    // `t` as a bare `x` is invalid JSON on that line.
    expect(() => parseSessionLog(text)).toThrow(/line 2/);
  });
});

describe('round trip', () => {
  const entries: SessionLogEntry[] = [
    PROBE_READ,
    PROBE_REPLY,
    { t: 340, dir: 'out', hex: PROBE_REPLY.hex },
    { t: 512, dir: 'in', hex: 'F0 07 32 4D 7F F7' },
    { t: 512, dir: 'in', hex: '' },
  ];

  it('parse ∘ format is the identity on entries', () => {
    expect(parseSessionLog(formatSessionLog(entries))).toEqual(entries);
  });

  it('format ∘ parse is byte-identical on canonical text', () => {
    const text = formatSessionLog(entries);
    expect(formatSessionLog(parseSessionLog(text))).toBe(text);
  });

  it('format ∘ parse normalizes a lowercase-hex log to the canonical form', () => {
    const text = formatSessionLog(entries);
    // The JSON keys and the "in"/"out" dir values are already lowercase, so
    // lowercasing the text only affects the hex — exactly the input a hand-edited
    // log might have.
    expect(formatSessionLog(parseSessionLog(text.toLowerCase()))).toBe(text);
  });
});
