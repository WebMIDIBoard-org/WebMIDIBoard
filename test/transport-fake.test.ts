import { describe, expect, it } from 'vitest';
import {
  CHECKSUM_COVERED,
  CHECKSUM_OFFSET,
  computeNvrsumRange,
  MSG_READ,
  nvrsumMatches,
  REGION_SIZE,
  REGION_START,
} from '../src/sysex';
import { SyncChecksumError, SyncDisconnectError, readAll } from '../src/sync';
import { FakeTransport } from '../src/transport';

function makeValidRegion(seed = 0): Uint8Array {
  const region = new Uint8Array(REGION_SIZE);
  for (let i = 0; i < CHECKSUM_COVERED; i++) {
    region[i] = (i + seed) & 0xff;
  }
  region[0x1f] = 0x32;
  region.set([0x4b, 0x4d, 0x53, 0x49], 8110);
  const checksum = computeNvrsumRange(region, 0, CHECKSUM_COVERED);
  region[CHECKSUM_OFFSET] = checksum & 0xff;
  region[CHECKSUM_OFFSET + 1] = checksum >> 8;
  return region;
}

const tick = (): Promise<void> => Promise.resolve();

describe('FakeTransport wire behavior', () => {
  it('answers the documented Read frame with a Write-framed response', async () => {
    const memory = makeValidRegion();
    const fake = new FakeTransport({ memory });
    const replies: Uint8Array[] = [];
    fake.onMessage((message) => replies.push(message));

    fake.send([
      0xf0, 0x07, 0x00, 0x4d, 0x06, 0x02, 0x00, 0x01, 0x0f, 0x00, 0x00, 0x00, 0x01, 0xf7,
    ]);
    await tick();

    expect(replies).toEqual([
      new Uint8Array([
        0xf0, 0x07, 0x32, 0x4d, 0x05, 0x02, 0x00, 0x01, 0x0f, 0x00, 0x00, 0x00, 0x01,
        0x03, 0x02, 0xf7,
      ]),
    ]);
  });

  it('stores a valid Write and replies with the six-byte Ack', async () => {
    const fake = new FakeTransport({ memory: makeValidRegion() });
    const replies: Uint8Array[] = [];
    fake.onMessage((message) => replies.push(message));

    fake.send([
      0xf0, 0x07, 0x32, 0x4d, 0x05, 0x02, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00, 0x03,
      0x08, 0x01, 0x00, 0x01, 0x00, 0x02, 0xf7,
    ]);
    await tick();

    expect(replies).toEqual([new Uint8Array([0xf0, 0x07, 0x32, 0x4d, 0x7f, 0xf7])]);
    expect(fake.memory.subarray(0x20, 0x23)).toEqual(new Uint8Array([0x81, 0x01, 0x02]));
    expect(nvrsumMatches(fake.memory)).toBe(true);
  });
});

describe('FakeTransport read contracts and faults', () => {
  it('runs readAll read-only and returns the original device image', async () => {
    const image = makeValidRegion(7);
    const fake = new FakeTransport({ memory: image });
    const before = fake.memory;

    const result = await readAll(fake);

    expect(result).toEqual(image);
    expect(fake.sent).toHaveLength(16);
    expect(fake.sent.every((message) => message[4] === MSG_READ)).toBe(true);
    expect(fake.memory).toEqual(before);
    expect(fake.unmatched).toHaveLength(0);
  });

  it('reassembles fragmented Read replies before delivering them', async () => {
    const image = makeValidRegion(42);
    const fake = new FakeTransport({ memory: image, fragmentSize: 13 });

    await expect(readAll(fake, { chunkSize: 2048 })).resolves.toEqual(image);
    expect(fake.sent).toHaveLength(4);
  });

  it('silences a configured number of write acknowledgments', async () => {
    const fake = new FakeTransport({
      memory: makeValidRegion(),
      dropAcknowledgments: 1,
    });
    const replies: Uint8Array[] = [];
    fake.onMessage((message) => replies.push(message));
    const write = [
      0xf0, 0x07, 0x32, 0x4d, 0x05, 0x02, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00, 0x03,
      0x08, 0x01, 0x00, 0x01, 0x00, 0x02, 0xf7,
    ];

    fake.send(write);
    await tick();
    expect(replies).toHaveLength(0);
    expect(fake.memory[0x20]).toBe(0x81);

    fake.send(write);
    await tick();
    expect(replies).toEqual([new Uint8Array([0xf0, 0x07, 0x32, 0x4d, 0x7f, 0xf7])]);
  });

  it('reports a disconnect between read chunks', async () => {
    const fake = new FakeTransport({
      memory: makeValidRegion(),
      disconnectAfterReplies: 1,
    });

    await expect(readAll(fake, { chunkSize: 4096 })).rejects.toBeInstanceOf(
      SyncDisconnectError,
    );
    expect(fake.state).toBe('device-lost');
    expect(fake.sent).toHaveLength(1);
  });

  it('rejects a corrupted stored checksum without mutating fake memory', async () => {
    const image = makeValidRegion(3);
    const fake = new FakeTransport({ memory: image, corruptReadChecksum: true });

    await expect(readAll(fake, { chunkSize: 4096 })).rejects.toBeInstanceOf(
      SyncChecksumError,
    );
    expect(fake.memory).toEqual(image);
  });
});
