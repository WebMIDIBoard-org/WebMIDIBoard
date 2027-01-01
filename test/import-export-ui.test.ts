// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { decodeDeviceMemory } from '../src/codec/memory';
import { CaptureController, MOCK_UNIT_ID, MockBoardTransport } from '../src/ui/diagnostics/capture';
import { exportRecordSysex } from '../src/import-export';
import { createImportExportPage } from '../src/ui/import-export';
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
    const page = createImportExportPage(controller, () => undefined);
    const input = page.querySelector<HTMLInputElement>('[aria-label="Import SysEx or MIDI file"]')!;
    const prepare = Array.from(page.querySelectorAll('button'))
      .find(button => button.textContent === 'Apply import to offline image')!;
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
    expect(page.querySelectorAll('[role="status"]')[1]?.textContent)
      .toContain('applied to the offline image');
    confirm.mockRestore();
    controller.close();
  });

  it('offers full backup formats and multi-record Setup export controls', () => {
    const controller = new CaptureController(new MockBoardTransport());
    const page = createImportExportPage(controller, () => undefined);
    const exportType = page.querySelector<HTMLSelectElement>('[aria-label="Export type"]')!;
    const recordNumber = page.querySelector<HTMLSelectElement>('[aria-label="Record number"]')!;
    const bank = page.querySelector<HTMLSelectElement>('[aria-label="Record bank"]')!;
    const format = page.querySelector<HTMLSelectElement>('[aria-label="Export file format"]')!;

    expect(Array.from(format.options, option => option.value)).toEqual(['syx', 'bin', 'json']);
    expect(page.querySelector<HTMLButtonElement>('button')?.disabled).toBe(true);

    exportType.value = 'setup';
    exportType.dispatchEvent(new Event('change'));
    expect(recordNumber.multiple).toBe(true);
    expect(recordNumber.options).toHaveLength(99);
    expect(bank.hidden).toBe(true);
    expect(page.querySelector<HTMLInputElement>('#export-setup-instruments')?.hidden).toBe(false);

    exportType.value = 'arp-list';
    exportType.dispatchEvent(new Event('change'));
    expect(Array.from(format.options, option => option.value)).toEqual(['mid', 'syx']);
    expect(bank.hidden).toBe(false);
    expect(recordNumber.multiple).toBe(true);
    expect(page.querySelector<HTMLInputElement>('[aria-label="Import SysEx or MIDI file"]')?.accept)
      .toBe('.syx,.mid');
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
    const page = createImportExportPage(controller, () => undefined);
    const input = page.querySelector<HTMLInputElement>('[aria-label="Import SysEx or MIDI file"]')!;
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
