import { describe, expect, it } from 'vitest';
import { decodeDeviceMemory } from '../src/codec/memory';
import { CaptureController, MOCK_UNIT_ID, MockBoardTransport } from '../src/ui/diagnostics/capture';
import { receiveProgramChangePreview } from '../src/ui/master-editor';
import {
  buildRead,
  CHECKSUM_COVERED,
  CHECKSUM_OFFSET,
  computeNvrsumRange,
  MSG_READ,
  MSG_WRITE,
  NVRAM_SIZE,
  REGION_START,
} from '../src/sysex';

function validImage(): Uint8Array {
  const image = new Uint8Array(NVRAM_SIZE);
  image.set(Array.from({ length: 30 }, (_, index) => index), 0);
  image.set([99, MOCK_UNIT_ID], 30);
  for (let index = 0; index < 99; index++) image[32 + index * 18 + 17] = 1;
  image[32] = 1; image[44] = 0x80;
  for (const offset of [2414, 5262]) for (let index = 0; index < 89; index++) image[offset + index * 32 + 4] = 1;
  image.set([0x4b, 0x4d, 0x53, 0x49], 8110);
  image[8116] = 0xa5;
  const checksum = computeNvrsumRange(image, 0, CHECKSUM_COVERED);
  image[CHECKSUM_OFFSET] = checksum & 0xff; image[CHECKSUM_OFFSET + 1] = checksum >> 8;
  return image;
}

