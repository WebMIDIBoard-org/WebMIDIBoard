import { describe, expect, it } from 'vitest';
import { buildRead, buildWrite, packNibbles } from '../src/sysex';
import {
  MockTransport,
  bytesToHex,
  parseSessionLog,
  recordTransport,
  ReplayMismatchError,
  ReplayTransport,
  type SessionLogEntry,
} from '../src/transport';
import { TransportStateError } from '../src/transport';

// Byte-verified vectors (the same ones the recorder test uses).
const READ_REQ = buildRead(0x2000, 1, 0x11);
const READ_REPLY = new Uint8Array([
  0xf0, 0x07, 0x11, 0x4d, 0x05,
  ...packNibbles([0x20, 0x00, 0x00, 0x01]),
  ...packNibbles([0x12]),
  0xf7,
]);
const WRITE_REQ = buildWrite(0x2001, [0x07], 0x11);
const ACK = new Uint8Array([0xf0, 0x07, 0x11, 0x4d, 0x7f, 0xf7]);

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('ReplayTransport', () => {
  it('replays a recorded session: a matched send emits the recorded ins, byte-exact and in order', async () => {
    // Record a real (scripted) session through recordTransport…
    const clock = { now: 0 };
    const mock = new MockTransport([
      { request: READ_REQ, replies: [READ_REPLY, ACK] },
      { request: WRITE_REQ, replies: [] },
    ]);
    const rec = recordTransport(mock, { now: () => clock.now });
    clock.now = 250;
    rec.send(READ_REQ);
    clock.now = 1000;
    await flush();
    clock.now = 5000;
    rec.send(WRITE_REQ);

    // …then hand the *text* of the log to a replay (round trip included)…
    const replay = new ReplayTransport(parseSessionLog(rec.formatLog()));
    const got: Uint8Array[] = [];
    replay.onMessage((m) => got.push(m));

    replay.send(READ_REQ);
    await flush();
    expect(got.map((x) => Array.from(x))).toEqual([
      Array.from(READ_REPLY),
      Array.from(ACK),
    ]);

    replay.send(WRITE_REQ); // a request that drew no reply emits nothing
    await flush();
    expect(got.length).toBe(2);
    expect(replay.sent.map((x) => Array.from(x))).toEqual([
      Array.from(READ_REQ),
      Array.from(WRITE_REQ),
    ]);
    expect(replay.unmatched).toEqual([]);
  });

  it('accepts the JSON Lines string directly', async () => {
    const clock = { now: 0 };
    const mock = new MockTransport([
      { request: READ_REQ, replies: [READ_REPLY] },
    ]);
    const rec = recordTransport(mock, { now: () => clock.now });
    clock.now = 10;
    rec.send(READ_REQ);
    await flush();

    const replay = new ReplayTransport(rec.formatLog());
    const got: Uint8Array[] = [];
    replay.onMessage((m) => got.push(m));
    replay.send(READ_REQ);
    await flush();
    expect(got.map((x) => Array.from(x))).toEqual([Array.from(READ_REPLY)]);
  });

  it('strict: a mismatching send throws ReplayMismatchError with the recorded fields', () => {
    const log: SessionLogEntry[] = [
      { t: 250, dir: 'out', hex: bytesToHex(READ_REQ) },
      { t: 1000, dir: 'in', hex: bytesToHex(READ_REPLY) },
    ];
    const replay = new ReplayTransport(log, { strict: true });
    const wrong = new Uint8Array(READ_REQ);
    wrong[3] = 0x4e; // one byte off

    let error: unknown;
    try {
      replay.send(wrong);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ReplayMismatchError);
    const err = error as ReplayMismatchError;
    expect(err.index).toBe(0);
    expect(err.t).toBe(250);
    expect(Array.from(err.expected ?? [])).toEqual(Array.from(READ_REQ));
    expect(Array.from(err.actual)).toEqual(Array.from(wrong));
    expect(err.message).toContain(bytesToHex(READ_REQ));
    expect(err.message).toContain(bytesToHex(wrong));
  });

  it('non-strict: a mismatch is recorded in unmatched, and the correct send afterwards still matches', async () => {
    const log: SessionLogEntry[] = [
      { t: 250, dir: 'out', hex: bytesToHex(READ_REQ) },
      { t: 1000, dir: 'in', hex: bytesToHex(READ_REPLY) },
    ];
    const replay = new ReplayTransport(log);
    const got: Uint8Array[] = [];
    replay.onMessage((m) => got.push(m));
    const wrong = new Uint8Array(READ_REQ);
    wrong[3] = 0x4e;

    replay.send(wrong); // no throw
    expect(replay.unmatched.map((x) => Array.from(x))).toEqual([Array.from(wrong)]);
    await flush();
    expect(got).toEqual([]); // a mismatch emits nothing…

    replay.send(READ_REQ); // …and the cursor still waits for the right one
    await flush();
    expect(got.map((x) => Array.from(x))).toEqual([Array.from(READ_REPLY)]);
    expect(replay.unmatched).toHaveLength(1);
    expect(replay.sent).toHaveLength(2);
  });

  it('a send after the log is exhausted throws in strict mode, with null fields', () => {
    const log: SessionLogEntry[] = [
      { t: 250, dir: 'out', hex: bytesToHex(READ_REQ) },
    ];
    const replay = new ReplayTransport(log, { strict: true });
    replay.send(READ_REQ); // consumes the only out
    let error: unknown;
    try {
      replay.send(WRITE_REQ);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ReplayMismatchError);
    const err = error as ReplayMismatchError;
    expect(err.index).toBeNull();
    expect(err.t).toBeNull();
    expect(err.expected).toBeNull();
    expect(Array.from(err.actual)).toEqual(Array.from(WRITE_REQ));
  });

  it('a send after the log is exhausted is unmatched in non-strict mode', () => {
    const log: SessionLogEntry[] = [
      { t: 250, dir: 'out', hex: bytesToHex(READ_REQ) },
    ];
    const replay = new ReplayTransport(log);
    replay.send(READ_REQ);
    replay.send(WRITE_REQ);
    expect(replay.unmatched.map((x) => Array.from(x))).toEqual([Array.from(WRITE_REQ)]);
  });

  it('fidelity: schedules each in with max(0, in.t − matchedOut.t)', async () => {
    const log: SessionLogEntry[] = [
      { t: 250, dir: 'out', hex: bytesToHex(READ_REQ) },
      { t: 1000, dir: 'in', hex: bytesToHex(READ_REPLY) }, // 750 ms after the out
      { t: 100, dir: 'in', hex: bytesToHex(ACK) }, // negative delta → clamped to 0
    ];
    const jobs: { run: () => void; delay: number }[] = [];
    const replay = new ReplayTransport(log, {
      timing: 'fidelity',
      schedule: (job, delay) => jobs.push({ run: job, delay }),
    });
    const got: Uint8Array[] = [];
    replay.onMessage((m) => got.push(m));

    replay.send(READ_REQ);
    expect(jobs.map((j) => j.delay)).toEqual([750, 0]);

    for (const job of jobs) job.run();
    expect(got.map((x) => Array.from(x))).toEqual([
      Array.from(READ_REPLY),
      Array.from(ACK),
    ]);
  });

  it('fidelity: pending jobs that fire after close() deliver nothing', async () => {
    const log: SessionLogEntry[] = [
      { t: 250, dir: 'out', hex: bytesToHex(READ_REQ) },
      { t: 1000, dir: 'in', hex: bytesToHex(READ_REPLY) },
    ];
    const jobs: { run: () => void }[] = [];
    const replay = new ReplayTransport(log, {
      timing: 'fidelity',
      schedule: (job) => jobs.push({ run: job }),
    });
    const got: Uint8Array[] = [];
    replay.onMessage((m) => got.push(m));

    replay.send(READ_REQ);
    expect(jobs).toHaveLength(1);
    replay.close();
    for (const job of jobs) job.run(); // late job, post-close
    expect(got).toEqual([]);
  });

  it('in entries recorded before the first out are never emitted', async () => {
    const log: SessionLogEntry[] = [
      { t: 0, dir: 'in', hex: bytesToHex(ACK) }, // leading — no out released it
      { t: 250, dir: 'out', hex: bytesToHex(READ_REQ) },
      { t: 1000, dir: 'in', hex: bytesToHex(READ_REPLY) },
    ];
    const replay = new ReplayTransport(log);
    const got: Uint8Array[] = [];
    replay.onMessage((m) => got.push(m));

    replay.send(READ_REQ);
    await flush();
    expect(got.map((x) => Array.from(x))).toEqual([Array.from(READ_REPLY)]);

    replay.send(WRITE_REQ); // exhausted — and still…
    await flush();
    expect(got.length).toBe(1); // …the leading in was never emitted
  });

  it('close() settles closed once (onState), and send then throws TransportStateError', () => {
    const replay = new ReplayTransport([]); // an empty log is legal
    expect(replay.state).toBe('ready');
    const states: string[] = [];
    replay.onState((s) => states.push(s));
    replay.close();
    expect(replay.state).toBe('closed');
    expect(states).toEqual(['closed']);
    replay.close(); // idempotent
    expect(states).toEqual(['closed']);
    expect(() => replay.send(READ_REQ)).toThrow(TransportStateError);
  });

  it('an unsubscribed onMessage receives nothing', async () => {
    const log: SessionLogEntry[] = [
      { t: 250, dir: 'out', hex: bytesToHex(READ_REQ) },
      { t: 1000, dir: 'in', hex: bytesToHex(READ_REPLY) },
    ];
    const replay = new ReplayTransport(log);
    let calls = 0;
    const unsub = replay.onMessage(() => calls++);
    unsub();
    replay.send(READ_REQ);
    await flush();
    expect(calls).toBe(0);
  });
});
