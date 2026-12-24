import { describe, expect, it, vi } from 'vitest';
import {
  CHECKSUM_COVERED,
  CHECKSUM_OFFSET,
  computeNvrsumRange,
  REGION_SIZE,
} from '../src/sysex';
import {
  recoverSavedImage,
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

function seal(region: Uint8Array): Uint8Array {
  const checksum = computeNvrsumRange(region, 0, CHECKSUM_COVERED);
  region[CHECKSUM_OFFSET] = checksum & 0xff;
  region[CHECKSUM_OFFSET + 1] = checksum >> 8;
  return region;
}
const writes = (fake: FakeTransport) => fake.sent.filter(message => message[4] === 0x05).length;
const flagged = (gate: WriteGate) => gate.state.devices[deviceKey]?.recoveryRequired;

describe('saved-image restore failure handling', () => {
  it('rejects a missing marker or changed unit ID without writes', async () => {
    const original = makeValidRegion();
    const noMarker = makeValidRegion(1);
    noMarker[8110] = 0;
    const otherId = makeValidRegion(1);
    otherId[0x1f] = 0x33;
    for (const [image, code] of [[seal(noMarker), 'invalid-image'], [seal(otherId), 'unit-id-change']] as const) {
      const fake = new FakeTransport({ memory: original });
      const gate = openRestoreGate(original);
      await expect(restoreSavedImage(fake, image, 0x32, { confirmed: true, gate, deviceKey }))
        .rejects.toMatchObject({ code });
      expect(writes(fake)).toBe(0);
      expect(flagged(gate)).toBe(false);
    }
  });

  it('does not require recovery when preflight fails', async () => {
    const original = makeValidRegion();
    const changed = Uint8Array.from(original);
    changed[100] ^= 1;
    seal(changed);
    const fake = new FakeTransport({ memory: original });
    const gate = openRestoreGate(original);
    const send = fake.send.bind(fake);
    let reads = 0;
    fake.send = bytes => {
      // Read 33 is the first read of the writer's preflight.
      if (bytes[4] === 0x06 && ++reads === 33) {
        (fake as unknown as { memoryBytes: Uint8Array }).memoryBytes.set(changed);
      }
      send(bytes);
    };
    await expect(restoreSavedImage(fake, makeValidRegion(5), 0x32, { confirmed: true, gate, deviceKey }))
      .rejects.toMatchObject({ code: 'mismatch' });
    expect(writes(fake)).toBe(0);
    expect(flagged(gate)).toBe(false);
  });

  it('a concurrent call does not poison the first', async () => {
    const original = makeValidRegion();
    const fake = new FakeTransport({ memory: original });
    const gate = openRestoreGate(original);
    const options = { confirmed: true, gate, deviceKey };
    const results = await Promise.allSettled([
      restoreSavedImage(fake, makeValidRegion(5), 0x32, options),
      restoreSavedImage(fake, makeValidRegion(5), 0x32, options),
    ]);
    expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected']);
    expect(flagged(gate)).toBe(false);
  });

  it('holds the gate through final verification and flags a mismatch', async () => {
    const original = makeValidRegion();
    const fake = new FakeTransport({ memory: original });
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    };
    const gate = new WriteGate(storage);
    gate.reviewBackup(deviceKey, 'saved-image-restore', original, true);
    let reloadFlag: boolean | undefined;
    await expect(restoreSavedImage(fake, makeValidRegion(5), 0x32, {
      confirmed: true,
      gate,
      deviceKey,
      onProgress: (done, total) => {
        if (done !== total) return;
        reloadFlag = flagged(new WriteGate(storage));
        // A byte outside checksum coverage, changed after its chunk was verified.
        (fake as unknown as { memoryBytes: Uint8Array }).memoryBytes[8150] ^= 1;
      },
    })).rejects.toMatchObject({ code: 'mismatch' });
    expect(reloadFlag).toBe(true);
    expect(flagged(gate)).toBe(true);
  });
});

describe('saved-image recovery', () => {
  function interrupted(saved: Uint8Array, original: Uint8Array) {
    const partial = Uint8Array.from(original);
    partial.set(saved.subarray(0, 512));
    const gate = openRestoreGate(original);
    gate.markUncertain(deviceKey, 'saved-image-restore');
    return { partial, gate };
  }

  it.each(['rollback', 'retry'] as const)('recovers from a bad checksum by %s', async direction => {
    const original = makeValidRegion();
    const saved = makeValidRegion(23);
    const { partial, gate } = interrupted(saved, original);
    const fake = new FakeTransport({ memory: partial });
    await recoverSavedImage(fake, original, saved, 0x32, { confirmed: true, gate, deviceKey, direction });
    expect(fake.memory).toEqual(direction === 'rollback' ? original : saved);
    expect(flagged(gate)).toBe(false);
  });

  it('writes nothing when memory matches neither image', async () => {
    const original = makeValidRegion();
    const saved = makeValidRegion(23);
    const { partial, gate } = interrupted(saved, original);
    partial[600] = 0xee;
    const fake = new FakeTransport({ memory: partial });
    await expect(recoverSavedImage(fake, original, saved, 0x32, {
      confirmed: true, gate, deviceKey, direction: 'rollback',
    })).rejects.toThrow('neither image');
    expect(writes(fake)).toBe(0);
    expect(flagged(gate)).toBe(true);
  });

  it('refuses when no interrupted restore is recorded', async () => {
    const original = makeValidRegion();
    const fake = new FakeTransport({ memory: original });
    await expect(recoverSavedImage(fake, original, makeValidRegion(23), 0x32, {
      confirmed: true, gate: openRestoreGate(original), deviceKey, direction: 'rollback',
    })).rejects.toMatchObject({ code: 'recovery-not-in-progress' });
    expect(fake.sent).toHaveLength(0);
  });
});
