// Session log: the wire-level record of a session with a MIDIBoard (plan
// step 27, `src/transport/`).
//
// A *session log* is every complete raw message of a session, in both
// directions, in the order they happened:
//
//   - `out` — what the app queued to the device via `MidiTransport.send()`;
//   - `in`  — what the device sent back, as reported by `onMessage` (a
//     *complete* reassembled `F0…F7` message, however WebMIDI chunked it).
//
// It is the format of the `docs/hardware-sessions/` records (JSON Lines, one
// object per line — `docs/hardware-sessions/log-format.md`) and the replay
// source for `ReplayTransport` (this step): record a session with
// `recordTransport` (or capture it from the deployed site) and play it back
// as a stand-in for the device.
//
// Each entry is `{"t", "dir", "hex"}`: `t` is the offset in integer
// milliseconds since the session start, `dir` the direction, and `hex` the
// whole wire message as space-separated two-digit *uppercase* hex bytes
// (framing included — e.g. the 14-byte probe read `"F0 07 00 4D 06 02 00 01 0F 00 00 00 01 F7"`).

/** One recorded message: one line of a session log. */
export interface SessionLogEntry {
  /** Milliseconds since the session start (non-negative integer). */
  t: number;
  /** `out`: app → device (`send`); `in`: device → app (`onMessage`). */
  dir: 'out' | 'in';
  /** The complete message: space-separated two-digit *uppercase* hex bytes. */
  hex: string;
}

/** The log's canonical `hex` form: space-separated, two-digit, uppercase. */
const CANONICAL_HEX = /^[0-9A-F]{2}(?: [0-9A-F]{2})*$/;
/** What `parseSessionLog` accepts: the same shape, either letter case. */
const ANY_CASE_HEX = /^[0-9A-Fa-f]{2}(?: [0-9A-Fa-f]{2})*$/;

/**
 * Serialize bytes as a log `hex` string (space-separated, two-digit,
 * uppercase).
 *
 * @throws {RangeError} on a value that is not a single 0–255 integer — a
 *   log must never silently mask a corrupt value (a log that lies about a
 *   byte is worse than one that refuses).
 */
export function bytesToHex(bytes: ArrayLike<number>): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (!Number.isInteger(byte) || byte < 0 || byte > 255) {
      throw new RangeError(
        `bytesToHex: byte ${i} is ${String(byte)}, not a 0–255 integer`,
      );
    }
    if (i > 0) hex += ' ';
    hex += byte.toString(16).padStart(2, '0').toUpperCase();
  }
  return hex;
}

/**
 * Parse a log `hex` string into bytes.
 *
 * Accepts either letter case (the canonical form is uppercase); the empty
 * string parses to an empty message.
 *
 * @throws {SyntaxError} if `hex` is not space-separated two-digit hex bytes.
 */
export function hexToBytes(hex: string): Uint8Array {
  if (hex !== '' && !ANY_CASE_HEX.test(hex)) {
    throw new SyntaxError(
      `hexToBytes: "${hex}" is not space-separated two-digit hex bytes`,
    );
  }
  const pairs = hex === '' ? [] : hex.split(' ');
  const out = new Uint8Array(pairs.length);
  for (let i = 0; i < pairs.length; i++) {
    out[i] = Number.parseInt(pairs[i], 16);
  }
  return out;
}

/**
 * Serialize entries as a session log: JSON Lines, one `{"t","dir","hex"}`
 * object per line (keys in that order), a trailing newline after the last
 * entry; an empty log is the empty string.
 *
 * Enforces the canonical form (see `docs/hardware-sessions/log-format.md`):
 * `t` a non-negative integer, `dir` `"out"`/`"in"`, `hex` uppercase.
 *
 * @throws {SyntaxError} (with the entry index) on any entry that is not
 *   canonical.
 */
export function formatSessionLog(
  entries: ReadonlyArray<SessionLogEntry>,
): string {
  const lines: string[] = [];
  entries.forEach((entry, i) => {
    if (typeof entry.t !== 'number' || !Number.isInteger(entry.t) || entry.t < 0) {
      throw new SyntaxError(
        `formatSessionLog: entry ${i}: "t" must be a non-negative integer (ms since the session start), got ${JSON.stringify(entry.t)}`,
      );
    }
    if (entry.dir !== 'out' && entry.dir !== 'in') {
      throw new SyntaxError(
        `formatSessionLog: entry ${i}: "dir" must be "out" or "in", got ${JSON.stringify(entry.dir)}`,
      );
    }
    if (typeof entry.hex !== 'string' || (entry.hex !== '' && !CANONICAL_HEX.test(entry.hex))) {
      throw new SyntaxError(
        `formatSessionLog: entry ${i}: "hex" must be space-separated two-digit uppercase hex bytes (or empty), got ${JSON.stringify(entry.hex)}`,
      );
    }
    lines.push(JSON.stringify({ t: entry.t, dir: entry.dir, hex: entry.hex }));
  });
  return lines.length > 0 ? lines.join('\n') + '\n' : '';
}

/**
 * Parse a session log (JSON Lines) into entries.
 *
 * Tolerates blank lines (including the trailing newline) and CRLF line
 * endings; accepts either letter case in `hex` and normalizes it to
 * uppercase; ignores unknown fields (forward compatibility).
 *
 * @throws {SyntaxError} naming the offending line (1-based) on the first
 *   line that is not a JSON object with a valid `t`, `dir`, and `hex`.
 */
export function parseSessionLog(text: string): SessionLogEntry[] {
  const out: SessionLogEntry[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new SyntaxError(
        `session log line ${i + 1}: not valid JSON: ${trunc(line)}`,
      );
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new SyntaxError(
        `session log line ${i + 1}: must be a JSON object with "t", "dir" and "hex"`,
      );
    }
    const obj = value as Record<string, unknown>;
    const t = obj.t;
    const dir = obj.dir;
    const hex = obj.hex;
    if (typeof t !== 'number' || !Number.isInteger(t) || t < 0) {
      throw new SyntaxError(
        `session log line ${i + 1}: "t" must be a non-negative integer (ms since the session start), got ${JSON.stringify(t)}`,
      );
    }
    if (dir !== 'out' && dir !== 'in') {
      throw new SyntaxError(
        `session log line ${i + 1}: "dir" must be "out" or "in", got ${JSON.stringify(dir)}`,
      );
    }
    if (typeof hex !== 'string' || (hex !== '' && !ANY_CASE_HEX.test(hex))) {
      throw new SyntaxError(
        `session log line ${i + 1}: "hex" must be space-separated two-digit hex bytes (or empty), got ${JSON.stringify(hex)}`,
      );
    }
    out.push({ t, dir, hex: hex.toUpperCase() });
  }
  return out;
}

/** Keep an error message bounded when the offending line is long. */
function trunc(s: string): string {
  return s.length > 60 ? `${s.slice(0, 60)}…` : s;
}