describe('Master editor', () => {
  it('previews the Setup selected by a received Program Change', () => {
    expect(receiveProgramChangePreview(3, 0)).toBe('Program Change 0 on channel 3 selects Setup 1.');
    expect(receiveProgramChangePreview(3, 98)).toBe('Program Change 98 on channel 3 selects Setup 99.');
    expect(receiveProgramChangePreview(0, 5)).toContain('ignored');
    expect(receiveProgramChangePreview(99, 5)).toContain('any channel');
    expect(() => receiveProgramChangePreview(17, 0)).toThrow();
    expect(() => receiveProgramChangePreview(3, 99)).toThrow();
    expect(() => receiveProgramChangePreview(3, -1)).toThrow();
  });

  it('blocks invalid values and unconfirmed ID changes, then re-probes a confirmed ID change', async () => {
    const board = new MockBoardTransport({ allowWrites: true, masterIdBehavior: 'immediate' });
    (board as unknown as { region: Uint8Array }).region = validImage();
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect(); await controller.readAll();
    const original = decodeDeviceMemory(controller.snapshot.raw!).master;
    expect(await controller.saveMaster({ params: { MP1: 2, MP2: 65 } })).toBe(false);
    expect(controller.snapshot.error).toMatch(/Confirm/);
    expect(await controller.saveMaster({ params: { MP1: 17, MP2: MOCK_UNIT_ID } }, true)).toBe(false);
    expect(controller.snapshot.error).toBeTruthy();
    const saved = await controller.saveMaster({ params: { MP1: 99, MP2: MOCK_UNIT_ID } });
    expect(saved, controller.snapshot.error ?? 'no controller error').toBe(true);
    expect(decodeDeviceMemory(controller.snapshot.raw!).master.params.MP1).toBe(99);
    expect(original.params.MP2).toBe(MOCK_UNIT_ID);
    const changed = await controller.saveMaster({ params: { MP1: 99, MP2: 65 } }, true);
    expect(changed, controller.snapshot.error ?? 'no controller error').toBe(true);
    expect(controller.snapshot.unitId).toBe(65);
    expect(controller.snapshot.error).toBeNull();
    expect(controller.masterIdPending()).toBe(false);
    expect(controller.masterRecoveryImage()).toBeNull();
    controller.close();
  });

  it('uses only Master reads when saving without changing the unit ID', async () => {
    const board = new MockBoardTransport({ allowWrites: true });
    (board as unknown as { region: Uint8Array }).region = validImage();
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();
    board.sent.splice(0);

    expect(await controller.saveMaster({ params: { MP1: 1, MP2: MOCK_UNIT_ID } })).toBe(true);

    const reads = board.sent.filter(message => message[4] === MSG_READ);
    expect(reads).toEqual([
      buildRead(REGION_START + 30, 2, MOCK_UNIT_ID),
      buildRead(REGION_START + 30, 1, MOCK_UNIT_ID),
    ]);
    controller.close();
  });

  it('accepts a deferred ID change on stored-only boards as pending power-cycle', async () => {
    const board = new MockBoardTransport({ allowWrites: true, masterIdBehavior: 'stored-only' });
    (board as unknown as { region: Uint8Array }).region = validImage();
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect(); await controller.readAll();
    expect(await controller.saveMaster({ params: { MP1: 0, MP2: 65 } }, true)).toBe(true);
    expect(decodeDeviceMemory(controller.snapshot.raw!).master.params.MP2).toBe(65);
    expect(controller.snapshot.unitId).toBe(MOCK_UNIT_ID);
    expect(controller.masterIdPending()).toBe(true);
    expect(controller.snapshot.error).toBeNull();
    expect(controller.masterRecoveryImage()).toBeNull();
    controller.close();
  });

  it('stages a confirmed unit ID change until the user writes staged edits', async () => {
    const board = new MockBoardTransport({ allowWrites: true, masterIdBehavior: 'immediate' });
    (board as unknown as { region: Uint8Array }).region = validImage();
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();
    controller.setWriteImmediately(false);

    expect(await controller.saveMaster({ params: { MP1: 0, MP2: 65 } }, true)).toBe(true);
    expect(controller.snapshot.hasPendingChanges).toBe(true);
    expect(controller.snapshot.unitId).toBe(MOCK_UNIT_ID);
    expect((board as unknown as { activeUnitId: number }).activeUnitId).toBe(MOCK_UNIT_ID);

    expect(await controller.writePendingChanges()).toBe(true);
    expect(controller.snapshot.hasPendingChanges).toBe(false);
    expect(controller.snapshot.unitId).toBe(65);
    expect(controller.masterIdPending()).toBe(false);
    controller.close();
  });

  it('waits for a delayed probe reply after an immediate ID change', async () => {
    class DelayedProbeBoard extends MockBoardTransport {
      override send(bytes: ArrayLike<number>): void {
        if (this.state === 'probing') {
          setTimeout(() => super.send(bytes), 20);
          return;
        }
        super.send(bytes);
      }
    }
    const board = new DelayedProbeBoard({ allowWrites: true, masterIdBehavior: 'immediate' });
    (board as unknown as { region: Uint8Array }).region = validImage();
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect(); await controller.readAll();
    expect(await controller.saveMaster({ params: { MP1: 99, MP2: 65 } }, true)).toBe(true);
    expect(controller.snapshot.unitId).toBe(65);
    expect(controller.snapshot.error).toBeNull();
    expect(controller.masterIdPending()).toBe(false);
    controller.close();
  });

  it.each(['immediate', 'stored-only'] as const)(
    'changes from ID 0 to 65 and from 16 to 0 in %s mode',
    async (masterIdBehavior) => {
      const zeroImage = validImage();
      zeroImage[31] = 0;
      const zeroChecksum = computeNvrsumRange(zeroImage, 0, CHECKSUM_COVERED);
      zeroImage[CHECKSUM_OFFSET] = zeroChecksum & 0xff;
      zeroImage[CHECKSUM_OFFSET + 1] = zeroChecksum >> 8;

      const boardFromZero = new MockBoardTransport({ allowWrites: true, masterIdBehavior });
      (boardFromZero as unknown as { region: Uint8Array }).region = zeroImage;
      (boardFromZero as unknown as { activeUnitId: number }).activeUnitId = 0;
      const ctrlFromZero = new CaptureController(boardFromZero, { isMock: true });
      await ctrlFromZero.connect(); await ctrlFromZero.readAll();
      expect(await ctrlFromZero.saveMaster({ params: { MP1: 99, MP2: 65 } }, true)).toBe(true);
      expect(decodeDeviceMemory(ctrlFromZero.snapshot.raw!).master.params.MP2).toBe(65);
      expect(ctrlFromZero.snapshot.error).toBeNull();
      expect(ctrlFromZero.snapshot.unitId).toBe(masterIdBehavior === 'immediate' ? 65 : 0);
      expect(ctrlFromZero.masterIdPending()).toBe(masterIdBehavior === 'stored-only');
      ctrlFromZero.close();

      const boardToZero = new MockBoardTransport({ allowWrites: true, masterIdBehavior });
      (boardToZero as unknown as { region: Uint8Array }).region = validImage();
      const ctrlToZero = new CaptureController(boardToZero, { isMock: true });
      await ctrlToZero.connect(); await ctrlToZero.readAll();
      expect(await ctrlToZero.saveMaster({ params: { MP1: 99, MP2: 0 } }, true)).toBe(true);
      expect(decodeDeviceMemory(ctrlToZero.snapshot.raw!).master.params.MP2).toBe(0);
      expect(ctrlToZero.snapshot.error).toBeNull();
      expect(ctrlToZero.snapshot.unitId).toBe(masterIdBehavior === 'immediate' ? 0 : MOCK_UNIT_ID);
      expect(ctrlToZero.masterIdPending()).toBe(masterIdBehavior === 'stored-only');
      ctrlToZero.close();
    },
  );

  it('gives no recovery image on preflight mismatch', async () => {
    const board = new MockBoardTransport({ allowWrites: true, masterIdBehavior: 'immediate' });
    (board as unknown as { region: Uint8Array }).region = validImage();
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect(); await controller.readAll();
    const region = (board as unknown as { region: Uint8Array }).region;
    region[0] ^= 1;
    const checksum = computeNvrsumRange(region, 0, CHECKSUM_COVERED);
    region[CHECKSUM_OFFSET] = checksum & 0xff;
    region[CHECKSUM_OFFSET + 1] = checksum >> 8;
    board.sent.splice(0);
    expect(await controller.saveMaster({ params: { MP1: 0, MP2: 65 } }, true)).toBe(false);
    expect(controller.snapshot.error).toMatch(/differs|mismatch/i);
    expect(controller.snapshot.error).toContain('Refresh from device');
    expect(controller.snapshot.error).toContain('Full device backup and restore');
    expect(controller.snapshot.error).toContain('Master page');
    expect(board.sent.filter(message => message[4] === MSG_WRITE)).toHaveLength(0);
    expect(controller.masterRecoveryImage()).toBeNull();
    controller.close();
  });

  it('retains a recovery image and blocks saves under both keys after a write failure', async () => {
    class FailOnWriteBoard extends MockBoardTransport {
      override send(bytes: ArrayLike<number>): void {
        if (bytes[4] === 0x05) {
          throw new Error('simulated write disconnect');
        }
        super.send(bytes);
      }
    }
    const board = new FailOnWriteBoard({ allowWrites: true, masterIdBehavior: 'immediate' });
    (board as unknown as { region: Uint8Array }).region = validImage();
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect(); await controller.readAll();
    expect(await controller.saveMaster({ params: { MP1: 0, MP2: 65 } }, true)).toBe(false);
    expect(controller.masterRecoveryImage()).toEqual(validImage());
    // Both old key ($10) and new key ($41) are blocked from ordinary saves.
    expect(await controller.saveMaster({ params: { MP1: 1, MP2: MOCK_UNIT_ID } })).toBe(false);
    expect(controller.snapshot.error).toMatch(/recovery/i);
    (board as unknown as { activeUnitId: number }).activeUnitId = 65;
    await controller.refreshMaster();
    expect(controller.snapshot.unitId).toBe(65);
    expect(await controller.saveMaster({ params: { MP1: 1, MP2: 65 } }, true)).toBe(false);
    expect(controller.snapshot.error).toMatch(/recovery/i);
    // Recovery image is preserved across subsequent failed attempts.
    expect(controller.masterRecoveryImage()).toEqual(validImage());
    controller.close();
  });
});
