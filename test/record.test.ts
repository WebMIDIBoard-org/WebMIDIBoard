import { describe, expect, it } from 'vitest';
import { buildRead, buildWrite, packNibbles } from '../src/sysex';
import {
  MockTransport,
  bytesToHex,
  parseSessionLog,
  recordTransport,
  type MockExchange,
  type RecordedTransport,
} from '../src/transport';
import { TransportStateError } from '../src/transport';

// Vectors with the real builders (plan step 27 — recorder).
const READ_REQ = buildRead(0x2000, 1, 0x11);
const READ_REPLY = new Uint8Array([
  0xf0, 0x07, 0x11, 0x4d, 0x05,
  ...packNibbles([0x20, 0x00, 0x00, 0x01]), // echoed address/count nibbles
  ...packNibbles([0x12]), // the stored byte
  0xf7,
]);
const WRITE_REQ = buildWrite(0x2001, [0x07], 0x11);
const ACK = new Uint8Array([0xf0, 0x07, 0x11, 0x4d, 0x7f, 0xf7]);

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeRecorder(
  clock: { now: number },
  script: ReadonlyArray<MockExchange>,
): RecordedTransport {
  return recordTransport(new MockTransport(script), { now: () => clock.now });
}

describe('recordTransport', () => {
  it('records sends and replies in order, stamped from the session start', async () => {
    const clock = { now: 0 };
    const rec = makeRecorder(clock, [
      { request: READ_REQ, replies: [READ_REPLY, ACK] },
      { request: WRITE_REQ, replies: [] },
    ]);

    clock.now = 250;
    rec.send(READ_REQ);
    expect(rec.entries).toEqual([
      { t: 250, dir: 'out', hex: bytesToHex(READ_REQ) },
    ]);

    clock.now = 1000;
    await flush(); // the microtask replies stamp at the current clock
    expect(rec.entries).toEqual([
      { t: 250, dir: 'out', hex: bytesToHex(READ_REQ) },
      { t: 1000, dir: 'in', hex: bytesToHex(READ_REPLY) },
      { t: 1000, dir: 'in', hex: bytesToHex(ACK) },
    ]);

    clock.now = 5000;
    rec.send(WRITE_REQ); // a request that draws no reply
    expect(rec.entries).toEqual([
      { t: 250, dir: 'out', hex: bytesToHex(READ_REQ) },
      { t: 1000, dir: 'in', hex: bytesToHex(READ_REPLY) },
      { t: 1000, dir: 'in', hex: bytesToHex(ACK) },
      { t: 5000, dir: 'out', hex: bytesToHex(WRITE_REQ) },
    ]);
  });

  it('clamps a backwards clock to t=0 rather than a negative stamp', async () => {
    const clock = { now: 5000 };
    const rec = makeRecorder(clock, []);
    clock.now = 2500; // the clock went backwards
    rec.send(READ_REQ);
    expect(rec.entries[0].t).toBe(0);
  });

  it('records the in entry before the app callback runs', async () => {
    const clock = { now: 0 };
    const rec = makeRecorder(clock, [
      { request: READ_REQ, replies: [READ_REPLY] },
    ]);
    let seen = -1;
    rec.onMessage(() => {
      seen = rec.entries.length;
    });
    rec.send(READ_REQ);
    await flush();
    // At the moment the callback runs, the log already holds the send and
    // this reply — the in entry is recorded before the app sees the message.
    expect(seen).toBe(2);
  });

  it('returns a copy from entries — mutating it does not touch the log', () => {
    const clock = { now: 0 };
    const rec = makeRecorder(clock, []);
    rec.send(READ_REQ);
    const snapshot = rec.entries;
    snapshot.push({ t: -1, dir: 'out', hex: 'XX' });
    expect(rec.entries).toHaveLength(1);
  });

  it('delegates state, onState, and close to the inner transport', () => {
    const clock = { now: 0 };
    const rec = makeRecorder(clock, []);
    expect(rec.state).toBe('ready');
    const states: string[] = [];
    rec.onState((state) => states.push(state));
    rec.close();
    expect(rec.state).toBe('closed');
    expect(states).toEqual(['closed']);
    rec.close(); // idempotent, like the inner
    expect(states).toEqual(['closed']);
  });

  it('does not record a send the inner transport rejects', () => {
    const clock = { now: 0 };
    const rec = makeRecorder(clock, []);
    rec.close();
    expect(() => rec.send(READ_REQ)).toThrow(TransportStateError);
    expect(rec.entries).toEqual([]);
  });

  it('stops delivering to an unsubscribed callback, but the tap keeps recording', async () => {
    const clock = { now: 0 };
    const mock = new MockTransport([
      { request: READ_REQ, replies: [READ_REPLY] },
    ]);
    const rec = recordTransport(mock, { now: () => clock.now });
    let calls = 0;
    const unsub = rec.onMessage(() => calls++);

    clock.now = 100;
    rec.send(READ_REQ);
    await flush();
    expect(calls).toBe(1);
    expect(rec.entries).toHaveLength(2);

    mock.script({ request: READ_REQ, replies: [READ_REPLY] });
    unsub();
    clock.now = 200;
    rec.send(READ_REQ);
    await flush();
    expect(calls).toBe(1); // no delivery to the unsubscribed callback —
    expect(rec.entries).toHaveLength(4); // — but the tap keeps logging the wire
    expect(rec.entries[2].dir).toBe('out'); // the second send was asked
    expect(rec.entries[3].hex).toBe(bytesToHex(READ_REPLY)); // and the reply was logged
  });

  it('formatLog() emits parseable JSON Lines of exactly the entries', async () => {
    const clock = { now: 0 };
    const rec = makeRecorder(clock, [
      { request: READ_REQ, replies: [READ_REPLY] },
    ]);
    clock.now = 42;
    rec.send(READ_REQ);
    clock.now = 120;
    await flush();
    expect(parseSessionLog(rec.formatLog())).toEqual(rec.entries);
  });
});
