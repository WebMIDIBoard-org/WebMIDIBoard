// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { CaptureController, MockBoardTransport } from '../src/ui/diagnostics/capture';
import { createImportExportPage } from '../src/ui/import-export';

describe('Import / export page', () => {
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
});
