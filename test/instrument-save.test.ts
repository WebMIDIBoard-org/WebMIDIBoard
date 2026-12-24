import { describe, expect, it } from 'vitest';
import { decodeDeviceMemory } from '../src/codec/memory';
import { updateInstrumentParameter } from '../src/ui/instrument-editor';
import { CaptureController, MOCK_UNIT_ID, MockBoardTransport } from '../src/ui/diagnostics/capture';
import { CHECKSUM_COVERED, CHECKSUM_OFFSET, computeNvrsumRange, NVRAM_SIZE } from '../src/sysex';

function validImage(): Uint8Array {
  const image = new Uint8Array(NVRAM_SIZE);
  image.set(Array.from({ length: 30 }, (_, index) => index), 0);
  image.set([99, MOCK_UNIT_ID], 30);
  for (let index = 0; index < 99; index++) image[32 + index * 18 + 17] = 1;
  image[32] = 1;
  image[44] = 0x80;
  for (const offset of [2414, 5262]) {
    for (let index = 0; index < 89; index++) image[offset + index * 32 + 4] = 1;
  }
  image.set([0x4b, 0x4d, 0x53, 0x49], 8110);
  image[8116] = 0xa5;
  const checksum = computeNvrsumRange(image, 0, CHECKSUM_COVERED);
  image[CHECKSUM_OFFSET] = checksum & 0xff;
  image[CHECKSUM_OFFSET + 1] = checksum >> 8;
  return image;
}

function boardWithImage(allowWrites: boolean): MockBoardTransport {
  const board = new MockBoardTransport({ allowWrites });
  (board as unknown as { region: Uint8Array }).region = validImage();
  return board;
}

describe('Instrument save flow', () => {
  it('verifies successful saves and leaves the local snapshot unchanged after a failed write', async () => {
    const board = boardWithImage(true);
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();
    const original = decodeDeviceMemory(controller.snapshot.raw!).instruments[0]!;
    const edited = updateInstrumentParameter(original, 'P2', original.params.P2 === 64 ? 63 : 64);
    expect(await controller.saveInstrument(edited)).toBe(true);
    expect(decodeDeviceMemory(controller.snapshot.raw!).instruments[0]?.params.P2).toBe(edited.params.P2);
    controller.close();

    const failingController = new CaptureController(boardWithImage(false), { isMock: true });
    await failingController.connect();
    await failingController.readAll();
    const failedBaseline = failingController.snapshot.raw!;
    expect(await failingController.saveInstrument(edited)).toBe(false);
    expect(failingController.snapshot.raw).toEqual(failedBaseline);
    expect(failingController.snapshot.error).toBeTruthy();
    failingController.close();
  });
});
