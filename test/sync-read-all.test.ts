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
  readAll,
  readRange,
  V3_KMSI_OFFSET,
} from '../src/sync';
import { MockTransport, type MockExchange } from '../src/transport';

function makeValidRegion(seed = 0): Uint8Array {
  const region = new Uint8Array(REGION_SIZE);
  for (let i = 0; i < CHECKSUM_COVERED; i++) {
    region[i] = (i + seed) & 0xff;
  }
  // v3 "KMSI" marker at offset 8110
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

describe('readAll', () => {
  it('reads all 8192 bytes in default 512-byte chunks (16 requests)', async () => {
    const expected = makeValidRegion(7);
    const transport = new MockTransport(scriptRegionReads(expected));

    const actual = await readAll(transport);

    expect(DEFAULT_READ_CHUNK_SIZE).toBe(512);
    expect(transport.sent).toHaveLength(16);
    expect(transport.unmatched).toHaveLength(0);
    expect(actual).toEqual(expected);
  });

  describe('readRange', () => {
    it('reads only the requested range and returns it without a full-image read', async () => {
      const region = makeValidRegion(12);
      const address = REGION_START + 0x20;
      const count = 18;
      const transport = new MockTransport([{
        request: buildRead(address, count, 0x03),
        replies: [buildWrite(address, region.subarray(0x20, 0x20 + count), 0x03)],
      }]);

      await expect(readRange(transport, address, count, { mp2: 0x03 })).resolves.toEqual(
        region.subarray(0x20, 0x20 + count),
      );
      expect(transport.sent).toEqual([buildRead(address, count, 0x03)]);
      expect(transport.unmatched).toHaveLength(0);
    });

    it('rejects invalid timeouts and unit IDs', async () => {
      const transport = new MockTransport();
      await expect(readRange(transport, REGION_START, 1, { timeoutMs: 0 })).rejects.toThrow(RangeError);
      await expect(readRange(transport, REGION_START, 1, { mp2: 0x80 })).rejects.toThrow(RangeError);
    });
  });

  it('supports custom chunk sizes including non-divisors of 8192 and reports progress', async () => {
    const expected = makeValidRegion(42);
    const transport = new MockTransport(scriptRegionReads(expected, 1000, 0x03));
    const progress: Array<[number, number]> = [];

    const actual = await readAll(transport, {
      chunkSize: 1000,
      mp2: 0x03,
      onProgress: (done, total) => progress.push([done, total]),
    });

    expect(transport.sent).toHaveLength(9); // 8 * 1000 + 192
    expect(actual).toEqual(expected);
    expect(progress.at(-1)).toEqual([REGION_SIZE, REGION_SIZE]);
    expect(progress).toHaveLength(9);
  });

  it('rejects invalid chunkSize or timeoutMs', async () => {
    const transport = new MockTransport();
    await expect(readAll(transport, { chunkSize: 0 })).rejects.toThrow(RangeError);
    await expect(readAll(transport, { chunkSize: 65536 })).rejects.toThrow(RangeError);
    await expect(readAll(transport, { timeoutMs: 0 })).rejects.toThrow(RangeError);
  });
});
