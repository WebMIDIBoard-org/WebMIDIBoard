import { describe, expect, it } from 'vitest';
import { MockTransport } from '../src/transport/mock';
import { TransportStateError } from '../src/transport/interface';
import { buildRead, buildWrite } from '../src/sysex/index';
import { MOCK_UNIT_ID, MockBoardTransport } from '../src/ui/diagnostics/capture/mock-board';

// MockTransport (plan step 26): the scripted request→reply test double.
//
// Vectors come from the real wire format: a 14-byte Read request and a
// 6-byte Ack (the MIDIBoard's two smallest messages, docs/memory-layout.md
// §4.1.2/§4.1.3). The Ack bytes are the §4.1.3 shape: F0 07 <MP2> 4D 7F F7.
const read14 = buildRead(0x201f, 1, 0x00);
const write30 = buildWrite(0x201e, new Uint8Array([9, 0x4d, 0, 0, 0, 0, 0, 0]), 0x32);
const ack = new Uint8Array([0xf0, 0x07, 0x32, 0x4d, 0x7f, 0xf7]);

/** Let the microtask queue drain (replies are delivered on a microtask). */
const tick = (): Promise<void> => Promise.resolve();

describe('state', () => {
  it('starts ready and closes to the terminal closed state', () => {
    const t = new MockTransport();
    expect(t.state).toBe('ready');
    const seen: string[] = [];
    t.onState((s) => seen.push(s));
    t.close();
    expect(t.state).toBe('closed');
    expect(seen).toEqual(['closed']);
    t.close(); // idempotent
    expect(seen).toEqual(['closed']);
  });
});

describe('send — scripted exchange', () => {
  it('delivers the scripted reply as a complete message on a microtask', async () => {
    const t = new MockTransport([{ request: read14, replies: [ack] }]);
    const received: Uint8Array[] = [];
    t.onMessage((m) => received.push(m));
    t.send(read14);
    expect(received).toHaveLength(0); // never synchronously
    await tick();
    expect(received).toHaveLength(1);
    expect(received[0]).toEqual(ack);
  });

  it('delivers several replies in order', async () => {
    const t = new MockTransport([{ request: write30, replies: [ack, ack] }]);
    const received: Uint8Array[] = [];
    t.onMessage((m) => received.push(m));
    t.send(write30);
    await tick();
    await tick();
    expect(received.map((m) => [...m])).toEqual([
      [...ack],
      [...ack],
    ]);
  });

  it('consumes the exchange once: a repeat send is unmatched', async () => {
    const t = new MockTransport([{ request: read14, replies: [ack] }]);
    const received: Uint8Array[] = [];
    t.onMessage((m) => received.push(m));
    t.send(read14);
    await tick();
    t.send(read14);
    await tick();
    expect(received).toHaveLength(1);
    expect(t.unmatched).toHaveLength(1);
    expect(t.unmatched[0]).toEqual(read14);
  });

  it('consumes matching exchanges in scripted order', async () => {
    const ackA = new Uint8Array([0xf0, 0x07, 0x10, 0x4d, 0x7f, 0xf7]);
    const ackB = new Uint8Array([0xf0, 0x07, 0x20, 0x4d, 0x7f, 0xf7]);
    const t = new MockTransport([
      { request: read14, replies: [ackA] },
      { request: read14, replies: [ackB] },
    ]);
    const ids: number[] = [];
    t.onMessage((m) => ids.push(m[2]));
    t.send(read14);
    await tick();
    t.send(read14);
    await tick();
    expect(ids).toEqual([0x10, 0x20]);
  });

  it('records an unmatched send without replying', async () => {
    const t = new MockTransport();
    const received: Uint8Array[] = [];
    t.onMessage((m) => received.push(m));
    t.send(write30);
    await tick();
    expect(received).toHaveLength(0);
    expect(t.sent).toHaveLength(1);
    expect(t.unmatched).toHaveLength(1);
  });
});

describe('send — byte handling', () => {
  it('copies the send: mutating the record does not affect later matching', async () => {
    const t = new MockTransport([{ request: read14, replies: [ack] }]);
    t.send(read14);
    t.sent[0][0] = 0x00; // corrupt the recorded copy
    const received: Uint8Array[] = [];
    t.onMessage((m) => received.push(m));
    t.send(read14);
    await tick();
    expect(received).toHaveLength(1); // the fresh copy still matched
  });

  it('delivers a fresh copy per delivery the caller may mutate', async () => {
    const t = new MockTransport([
      { request: read14, replies: [read14] },
      { request: read14, replies: [read14] },
    ]);
    const received: Uint8Array[] = [];
    t.onMessage((m) => received.push(m));
    t.send(read14);
    await tick();
    received[0][0] = 0x00; // corrupt the delivered copy
    t.send(read14);
    await tick();
    expect(received[1]).toEqual(read14); // the script is untouched
  });

  it('accepts plain arrays as well as typed arrays', async () => {
    const t = new MockTransport([{ request: [0xf0, 0x01], replies: [] }]);
    t.send([0xf0, 0x01]);
    await tick();
    expect(t.unmatched).toHaveLength(0);
  });
});

describe('script()', () => {
  it('adds exchanges observed at runtime', async () => {
    const t = new MockTransport();
    const received: Uint8Array[] = [];
    t.onMessage((m) => received.push(m));
    t.send(read14); // unmatched for now
    await tick();
    t.script({ request: read14, replies: [ack] });
    t.send(read14);
    await tick();
    expect(received).toHaveLength(1);
    expect(received[0]).toEqual(ack);
  });
});

describe('subscribers', () => {
  it('onMessage unsubscribes', async () => {
    const t = new MockTransport([{ request: read14, replies: [ack] }]);
    const received: Uint8Array[] = [];
    const off = t.onMessage((m) => received.push(m));
    off();
    t.send(read14);
    await tick();
    expect(received).toHaveLength(0);
    expect(t.sent).toHaveLength(1); // still a real send…
    expect(t.unmatched).toHaveLength(0); // …that consumed the exchange
  });

  it('onState unsubscribes', () => {
    const t = new MockTransport();
    const seen: string[] = [];
    const off = t.onState((s) => seen.push(s));
    off();
    t.close();
    expect(seen).toHaveLength(0);
  });
});

describe('closed', () => {
  it('refuses sends after close', () => {
    const t = new MockTransport();
    t.close();
    expect(() => t.send(read14)).toThrow(TransportStateError);
    expect(() => t.send(read14)).toThrow('cannot send while "closed"');
  });
});

describe('MockBoardTransport', () => {
  it('clears unitId and mp2 on disconnect and re-confirms on reconnect', async () => {
    const board = new MockBoardTransport();
    await board.connect();
    expect(board.state).toBe('ready');
    expect(board.unitId).toBe(MOCK_UNIT_ID);
    expect(board.mp2).toBe(MOCK_UNIT_ID);

    board.disconnect();
    expect(board.state).toBe('idle');
    expect(board.unitId).toBeNull();
    expect(board.mp2).toBeNull();

    await board.connect();
    expect(board.state).toBe('ready');
    expect(board.unitId).toBe(MOCK_UNIT_ID);
    expect(board.mp2).toBe(MOCK_UNIT_ID);
    board.close();
  });
});
