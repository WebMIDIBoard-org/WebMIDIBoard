// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeDeviceMemory } from '../src/codec/memory';
import { createDemoImage } from '../src/ui/demo-memory';
import { CaptureController, MockBoardTransport } from '../src/ui/diagnostics/capture';
import { createArpListsPage } from '../src/ui/pages/arp-lists';
import type { Page, PageContext } from '../src/ui/pages/context';
import { createInstrumentsPage } from '../src/ui/pages/instruments';
import { createMasterPage } from '../src/ui/pages/master';
import { createMidiListsPage } from '../src/ui/pages/midi-lists';
import { moveSetupItem } from '../src/ui/pages/setup-order';
import { createSetupsPage } from '../src/ui/pages/setups';

async function open(create: (ctx: PageContext) => Page, confirm = true) {
  const controller = new CaptureController(
    new MockBoardTransport({ allowWrites: true, region: createDemoImage() }), { isMock: true });
  await controller.connect();
  await controller.readAll();
  const page = create({ controller, confirm: async () => confirm, dirtyChanged: () => {} });
  return { controller, page, root: page.element };
}

const byLabel = <T extends Element>(root: Element, label: string): T => root.querySelector<T>(`[aria-label="${label}"]`)!;
const byText = (root: Element, text: string): HTMLButtonElement =>
  [...root.querySelectorAll('button')].find(b => b.textContent === text)!;
const change = (node: HTMLInputElement | HTMLSelectElement, value: string): void => {
  node.value = value;
  node.dispatchEvent(new Event('change'));
};
const status = (root: Element): string => root.querySelector('[role="status"]')!.textContent ?? '';

