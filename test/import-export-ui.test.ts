// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { decodeDeviceMemory } from '../src/codec/memory';
import { CaptureController, MOCK_UNIT_ID, MockBoardTransport } from '../src/ui/diagnostics/capture';
import { exportRecordSysex } from '../src/import-export';
import { createImportPanel } from '../src/ui/import-export';
import { createExportPanel } from '../src/ui/export-panel';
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

describe('Import / export page', () => {
  it('applies imported records to an offline image without connecting', async () => {
    const board = new MockBoardTransport();
    const controller = new CaptureController(board);
    expect(controller.createNewEditorImage()).toBe(true);
    const data = exportRecordSysex(validImage(), [
      { category: 'setup', number: 1 },
      { category: 'master', number: 1 },
    ], 'master-and-setup').data;
    const page = createImportPanel(controller);
    const input = page.querySelector<HTMLInputElement>('[aria-label="Import file"]')!;
    const prepare = Array.from(page.querySelectorAll('button'))
      .find(button => button.textContent === 'Apply import to offline image')!;
    expect(prepare).toBeDefined();
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [{ name: 'master.syx', arrayBuffer: async () => data }],
    });

    input.dispatchEvent(new Event('change'));
    await new Promise(resolve => setTimeout(resolve, 0));
    const destinationMode = page.querySelector<HTMLSelectElement>('[aria-label="Import destination mode"]')!;
    destinationMode.value = 'source';
    destinationMode.dispatchEvent(new Event('change'));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    prepare.click();

    expect(decodeDeviceMemory(controller.snapshot.raw!).master.params.MP2).toBe(MOCK_UNIT_ID);
    expect(controller.snapshot.undoHistory).toEqual([
      'Master Parameters | SysEx Unit ID; Setup | Setup 1 | Right split point, Note shift, Tempo source or rate, Shift limit',
    ]);
    expect(controller.snapshot.offlineChanged).toBe(true);
    expect(controller.snapshot.workspaceMode).toBe('offline');
    expect(board.sent).toEqual([]);
    expect(page.textContent).toContain('applied to the offline image');
    confirm.mockRestore();
    controller.close();
  });

  it('offers full backup formats and a mixed-record checklist', () => {
    const controller = new CaptureController(new MockBoardTransport());
    expect(controller.createNewEditorImage()).toBe(true);
    const page = createExportPanel(controller);
    document.body.append(page);
    const format = page.querySelector<HTMLSelectElement>('[aria-label="Export file format"]')!;
    const values = (): string[] => Array.from(format.options, option => option.value);
    const pick = (key: string): void => page.querySelector<HTMLInputElement>(`[data-key="${key}"]`)!.click();

    expect(values()).toEqual(['json', 'syx', 'bin']);
    page.querySelector<HTMLInputElement>('input[value="records"]')!.click();
    expect(values()).toEqual(['syx']);
    pick('setup::1');
    expect(page.textContent).toContain('1 selected');
    expect(page.querySelector<HTMLElement>('#export-setup-instruments')!.parentElement!.hidden).toBe(false);
    pick('instrument:main:1');
    expect(page.textContent).toContain('Export 2 records');
    expect(page.querySelector<HTMLInputElement>('[aria-label="Export filename"]')!.value).toBe('midiboard-records');
    controller.close();
  });

  it('detects a full device image and offers a write destination', async () => {
    const board = new MockBoardTransport();
    const controller = new CaptureController(board);
    const page = createImportPanel(controller);
    const input = page.querySelector<HTMLInputElement>('[aria-label="Import file"]')!;
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [{ name: 'full.bin', arrayBuffer: async () => validImage().buffer }],
    });
    input.dispatchEvent(new Event('change'));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(page.textContent).toContain('Full device image detected');
    expect(controller.snapshot.restoreTargetName).toBe('full.bin');
    expect(page.querySelector<HTMLInputElement>('input[value="offline"]')!.checked).toBe(true);
    expect(board.sent).toEqual([]);
    controller.close();
  });

  it('keeps destination mapping available for mixed Master and Setup imports', async () => {
    const board = new MockBoardTransport();
    (board as unknown as { region: Uint8Array }).region = validImage();
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();
    const data = exportRecordSysex(controller.snapshot.raw!, [
      { category: 'master', number: 1 },
      { category: 'setup', number: 1 },
    ], 'master-and-setup').data;
    const page = createImportPanel(controller);
    const input = page.querySelector<HTMLInputElement>('[aria-label="Import file"]')!;
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [{ name: 'records.syx', arrayBuffer: async () => data }],
    });

    input.dispatchEvent(new Event('change'));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(
      page.querySelector<HTMLSelectElement>('[aria-label="Import destination mode"]'),
      page.querySelector('[role="status"]')?.textContent,
    ).not.toBeNull();
    expect(page.querySelector<HTMLSelectElement>('[aria-label="Import destination mode"]')?.hidden).toBe(false);
    expect(page.querySelector('[aria-label^="Destination number for Master"]')).toBeNull();
    expect(page.querySelector('[aria-label="Destination number for Setup 1"]')).not.toBeNull();
  });
});
