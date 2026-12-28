import { describe, expect, it } from 'vitest';
import {
  buildRead,
  buildWrite,
  CHECKSUM_COVERED,
  CHECKSUM_OFFSET,
  computeNvrsumRange,
  encodeBulkDump,
  REGION_SIZE,
  REGION_START,
  V2X_SIZE,
} from '../src/sysex';
import {
  DEFAULT_READ_CHUNK_SIZE,
  DeviceSession,
  type DeviceSessionState,
  SyncChecksumError,
  SyncDisconnectError,
  SyncError,
  SyncTimeoutError,
  SyncV2xError,
  V2X_KMSI_OFFSET,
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

  it('exposes a decoded view without changing the raw snapshot', async () => {
    const image = new Uint8Array(REGION_SIZE);
    for (let index = 0; index < 99; index++)
      image[32 + index * 18 + 17] = 1;
    for (const offset of [2414, 5262]) {
      for (let index = 0; index < 89; index++)
        image[offset + index * 32 + 4] = 1;
    }
    image.set([0x4b, 0x4d, 0x53, 0x49], V3_KMSI_OFFSET);
    const checksum = computeNvrsumRange(image, 0, CHECKSUM_COVERED);
    image[CHECKSUM_OFFSET] = checksum & 0xff;
    image[CHECKSUM_OFFSET + 1] = checksum >> 8;
    const transport = new MockTransport(scriptRegionReads(image));
    const session = new DeviceSession(transport);

    expect(session.decoded).toBeNull();
    await session.connect();
    const before = new Uint8Array(session.raw!);

    expect(session.decoded?.setups).toHaveLength(99);
    expect(session.raw).toEqual(before);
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

  it('refreshRange() reads and merges one record while keeping the session ready', async () => {
    const initial = makeValidRegion(1);
    const updated = Uint8Array.from(initial);
    const address = REGION_START + 32 + 18;
    updated[50] ^= 0x01;
    const checksum = computeNvrsumRange(updated, 0, CHECKSUM_COVERED);
    updated[CHECKSUM_OFFSET] = checksum & 0xff;
    updated[CHECKSUM_OFFSET + 1] = checksum >> 8;
    const transport = new MockTransport([
      ...scriptRegionReads(initial),
      {
        request: buildRead(address, 18, 0x00),
        replies: [buildWrite(address, updated.subarray(50, 68), 0x00)],
      },
    ]);
    const session = new DeviceSession(transport);
    await session.connect();

    await expect(session.refreshRange(address, 18)).resolves.toEqual(updated);
    expect(transport.sent.at(-1)).toEqual(buildRead(address, 18, 0x00));
    expect(session.raw).toEqual(updated);
    expect(session.state).toBe('ready');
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

describe('DeviceSession errors', () => {
  it('rejects with SyncTimeoutError when a chunk reply times out', async () => {
    // Only script the first chunk; second chunk will time out.
    const region = makeValidRegion();
    const transport = new MockTransport(scriptRegionReads(region, 4096).slice(0, 1));
    const session = new DeviceSession(transport, {
      chunkSize: 4096,
      timeoutMs: 25,
    });

    const err = await session.connect().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncTimeoutError);
    expect((err as SyncTimeoutError).code).toBe('timeout');
    expect(session.state).toBe('error');
    expect(session.lastError).toBe(err);
    expect(session.raw).toBeNull();
  });

  it('rejects with SyncChecksumError when NVRCSUM does not match', async () => {
    const corrupted = makeValidRegion(3);
    corrupted[CHECKSUM_OFFSET] ^= 0xff; // corrupt stored checksum
    const transport = new MockTransport(scriptRegionReads(corrupted, 4096));
    const session = new DeviceSession(transport, { chunkSize: 4096 });

    const err = await session.connect().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncChecksumError);
    expect((err as SyncChecksumError).code).toBe('checksum');
    expect(session.state).toBe('error');
    expect(session.raw).toBeNull();
  });

  it('detects a v2.x memory image and rejects with a clear SyncV2xError', async () => {
    const v2Region = new Uint8Array(REGION_SIZE);
    // v2.x places "KMSI" at offset 3992 ($0F98) instead of 8110 ($1FAE)
    v2Region.set([0x4b, 0x4d, 0x53, 0x49], V2X_KMSI_OFFSET);
    const transport = new MockTransport(scriptRegionReads(v2Region, 4096));
    const session = new DeviceSession(transport, { chunkSize: 4096 });

    const err = await session.connect().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncV2xError);
    expect((err as SyncV2xError).code).toBe('v2x');
    expect((err as SyncV2xError).message).toContain('v2.x');
    expect(session.state).toBe('error');
  });

  it('detects a v2.x bulk dump message received during read', async () => {
    const v2Dump = encodeBulkDump(new Uint8Array(V2X_SIZE), 0x00);
    const transport = new MockTransport([
      {
        request: buildRead(REGION_START, 4096, 0x00),
        replies: [v2Dump],
      },
    ]);
    const session = new DeviceSession(transport, { chunkSize: 4096 });

    const err = await session.connect().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncV2xError);
    expect((err as SyncV2xError).code).toBe('v2x');
    expect(session.state).toBe('error');
  });

  it('rejects immediately with SyncDisconnectError on mid-read disconnect', async () => {
    const region = makeValidRegion();
    const firstChunk = scriptRegionReads(region, 4096)[0];
    const transport = new MockTransport([firstChunk]);
    const session = new DeviceSession(transport, {
      chunkSize: 4096,
      timeoutMs: 5000,
    });

    const connectPromise = session.connect();
    // Wait for first chunk to finish and second request to be sent, then close.
    await new Promise((r) => setTimeout(r, 10));
    transport.close();

    const err = await connectPromise.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncDisconnectError);
    expect((err as SyncDisconnectError).code).toBe('disconnected');
    expect(session.state).toBe('disconnected');
  });

  it('rejects refresh() when disconnected or already syncing', async () => {
    const region = makeValidRegion();
    const transport = new MockTransport(scriptRegionReads(region, 4096));
    const session = new DeviceSession(transport, { chunkSize: 4096 });

    transport.close();
    await expect(session.refresh()).rejects.toBeInstanceOf(SyncDisconnectError);

    const liveTransport = new MockTransport([
      ...scriptRegionReads(region, 4096),
      ...scriptRegionReads(region, 4096),
    ]);
    const liveSession = new DeviceSession(liveTransport, { chunkSize: 4096 });
    const p1 = liveSession.connect();
    await expect(liveSession.refresh()).rejects.toBeInstanceOf(SyncError);
    await p1;
  });
});
