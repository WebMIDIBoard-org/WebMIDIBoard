import { describe, expect, it } from 'vitest';
import {
  buildRead,
  buildWrite,
  CHECKSUM_COVERED,
  CHECKSUM_OFFSET,
  computeNvrsumRange,
  REGION_SIZE,
  REGION_START,
} from '../src/sysex';
import {
  DEFAULT_READ_CHUNK_SIZE,
  DeviceSession,
  type DeviceSessionState,
  V3_KMSI_OFFSET,
} from '../src/sync';
import {
  type MidiTransport,
  type MidiTransportState,
  MockTransport,
  type MockExchange,
} from '../src/transport';

function makeValidRegion(seed = 0): Uint8Array {
  const region = new Uint8Array(REGION_SIZE);
  for (let i = 0; i < CHECKSUM_COVERED; i++) {
    region[i] = (i + seed) & 0xff;
  }
  region.set([0x4b, 0x4d, 0x53, 0x49], V3_KMSI_OFFSET);
  const cs = computeNvrsumRange(region, 0, CHECKSUM_COVERED);
  region[CHECKSUM_OFFSET] = cs & 0xff;
  region[CHECKSUM_OFFSET + 1] = cs >> 8;
  return region;
}

function scriptRegionReads(
  region: Uint8Array,
  chunkSize: number = DEFAULT_READ_CHUNK_SIZE,
  mp2 = 0x00,
): MockExchange[] {
  const exchanges: MockExchange[] = [];
  for (let offset = 0; offset < REGION_SIZE; offset += chunkSize) {
    const count = Math.min(chunkSize, REGION_SIZE - offset);
    const addr = REGION_START + offset;
    exchanges.push({
      request: buildRead(addr, count, mp2),
      replies: [buildWrite(addr, region.subarray(offset, offset + count), mp2)],
    });
  }
  return exchanges;
}

describe('DeviceSession', () => {
  it('connects, reads all 8192 raw bytes, and tracks state transitions', async () => {
    const expected = makeValidRegion(1);
    const transport = new MockTransport(scriptRegionReads(expected));
    const session = new DeviceSession(transport);
    const states: DeviceSessionState[] = [];
    session.onState((s) => states.push(s));

    expect(session.state).toBe('disconnected');
    expect(session.raw).toBeNull();

    const raw = await session.connect();

    expect(raw).toEqual(expected);
    expect(session.raw).toEqual(expected);
    expect(session.state).toBe('ready');
    expect(session.lastError).toBeNull();
    expect(states).toEqual(['connecting', 'syncing', 'ready']);
  });

  it('refresh() re-reads device memory to pick up front-panel edits', async () => {
    const initial = makeValidRegion(1);
    const updated = makeValidRegion(99);
    const transport = new MockTransport([
      ...scriptRegionReads(initial),
      ...scriptRegionReads(updated),
    ]);
    const session = new DeviceSession(transport);

    await session.connect();
    expect(session.raw).toEqual(initial);

    const states: DeviceSessionState[] = [];
    session.onState((s) => states.push(s));

    const refreshed = await session.refresh();
    expect(refreshed).toEqual(updated);
    expect(session.raw).toEqual(updated);
    expect(session.state).toBe('ready');
    expect(states).toEqual(['syncing', 'ready']);
  });

  it('opens a connectable transport and uses its probed mp2', async () => {
    const expected = makeValidRegion(5);
    const inner = new MockTransport(scriptRegionReads(expected, 2048, 0x04));
    let currentState: MidiTransportState = 'idle';
    const stateListeners = new Set<(s: MidiTransportState) => void>();

    const connectable: MidiTransport & {
      connect: () => Promise<void>;
      mp2: number | null;
    } = {
      get state() {
        return currentState;
      },
      mp2: null,
      async connect() {
        currentState = 'probing';
        for (const cb of stateListeners) cb('probing');
        this.mp2 = 0x04;
        currentState = 'ready';
        for (const cb of stateListeners) cb('ready');
      },
      send: (bytes) => inner.send(bytes),
      onMessage: (cb) => inner.onMessage(cb),
      onState: (cb) => {
        stateListeners.add(cb);
        return () => stateListeners.delete(cb);
      },
      close: () => {
        currentState = 'closed';
        inner.close();
      },
    };

    const session = new DeviceSession(connectable, { chunkSize: 2048 });
    const raw = await session.connect();

    expect(raw).toEqual(expected);
    expect(session.state).toBe('ready');
    expect(inner.sent).toHaveLength(4);
    expect(inner.sent[0][2]).toBe(0x04);
  });

  it('close() tears down the transport and resets state to disconnected', async () => {
    const transport = new MockTransport(scriptRegionReads(makeValidRegion()));
    const session = new DeviceSession(transport);
    await session.connect();

    session.close();

    expect(session.state).toBe('disconnected');
    expect(transport.state).toBe('closed');
  });
});
