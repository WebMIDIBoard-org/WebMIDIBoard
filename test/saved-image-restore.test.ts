import { describe, expect, it, vi } from 'vitest';
import {
  CHECKSUM_COVERED,
  CHECKSUM_OFFSET,
  computeNvrsumRange,
  REGION_SIZE,
} from '../src/sysex';
import {
  restoreSavedImage,
  SavedImageRestoreError,
  WriteGate,
} from '../src/sync';
import { FakeTransport } from '../src/transport';
import { SyncTimeoutError } from '../src/sync';

const deviceKey = 'saved-image-restore-test-device';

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

function openRestoreGate(original: Uint8Array): WriteGate {
  const gate = new WriteGate(null);
  gate.reviewBackup(deviceKey, 'saved-image-restore', original, true);
  return gate;
}

describe('saved-image restore', () => {
  it('refuses unconfirmed and invalid saved images without writes', async () => {
    const original = makeValidRegion();
    const fake = new FakeTransport({ memory: original });
    const gate = openRestoreGate(original);

    await expect(restoreSavedImage(fake, makeValidRegion(1), 0x32, {
      confirmed: false,
      gate,
      deviceKey,
    })).rejects.toBeInstanceOf(SavedImageRestoreError);

    const invalid = Uint8Array.from(makeValidRegion(1));
    invalid[0] ^= 1;
    await expect(restoreSavedImage(fake, invalid, 0x32, {
      confirmed: true,
      gate,
      deviceKey,
    })).rejects.toMatchObject({ code: 'invalid-image' });
    expect(fake.sent.filter(message => message[4] === 0x05)).toHaveLength(0);
  });

  it('restores and verifies the full image on the fake', async () => {
    const original = makeValidRegion();
    const saved = makeValidRegion(91);
    const fake = new FakeTransport({ memory: original });

    const result = await restoreSavedImage(fake, saved, 0x32, {
      confirmed: true,
      gate: openRestoreGate(original),
      deviceKey,
      chunkSize: 512,
    });

    expect(fake.memory).toEqual(saved);
    expect(result.bytesWritten).toBeGreaterThan(0);
  });

  it('marks recovery required and does not retry after an interrupted restore', async () => {
    const original = makeValidRegion();
    const saved = makeValidRegion(23);
    const fake = new FakeTransport({
      memory: original,
      dropAcknowledgments: 1,
    });
    const gate = openRestoreGate(original);

    vi.useFakeTimers();
    try {
      const restore = restoreSavedImage(fake, saved, 0x32, {
        confirmed: true,
        gate,
        deviceKey,
        ackTimeoutMs: 4000,
        chunkSize: 512,
      });
      const assertion = expect(restore).rejects.toBeInstanceOf(SyncTimeoutError);
      await vi.runAllTimersAsync();
      await assertion;
    } finally {
      vi.useRealTimers();
    }

    expect(gate.state.devices[deviceKey]?.recoveryRequired).toBe(true);
  });
});
