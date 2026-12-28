import { describe, expect, it, vi } from 'vitest';
import {
  buildRead,
  buildWrite,
  CHECKSUM_COVERED,
  CHECKSUM_OFFSET,
  computeNvrsumRange,
  HEADER_SIZE,
  MSG_READ,
  MSG_WRITE,
  REGION_SIZE,
  REGION_START,
  unpackNibbles,
} from '../src/sysex';
import {
  RegionWriteError,
  WriteGate,
  writeRegion,
  writeRegionImage,
} from '../src/sync';
import { FakeTransport } from '../src/transport';
import { VERIFICATION_READ_CHUNK_SIZE } from '../src/sync/read-all';
import { SyncDisconnectError, SyncError, SyncTimeoutError } from '../src/sync';

const deviceKey = 'write-region-test-device';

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

function openGate(backup: Uint8Array): WriteGate {
  const gate = new WriteGate(null);
  gate.reviewBackup(deviceKey, 'ordinary-save', backup, true);
  return gate;
}

describe('production region writes', () => {
  it('uses shorter preflight reads when long replies are truncated', async () => {
    const original = makeValidRegion();
    class ShortReplyTransport extends FakeTransport {
      onMessage(callback: (message: Uint8Array) => void): () => void {
        return super.onMessage(message => {
          if (message[4] === MSG_WRITE && message.length === 1038) {
            const truncated = new Uint8Array(910);
            truncated.set(message.subarray(0, 909));
            truncated[909] = 0xf7;
            callback(truncated);
          } else {
            callback(message);
          }
        });
      }
    }
    const fake = new ShortReplyTransport({ memory: original });
    await expect(writeRegion(fake, 0x2020, [0x81], 0x32, {
      gate: openGate(original), backup: original, deviceKey,
    })).resolves.toEqual({ bytesWritten: 1, chunks: 1 });
  });

  it('uses the mp2 options override for writes and read-back', async () => {
    const original = makeValidRegion();
    const fake = new FakeTransport({ memory: original, mp2: 0x40 });

    await expect(
      writeRegion(fake, 0x2020, [0x81], 0x32, {
        mp2: 0x40, gate: openGate(original), backup: original, deviceKey,
      }),
    ).resolves.toEqual({ bytesWritten: 1, chunks: 1 });

    const write = fake.sent.find(message => message[4] === MSG_WRITE);
    expect(write?.[2]).toBe(0x40);
  });

  it('uses the reviewed backup for the gate and the evolving image for subsequent writes', async () => {
    const backup = makeValidRegion();
    const fake = new FakeTransport({ memory: backup });
    const gate = openGate(backup);
    const first = Uint8Array.from(backup);
    first[0x20] = 0x81;
    let checksum = computeNvrsumRange(first, 0, CHECKSUM_COVERED);
    first[CHECKSUM_OFFSET] = checksum & 0xff;
    first[CHECKSUM_OFFSET + 1] = checksum >> 8;
    const second = Uint8Array.from(first);
    second[0x21] = 0x42;
    checksum = computeNvrsumRange(second, 0, CHECKSUM_COVERED);
    second[CHECKSUM_OFFSET] = checksum & 0xff;
    second[CHECKSUM_OFFSET + 1] = checksum >> 8;

    await writeRegion(fake, 0x2020, [0x81], 0x32, {
      gate, backup, deviceKey, scope: 'ordinary-save',
    });
    await writeRegion(fake, 0x2021, [0x42], 0x32, {
      gate, backup, expectedImage: first, deviceKey, scope: 'ordinary-save',
    });

    expect(fake.memory).toEqual(second);
  });

  it('applies allowedReplyIds to the full-image baseline read', async () => {
    const original = makeValidRegion();
    const pending = Uint8Array.from(original);
    pending[0x20] = 0x81;
    const checksum = computeNvrsumRange(pending, 0, CHECKSUM_COVERED);
    pending[CHECKSUM_OFFSET] = checksum & 0xff;
    pending[CHECKSUM_OFFSET + 1] = checksum >> 8;
    const fake = new FakeTransport({ memory: original });

    await expect(
      writeRegionImage(fake, original, pending, 0x32, {
        gate: openGate(original),
        deviceKey,
        allowedReplyIds: [0x33],
      }),
    ).rejects.toBeInstanceOf(SyncError);
    expect(fake.sent.filter(message => message[4] === MSG_WRITE)).toHaveLength(0);
  });

  it('writes changed bytes, acknowledges chunks, and verifies read-back', async () => {
    const original = makeValidRegion();
    const pending = Uint8Array.from(original);
    pending[0x20] = 0x81;
    pending[0x21] = 0x01;
    const checksum = computeNvrsumRange(pending, 0, CHECKSUM_COVERED);
    pending[CHECKSUM_OFFSET] = checksum & 0xff;
    pending[CHECKSUM_OFFSET + 1] = checksum >> 8;
    const fake = new FakeTransport({ memory: original });
    const progress: number[] = [];

    const result = await writeRegionImage(fake, original, pending, 0x32, {
      gate: openGate(original),
      deviceKey,
      chunkSize: 512,
      onProgress: (done) => progress.push(done),
    });

    expect(result).toEqual({ bytesWritten: 4, chunks: 2 });
    expect(fake.memory).toEqual(pending);
    expect(fake.sent.filter(m => m[4] === MSG_WRITE)).toHaveLength(2);
    expect(progress).toEqual([2, 4]);
  });

  it('preflights and verifies one record while preserving unrelated live changes', async () => {
    const original = makeValidRegion();
    const live = Uint8Array.from(original);
    live[0x180] ^= 0x01;
    const liveChecksum = computeNvrsumRange(live, 0, CHECKSUM_COVERED);
    live[CHECKSUM_OFFSET] = liveChecksum & 0xff;
    live[CHECKSUM_OFFSET + 1] = liveChecksum >> 8;
    const pending = Uint8Array.from(original);
    pending[0x20] = 0x81;
    const checksum = computeNvrsumRange(pending, 0, CHECKSUM_COVERED);
    pending[CHECKSUM_OFFSET] = checksum & 0xff;
    pending[CHECKSUM_OFFSET + 1] = checksum >> 8;
    const fake = new FakeTransport({ memory: live });
    const targetRange = { address: REGION_START + 0x20, length: 18 };

    await expect(writeRegionImage(fake, original, pending, 0x32, {
      gate: openGate(original),
      deviceKey,
      targetRange,
    })).resolves.toEqual({ bytesWritten: 1, chunks: 1 });

    expect(fake.sent.filter(message => message[4] === MSG_READ)).toEqual([
      buildRead(targetRange.address, targetRange.length, 0x32),
      buildRead(targetRange.address, 1, 0x32),
    ]);
    expect(fake.sent.filter(message => message[4] === MSG_WRITE)).toEqual([
      buildWrite(REGION_START + 0x20, [0x81], 0x32),
    ]);
    expect(fake.memory[0x180]).toBe(live[0x180]);
    expect(fake.memory[0x20]).toBe(0x81);
    const storedChecksum = fake.memory[CHECKSUM_OFFSET] | (fake.memory[CHECKSUM_OFFSET + 1] << 8);
    expect(storedChecksum).toBe(computeNvrsumRange(fake.memory, 0, CHECKSUM_COVERED));
  });

  it('refuses a targeted write when its live record no longer matches the baseline', async () => {
    const original = makeValidRegion();
    const live = Uint8Array.from(original);
    live[0x20] ^= 0x01;
    const liveChecksum = computeNvrsumRange(live, 0, CHECKSUM_COVERED);
    live[CHECKSUM_OFFSET] = liveChecksum & 0xff;
    live[CHECKSUM_OFFSET + 1] = liveChecksum >> 8;
    const pending = Uint8Array.from(original);
    pending[0x21] = 0x42;
    const checksum = computeNvrsumRange(pending, 0, CHECKSUM_COVERED);
    pending[CHECKSUM_OFFSET] = checksum & 0xff;
    pending[CHECKSUM_OFFSET + 1] = checksum >> 8;
    const fake = new FakeTransport({ memory: live });

    await expect(writeRegionImage(fake, original, pending, 0x32, {
      gate: openGate(original),
      deviceKey,
      targetRange: { address: REGION_START + 0x20, length: 18 },
    })).rejects.toMatchObject({ code: 'mismatch' });
    expect(fake.sent.filter(message => message[4] === MSG_WRITE)).toHaveLength(0);
  });

  it('refuses invalid pending or stale images before any send', async () => {
    const original = makeValidRegion();
    const pending = Uint8Array.from(original);
    pending[0x20] = 0x81;
    const fake = new FakeTransport({ memory: original });

    await expect(
      writeRegionImage(fake, original, pending, 0x32, { gate: openGate(original), deviceKey }),
    ).rejects.toMatchObject({ code: 'validation' });
    expect(fake.sent).toHaveLength(0);

    const stale = Uint8Array.from(original);
    stale[0x20] ^= 1;
    await expect(
      writeRegionImage(fake, stale, Uint8Array.from(stale), 0x32, { gate: openGate(original), deviceKey }),
    ).rejects.toMatchObject({ code: 'validation' });
    expect(fake.sent).toHaveLength(0);
  });

  it('does not retry or send later chunks after a missing acknowledgement', async () => {
    const fake = new FakeTransport({
      memory: makeValidRegion(),
      dropAcknowledgments: 1,
    });

    vi.useFakeTimers();
    try {
      const backup = fake.memory;
      const gate = openGate(backup);
      const write = writeRegion(fake, 0x2020, [0x81], 0x32, { ackTimeoutMs: 4000, gate, backup, deviceKey });
      const assertion = expect(write).rejects.toBeInstanceOf(SyncTimeoutError);
      await vi.runAllTimersAsync();
      await assertion;
      expect(fake.sent.filter(m => m[4] === MSG_WRITE)).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retains the pending edit and reports read-back mismatch', async () => {
    class MismatchTransport extends FakeTransport {
      override send(bytes: ArrayLike<number>): void {
        const message = Uint8Array.from(bytes);
        if (message[4] === MSG_WRITE) {
          const fields = unpackNibbles(message.subarray(HEADER_SIZE, HEADER_SIZE + 8));
          const count = (fields[2] << 8) | fields[3];
          if (count > 0) {
            message[HEADER_SIZE + 9] ^= 1;
          }
        }
        super.send(message);
      }
    }
    const fake = new MismatchTransport({ memory: makeValidRegion() });

    await expect(
      writeRegion(fake, 0x2020, [0x81], 0x32, {
        gate: openGate(fake.memory), backup: fake.memory, deviceKey,
      }),
    ).rejects.toMatchObject({
      code: 'mismatch',
      message: expect.stringContaining('Memory Protect'),
    });
    expect(fake.sent.filter(m => m[4] === MSG_WRITE)).toHaveLength(1);
  });

  it('stops on disconnect at the Ack/read boundary', async () => {
    const fake = new FakeTransport({
      memory: makeValidRegion(),
      disconnectAfterReplies: REGION_SIZE / VERIFICATION_READ_CHUNK_SIZE + 1,
    });

    await expect(
      writeRegion(fake, 0x2020, [0x81], 0x32, {
        gate: openGate(fake.memory), backup: fake.memory, deviceKey,
      }),
    ).rejects.toBeInstanceOf(SyncDisconnectError);
    expect(fake.sent.filter(m => m[4] === MSG_WRITE)).toHaveLength(1);
  });

  it('refuses stale live state before a full-image write', async () => {
    const original = makeValidRegion();
    const pending = Uint8Array.from(original);
    pending[0x20] = 0x81;
    const checksum = computeNvrsumRange(pending, 0, CHECKSUM_COVERED);
    pending[CHECKSUM_OFFSET] = checksum & 0xff;
    pending[CHECKSUM_OFFSET + 1] = checksum >> 8;
    const live = makeValidRegion(1);
    const fake = new FakeTransport({ memory: live });

    await expect(
      writeRegionImage(fake, original, pending, 0x32, { gate: openGate(original), deviceKey }),
    ).rejects.toMatchObject({
      code: 'mismatch',
      message: expect.stringContaining('No writes'),
    });
    expect(fake.sent.filter(m => m[4] === MSG_WRITE)).toHaveLength(0);
  });

  it('refuses direct region writes without the reviewed live baseline', async () => {
    const backup = makeValidRegion();
    const changed = makeValidRegion(1);
    const fake = new FakeTransport({ memory: changed });
    const gate = openGate(backup);

    await expect(writeRegion(fake, 0x2020, [0x81], 0x32, { gate, backup, deviceKey }))
      .rejects.toMatchObject({ code: 'mismatch', message: expect.stringContaining('No writes') });
    expect(fake.sent.filter(m => m[4] === MSG_WRITE)).toHaveLength(0);
    expect(gate.state.devices[deviceKey]?.scopes['ordinary-save']?.inProgress).toBe(false);
  });

  it('refuses direct region writes without the reviewed backup', async () => {
    const fake = new FakeTransport({ memory: makeValidRegion() });
    const gate = openGate(fake.memory);

    await expect(Reflect.apply(writeRegion, undefined, [fake, 0x2020, [0x81], 0x32, { gate }]))
      .rejects.toMatchObject({ code: 'backup-missing' });
    expect(fake.sent).toHaveLength(0);
  });

  it('releases the gate after preflight refusal and empty writes', async () => {
    const original = makeValidRegion();
    const stale = makeValidRegion(1);
    const staleFake = new FakeTransport({ memory: stale });
    const staleGate = openGate(original);
    await expect(writeRegionImage(staleFake, original, original, 0x32, { gate: staleGate, deviceKey }))
      .rejects.toMatchObject({ code: 'mismatch' });
    expect(staleGate.state.devices[deviceKey]?.scopes['ordinary-save']?.inProgress).toBe(false);

    const fake = new FakeTransport({ memory: original });
    const gate = openGate(original);
    await expect(writeRegion(fake, 0x2020, [], 0x32, { gate, backup: original, deviceKey }))
      .resolves.toEqual({ bytesWritten: 0, chunks: 0 });
    expect(gate.state.devices[deviceKey]?.scopes['ordinary-save']?.inProgress).toBe(false);
  });

  it('validates address and rejects invalid write data', async () => {
    const fake = new FakeTransport({ memory: makeValidRegion() });
    const gate = openGate(fake.memory);
    await expect(writeRegion(fake, 0x4000, [1], 0x32, { gate, backup: fake.memory, deviceKey })).rejects.toBeInstanceOf(RegionWriteError);
    await expect(writeRegion(fake, 0x2020, [0x100], 0x32, { gate, backup: fake.memory, deviceKey })).rejects.toBeInstanceOf(RangeError);
    await expect(writeRegion(fake, 0x2020, [1], 0x32, { gate, backup: fake.memory, deviceKey, chunkSize: 0 })).rejects.toBeInstanceOf(RangeError);
    await expect(writeRegion(fake, 0x2020, [1], 0x32, { gate, backup: fake.memory, deviceKey, mp2: 0x80 })).rejects.toBeInstanceOf(RegionWriteError);
    expect(fake.sent).toHaveLength(0);
  });
});
