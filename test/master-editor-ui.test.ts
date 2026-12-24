// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { CaptureController, MOCK_UNIT_ID, MockBoardTransport } from '../src/ui/diagnostics/capture';
import { createMasterEditorPage } from '../src/ui/master-editor';
import { CHECKSUM_COVERED, CHECKSUM_OFFSET, computeNvrsumRange, NVRAM_SIZE } from '../src/sysex';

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

describe('Master editor UI', () => {
  it('reloads MP1 after Refresh when device memory changes and discards unsaved edits', async () => {
    const board = new MockBoardTransport({ allowWrites: true, masterIdBehavior: 'immediate' });
    (board as unknown as { region: Uint8Array }).region = validImage();
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();

    const page = createMasterEditorPage(controller);
    const mapping = page.querySelector('select[aria-label="Receive Program Change channel"]') as HTMLSelectElement;
    const id = page.querySelector('input[aria-label="SysEx unit ID"]') as HTMLInputElement;
    const refresh = Array.from(page.querySelectorAll('button')).find((b) => b.textContent === 'Refresh')!;
    expect(mapping.value).toBe('99');

    // Mutate mock's MP1 and fix checksum (simulating front-panel edit on the unit).
    const region = (board as unknown as { region: Uint8Array }).region;
    region[30] = 5;
    const checksum = computeNvrsumRange(region, 0, CHECKSUM_COVERED);
    region[CHECKSUM_OFFSET] = checksum & 0xff;
    region[CHECKSUM_OFFSET + 1] = checksum >> 8;

    // Make an unsaved edit locally, then press Refresh.
    id.value = '42';
    id.dispatchEvent(new Event('input'));
    refresh.click();
    await vi.waitFor(() => {
      expect(mapping.value).toBe('5');
      expect(id.value).toBe(String(MOCK_UNIT_ID));
    });
    controller.close();
  });

  it('disables Save when the unit ID field is empty', async () => {
    const board = new MockBoardTransport({ allowWrites: true });
    (board as unknown as { region: Uint8Array }).region = validImage();
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();

    const page = createMasterEditorPage(controller);
    const id = page.querySelector('input[aria-label="SysEx unit ID"]') as HTMLInputElement;
    const save = Array.from(page.querySelectorAll('button')).find((b) => b.textContent === 'Save Master settings')!;
    expect(save.disabled).toBe(false);

    id.value = '';
    id.dispatchEvent(new Event('input'));
    expect(save.disabled).toBe(true);
    controller.close();
  });

  it('keeps the recovery download link across controller.refresh()', async () => {
    class FailOnWriteBoard extends MockBoardTransport {
      override send(bytes: ArrayLike<number>): void {
        if (bytes[4] === 0x05) throw new Error('simulated write disconnect');
        super.send(bytes);
      }
    }
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:recovery-1');
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);

    const board = new FailOnWriteBoard({ allowWrites: true });
    (board as unknown as { region: Uint8Array }).region = validImage();
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();

    const page = createMasterEditorPage(controller);
    const id = page.querySelector('input[aria-label="SysEx unit ID"]') as HTMLInputElement;
    const save = Array.from(page.querySelectorAll('button')).find((b) => b.textContent === 'Save Master settings')!;
    id.value = '65';
    id.dispatchEvent(new Event('input'));
    save.click();

    await vi.waitFor(() => {
      const link = page.querySelector('a');
      expect(link?.getAttribute('href')).toBe('blob:recovery-1');
    });

    controller.refresh();
    const linkAfterRefresh = page.querySelector('a');
    expect(linkAfterRefresh?.getAttribute('href')).toBe('blob:recovery-1');
    expect(createObjectURL).toHaveBeenCalledTimes(1);

    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
    confirmSpy.mockRestore();
    controller.close();
  });

  it('previews Setup selection from the Program Change input for channels 0, 1-16, and 99', async () => {
    const board = new MockBoardTransport({ allowWrites: true });
    (board as unknown as { region: Uint8Array }).region = validImage();
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();

    const page = createMasterEditorPage(controller);
    const mapping = page.querySelector('select[aria-label="Receive Program Change channel"]') as HTMLSelectElement;
    const programInput = page.querySelector('input[aria-label="Preview Program Change"]') as HTMLInputElement;
    expect(page.textContent).not.toContain('assigned bin contents');
    expect(page.textContent).toContain('Program Change 0 on any channel selects Setup 1.');

    programInput.value = '12';
    programInput.dispatchEvent(new Event('input'));
    expect(page.textContent).toContain('Program Change 12 on any channel selects Setup 13.');

    mapping.value = '0';
    mapping.dispatchEvent(new Event('change'));
    expect(page.textContent).toContain('Program Change 12 is ignored for Setup selection.');

    mapping.value = '3';
    mapping.dispatchEvent(new Event('change'));
    expect(page.textContent).toContain('Program Change 12 on channel 3 selects Setup 13.');
    controller.close();
  });
});