describe('editor pages', () => {
  beforeEach(() => localStorage.clear());

  it('saves a bin assignment', async () => {
    const { controller, root } = await open(createMasterPage);
    change(byLabel<HTMLSelectElement>(root, 'Bank 2, bin 3'), '44');
    byText(root, 'Save bin banks').click();
    await vi.waitFor(() => expect(status(root)).toBe('Bin banks saved and verified.'));
    expect(decodeDeviceMemory(controller.snapshot.raw!).binBanks[1].setups[2]).toBe(44);
    controller.close();
  }, 20000);

  it('does not change the unit ID without confirmation', async () => {
    const { controller, root } = await open(createMasterPage, false);
    change(root.querySelector<HTMLInputElement>('#master-MP2')!, '33');
    byText(root, 'Save Master settings').click();
    await Promise.resolve();
    expect(decodeDeviceMemory(controller.snapshot.raw!).master.params.MP2).toBe(16);
    expect(root.textContent).toContain('Program Change 0 on any channel selects Setup 1.');
    controller.close();
  }, 20000);

  it('keeps unsaved Setup parameters when an item is added', async () => {
    const { controller, root } = await open(createSetupsPage);
    change(root.querySelector<HTMLInputElement>('#setup-P25')!, '-5');
    change(byLabel<HTMLSelectElement>(root, 'Item number'), '3');
    byText(root, 'Add item').click();
    await vi.waitFor(() => expect(status(root)).toBe('Item added.'));
    const setup = decodeDeviceMemory(controller.snapshot.raw!).setups[0];
    expect(setup.items[3]).toMatchObject({ kind: 'instrument', number: 3 });
    expect(setup.params.P25).toBe(12);
    expect(root.querySelector<HTMLInputElement>('#setup-P25')!.value).toBe('-5');
    controller.close();
  }, 20000);

  it('locks the MIDI list form while saving', async () => {
    const { controller, root } = await open(createMidiListsPage);
    change(byLabel<HTMLSelectElement>(root, 'MIDI list number'), '91');
    change(byLabel<HTMLInputElement>(root, 'Message byte 1'), '11H');
    byText(root, 'Save MIDI list').click();
    expect(byLabel<HTMLInputElement>(root, 'Message byte 1').disabled).toBe(true);
    expect(byLabel<HTMLSelectElement>(root, 'MIDI list number').disabled).toBe(true);
    await vi.waitFor(() => expect(status(root)).toBe('MIDI list saved.'));
    controller.close();
  }, 20000);

  it('discards a draft only after confirmation', async () => {
    const { controller, page, root } = await open(createInstrumentsPage, false);
    change(root.querySelector<HTMLInputElement>('#instrument-P3')!, '7');
    expect(page.isDirty()).toBe(true);
    byText(root, 'Discard changes').click();
    await Promise.resolve();
    expect(page.isDirty()).toBe(true);
    controller.close();
  }, 20000);

  it('compacts arp notes and keeps the note count in step', async () => {
    const { controller, root } = await open(createArpListsPage);
    change(byLabel<HTMLSelectElement>(root, 'Note 1'), '0');
    byText(root, 'Save note list').click();
    await vi.waitFor(() => expect(status(root)).toBe('Note list saved.'));
    const list = decodeDeviceMemory(controller.snapshot.raw!).lists[0];
    expect(list.params).toMatchObject({ P1: 3, P3: 52, P4: 55, P5: 59, P6: 0 });
    controller.close();
  }, 20000);

  it('reorders Setup items and keeps focus on the moved item', async () => {
    const { controller, root } = await open(createSetupsPage);
    document.body.replaceChildren(root);
    const before = decodeDeviceMemory(controller.snapshot.raw!).setups[0].items;
    const down = byLabel<HTMLButtonElement>(root, 'Move Instrument Main 1 down');
    down.focus();
    down.click();
    await vi.waitFor(() => expect(status(root)).toBe('Items reordered.'));
    const after = decodeDeviceMemory(controller.snapshot.raw!).setups[0].items;
    expect(after.slice(0, 2)).toEqual([before[1], before[0]]);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Move Instrument Main 1 down');
    controller.close();
  }, 20000);

  it('accepts a drag and drop between slots', async () => {
    const { controller, root } = await open(createSetupsPage);
    const rows = root.querySelectorAll('.slot');
    rows[2].dispatchEvent(new Event('dragstart'));
    rows[0].dispatchEvent(new Event('drop'));
    await vi.waitFor(() => expect(status(root)).toBe('Items reordered.'));
    expect(decodeDeviceMemory(controller.snapshot.raw!).setups[0].items[0]).toMatchObject({ kind: 'list', number: 90 });
    controller.close();
  }, 20000);

  it('moves items without mutating and ignores no-op moves', () => {
    const setup = decodeDeviceMemory(createDemoImage()).setups[0];
    expect(moveSetupItem(setup, 0, 0)).toBe(setup);
    expect(moveSetupItem(setup, 5, 0)).toBe(setup); // empty slot
    expect(moveSetupItem(setup, 0, 8)).toBe(setup);
    expect(moveSetupItem(setup, 0, 7).items[7]).toEqual(setup.items[0]);
    expect(setup.items[0]).not.toBeNull();
  });

  it('drops drafts when an offline image opens, and creates a list in a slot', async () => {
    const { controller, page, root } = await open(createArpListsPage);
    change(byLabel<HTMLSelectElement>(root, 'Note 1'), '60');
    expect(page.isDirty()).toBe(true);
    expect(controller.openEditorImage(createDemoImage(), 'copy.bin')).toBe(true);
    expect(page.isDirty()).toBe(false);
    change(byLabel<HTMLSelectElement>(root, 'Arp list number'), '91');
    byText(root, 'Create empty note list in this slot').click();
    await vi.waitFor(() => expect(decodeDeviceMemory(controller.snapshot.raw!).lists[1].kind).toBe('arp'));
    controller.close();
  }, 20000);

  it('selects a bin Setup on the unit without writing', async () => {
    const { controller, root } = await open(createMasterPage);
    const before = Uint8Array.from(controller.snapshot.raw!);
    byLabel<HTMLButtonElement>(root, 'Bank 1, bin 2: Select on unit').click();
    expect(root.querySelector('#bin-bank-status')!.textContent).toContain('to select Setup 2.');
    expect(controller.snapshot.raw).toEqual(before);
    controller.close();
  }, 20000);
});
