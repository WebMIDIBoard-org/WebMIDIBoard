// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createNewDeviceMemoryImage } from '../src/codec/memory';
import { createSetupEditorPage } from '../src/ui/setup-editor';
import { CaptureController, MockBoardTransport } from '../src/ui/diagnostics/capture';

describe('Setup editor workspace changes', () => {
  it('discards drafts in both directions even when device and offline images match', async () => {
    const image = createNewDeviceMemoryImage();
    const board = new MockBoardTransport({ allowWrites: true });
    (board as unknown as { region: Uint8Array }).region = Uint8Array.from(image);
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();
    expect(controller.snapshot.raw).toEqual(image);

    const page = createSetupEditorPage(controller);
    const tempoInput = (): HTMLInputElement => {
      const input = page.querySelector<HTMLInputElement>('input[type="number"][min="1"][max="999"]');
      if (!input) throw new Error('Expected the Setup tempo input');
      return input;
    };
    const saveButton = (): HTMLButtonElement => {
      const button = Array.from(page.querySelectorAll('button'))
        .find(candidate => candidate.textContent === 'Save parameters');
      if (!button) throw new Error('Expected the Setup save button');
      return button;
    };
    const editTempo = (value: number): void => {
      const input = tempoInput();
      input.value = String(value);
      input.dispatchEvent(new Event('change'));
    };

    editTempo(48);
    expect(saveButton().disabled).toBe(false);
    const deviceWorkspaceId = controller.snapshot.workspaceId;

    expect(controller.openEditorImage(image, 'identical-copy.bin')).toBe(true);
    expect(controller.snapshot.raw).toEqual(image);
    expect(controller.snapshot.workspaceId).toBe(deviceWorkspaceId + 1);
    expect(tempoInput().value).toBe('40');
    expect(saveButton().disabled).toBe(true);

    editTempo(60);
    expect(saveButton().disabled).toBe(false);
    expect(controller.closeEditorImage(true)).toBe(true);
    expect(controller.snapshot.workspaceId).toBe(deviceWorkspaceId + 2);
    expect(controller.snapshot.raw).toEqual(image);
    expect(tempoInput().value).toBe('40');
    expect(saveButton().disabled).toBe(true);
    controller.close();
  });
});
