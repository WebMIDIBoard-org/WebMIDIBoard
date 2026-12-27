// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { decodeDeviceMemory } from '../src/codec/memory';
import { updateInstrumentParameter } from '../src/ui/instrument-editor';
import { createEditControls } from '../src/ui/edit-controls';
import { CaptureController, MOCK_UNIT_ID, MockBoardTransport } from '../src/ui/diagnostics/capture';
import { WRITE_GATE_STORAGE_KEY } from '../src/sync/write-gate';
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

  it('stages edits, supports session undo/redo, and writes only on request', async () => {
    localStorage.removeItem(WRITE_GATE_STORAGE_KEY);
    const board = boardWithImage(true);
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();
    const initial = Uint8Array.from((board as unknown as { region: Uint8Array }).region);
    const original = decodeDeviceMemory(initial).instruments[0]!;
    const edited = updateInstrumentParameter(original, 'P2', original.params.P2 === 64 ? 63 : 64);
    const controls = createEditControls(controller);
    const toggle = controls.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const buttons = Array.from(controls.querySelectorAll<HTMLButtonElement>('button'));
    expect(toggle.checked).toBe(true);

    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    expect(controller.snapshot.writeImmediately).toBe(false);
    expect(await controller.saveInstrument(edited)).toBe(true);
    const staged = Uint8Array.from(controller.snapshot.raw!);
    expect(controller.snapshot.hasPendingChanges).toBe(true);
    expect(buttons[0]!.disabled).toBe(false);
    expect(buttons[2]!.disabled).toBe(false);
    expect((board as unknown as { region: Uint8Array }).region).toEqual(initial);

    expect(await controller.undo()).toBe(true);
    expect(controller.snapshot.raw).toEqual(initial);
    expect(controller.snapshot.hasPendingChanges).toBe(false);
    expect(buttons[0]!.disabled).toBe(true);
    expect(buttons[1]!.disabled).toBe(false);
    expect(buttons[2]!.disabled).toBe(true);
    expect(await controller.redo()).toBe(true);
    expect(controller.snapshot.raw).toEqual(staged);
    expect((board as unknown as { region: Uint8Array }).region).toEqual(initial);

    expect(await controller.writePendingChanges(), controller.snapshot.error ?? 'no error').toBe(true);
    expect(controller.snapshot.hasPendingChanges).toBe(false);
    expect((board as unknown as { region: Uint8Array }).region).toEqual(staged);

    controller.setWriteImmediately(true);
    expect(await controller.undo()).toBe(true);
    expect((board as unknown as { region: Uint8Array }).region).toEqual(initial);
    expect(await controller.redo()).toBe(true);
    expect((board as unknown as { region: Uint8Array }).region).toEqual(staged);
    controller.close();
    localStorage.removeItem(WRITE_GATE_STORAGE_KEY);
  });

  it('keeps staged edits when a refresh is requested and requires explicit discard', async () => {
    const board = boardWithImage(true);
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();
    controller.setWriteImmediately(false);
    const original = decodeDeviceMemory(controller.snapshot.raw!).instruments[0]!;
    const edited = updateInstrumentParameter(original, 'P2', original.params.P2 === 64 ? 63 : 64);
    expect(await controller.saveInstrument(edited)).toBe(true);
    const staged = Uint8Array.from(controller.snapshot.raw!);

    await controller.readAll();
    expect(controller.snapshot.error).toContain('staged changes');
    expect(controller.snapshot.raw).toEqual(staged);
    controller.discardPendingChanges();
    expect(controller.snapshot.hasPendingChanges).toBe(false);
    expect(controller.snapshot.raw).toEqual((board as unknown as { region: Uint8Array }).region);
    controller.close();
  });

  it('retains staged edits when their guarded device write fails', async () => {
    localStorage.removeItem(WRITE_GATE_STORAGE_KEY);
    const board = boardWithImage(false);
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();
    controller.setWriteImmediately(false);
    const original = decodeDeviceMemory(controller.snapshot.raw!).instruments[0]!;
    const edited = updateInstrumentParameter(original, 'P2', original.params.P2 === 64 ? 63 : 64);
    expect(await controller.saveInstrument(edited)).toBe(true);
    const staged = Uint8Array.from(controller.snapshot.raw!);

    expect(await controller.writePendingChanges()).toBe(false);
    expect(controller.snapshot.hasPendingChanges).toBe(true);
    expect(controller.snapshot.raw).toEqual(staged);
    expect(controller.snapshot.error).toBeTruthy();
    expect((board as unknown as { region: Uint8Array }).region).not.toEqual(staged);
    controller.close();
    localStorage.removeItem(WRITE_GATE_STORAGE_KEY);
  });
});
