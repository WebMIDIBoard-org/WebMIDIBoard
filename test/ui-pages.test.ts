// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeDeviceMemory, encodeDeviceMemory } from '../src/codec/memory';
import { createDemoImage } from '../src/ui/demo-memory';
import { CaptureController, MockBoardTransport } from '../src/ui/diagnostics/capture';
import type { ArpNoteList, MidiList } from '../src/model/models';
import { createArpListsPage } from '../src/ui/pages/arp-lists';
import { createListsPage } from '../src/ui/pages/lists';
import type { ListsPage } from '../src/ui/pages/lists';
import type { Page, PageContext } from '../src/ui/pages/context';
import { firstUnreferencedInstrument } from '../src/ui/instrument-editor';
import { firstUnreferencedList } from '../src/ui/list-editor';
import { firstUnreferencedSetup } from '../src/ui/setup-editor';
import {
  INSTRUMENTS_BROWSER_COLUMNS, LISTS_BROWSER_COLUMNS, SETUPS_BROWSER_COLUMNS,
} from '../src/ui/browsers';
import { createInstrumentsPage } from '../src/ui/pages/instruments';
import { createMasterPage } from '../src/ui/pages/master';
import { createMidiListsPage } from '../src/ui/pages/midi-lists';
import { moveSetupItem } from '../src/ui/pages/setup-order';
import { createSetupsPage } from '../src/ui/pages/setups';

async function open(
  create: (ctx: PageContext) => Page,
  confirm: boolean | PageContext['confirm'] = true,
  image: Uint8Array = createDemoImage(),
) {
  const controller = new CaptureController(
    new MockBoardTransport({ allowWrites: true, region: image }), { isMock: true });
  await controller.connect();
  await controller.readAll();
  const confirmFn: PageContext['confirm'] = typeof confirm === 'boolean' ? async () => confirm : confirm;
  const page = create({ controller, confirm: confirmFn, clearDrafts: () => {}, dirtyChanged: () => {} });
  return { controller, page, root: page.element };
}

function makeArpList(bank: 'main' | 'aux', number: number): ArpNoteList {
  const params: Record<string, number> = { P1: 1, P2: 99, P3: 60, P19: 9 };
  for (let i = 4; i <= 18; i++) params[`P${i}`] = 0;
  for (let i = 20; i <= 27; i++) params[`P${i}.high`] = params[`P${i}.low`] = 0;
  return { bank, number, kind: 'arp', params: params as ArpNoteList['params'] };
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
    byText(root, 'Save changes').click();
    await vi.waitFor(() => expect(status(root)).toBe('Bin banks saved and verified.'));
    expect(decodeDeviceMemory(controller.snapshot.raw!).binBanks[1].setups[2]).toBe(44);
    controller.close();
  }, 20000);

  it('saves global parameters and bin banks from the shared action', async () => {
    const { controller, root } = await open(createMasterPage);
    change(root.querySelector<HTMLSelectElement>('#master-MP1')!, '8');
    change(byLabel<HTMLSelectElement>(root, 'Bank 2, bin 3'), '44');
    byText(root, 'Save changes').click();
    await vi.waitFor(() => {
      const saved = decodeDeviceMemory(controller.snapshot.raw!);
      expect(saved.master.params.MP1).toBe(8);
      expect(saved.binBanks[1].setups[2]).toBe(44);
    });
    expect(status(root)).toBe('Master settings and bin banks saved and verified.');
    controller.close();
  }, 20000);

  it('saves bin banks before a confirmed SysEx unit ID change', async () => {
    const confirm = vi.fn(async () => true);
    const { controller, root } = await open(createMasterPage, confirm);
    change(root.querySelector<HTMLInputElement>('#master-MP2')!, '33');
    change(byLabel<HTMLSelectElement>(root, 'Bank 2, bin 3'), '44');
    byText(root, 'Save changes').click();
    await vi.waitFor(() => {
      const saved = decodeDeviceMemory(controller.snapshot.raw!);
      expect(saved.master.params.MP2).toBe(33);
      expect(saved.binBanks[1].setups[2]).toBe(44);
    });
    expect(confirm).toHaveBeenCalledOnce();
    controller.close();
  }, 20000);

  it('discards global parameters and bin bank edits together after one confirmation', async () => {
    const confirm = vi.fn(async () => true);
    const { controller, root } = await open(createMasterPage, confirm);
    const original = decodeDeviceMemory(controller.snapshot.raw!);
    change(root.querySelector<HTMLSelectElement>('#master-MP1')!, '8');
    change(byLabel<HTMLSelectElement>(root, 'Bank 2, bin 3'), '44');
    byText(root, 'Discard changes').click();
    await vi.waitFor(() => {
      expect(root.querySelector<HTMLSelectElement>('#master-MP1')!.value)
        .toBe(String(original.master.params.MP1));
      expect(byLabel<HTMLSelectElement>(root, 'Bank 2, bin 3').value)
        .toBe(String(original.binBanks[1].setups[2]));
    });
    expect(confirm).toHaveBeenCalledOnce();
    expect(byText(root, 'Discard changes').disabled).toBe(true);
    controller.close();
  }, 20000);

  it('places the shared Master and bin-bank actions in the page header', async () => {
    const { controller, root } = await open(createMasterPage);
    const header = root.querySelector('.page-header')!;
    expect([...header.querySelectorAll('button')].map(button => button.textContent)).toEqual([
      'Save changes', 'Discard changes', 'Refresh',
    ]);
    expect(root.querySelector('.module .row button:not(.icon-button)')).toBeNull();
    expect(byText(root, 'Discard changes').disabled).toBe(true);
    change(byLabel<HTMLSelectElement>(root, 'Bank 1, bin 1'), '2');
    expect(byText(root, 'Discard changes').disabled).toBe(false);
    controller.close();
  }, 20000);

  it('cancels the shared save when a unit ID change is not confirmed', async () => {
    const confirm = vi.fn(async () => false);
    const { controller, root } = await open(createMasterPage, confirm);
    const original = decodeDeviceMemory(controller.snapshot.raw!);
    change(root.querySelector<HTMLInputElement>('#master-MP2')!, '33');
    change(byLabel<HTMLSelectElement>(root, 'Bank 1, bin 1'), '2');
    byText(root, 'Save changes').click();
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    const unchanged = decodeDeviceMemory(controller.snapshot.raw!);
    expect(unchanged.master.params.MP2).toBe(original.master.params.MP2);
    expect(unchanged.binBanks[0].setups[0]).toBe(original.binBanks[0].setups[0]);
    expect(root.textContent).toContain('Program Change 0 on any channel selects Setup 1.');
    controller.close();
  }, 20000);

  it('enables Save Setup after adding an item and saves items with parameters (#170)', async () => {
    const { controller, root } = await open(createSetupsPage);
    const original = decodeDeviceMemory(controller.snapshot.raw!).setups[0];
    expect(byText(root, 'Save Setup').disabled).toBe(true);
    change(byLabel<HTMLSelectElement>(root, 'Item number'), '3');
    byText(root, 'Add item').click();
    expect(status(root)).toBe('Item added. Choose Save Setup to keep the change.');
    expect(byText(root, 'Save Setup').disabled).toBe(false);
    expect(decodeDeviceMemory(controller.snapshot.raw!).setups[0].items).toEqual(original.items);
    change(root.querySelector<HTMLInputElement>('#setup-P25')!, '-5');
    byText(root, 'Save Setup').click();
    await vi.waitFor(() => expect(status(root)).toBe('Setup saved.'));
    const setup = decodeDeviceMemory(controller.snapshot.raw!).setups[0];
    expect(setup.items[3]).toMatchObject({ kind: 'instrument', number: 3 });
    expect(setup.params.P25).toBe(-5);
    controller.close();
  }, 20000);

  it('saves a Setup draft to the first unreferenced Setup number', async () => {
    const confirm = vi.fn(async () => true);
    const { controller, root } = await open(createSetupsPage, confirm);
    const memory = decodeDeviceMemory(controller.snapshot.raw!);
    const original = memory.setups.find(setup => setup.number === 1)!;
    const target = firstUnreferencedSetup(memory, original.number)!;
    change(root.querySelector<HTMLInputElement>('#setup-P25')!, '-5');
    byText(root, 'Save as new setup number').click();
    await vi.waitFor(() => expect(status(root)).toBe(`Saved as Setup ${target}.`));
    const saved = decodeDeviceMemory(controller.snapshot.raw!);
    expect(saved.setups.find(setup => setup.number === original.number)?.params.P25).toBe(original.params.P25);
    expect(saved.setups.find(setup => setup.number === target)?.params.P25).toBe(-5);
    expect(byLabel<HTMLSelectElement>(root, 'Setup number').value).toBe(String(target));
    expect(confirm).toHaveBeenCalledOnce();
    controller.close();
  }, 20000);

  it('does not restore stale Setup items when saving parameters after undo', async () => {
    const { controller, root } = await open(createSetupsPage);
    expect(controller.openEditorImage(createDemoImage(), 'copy.bin')).toBe(true);
    change(byLabel<HTMLSelectElement>(root, 'Item number'), '3');
    byText(root, 'Add item').click();
    byText(root, 'Save Setup').click();
    await vi.waitFor(() => expect(status(root)).toContain('Setup saved.'));
    // Undo the save, then the add itself.
    expect(await controller.undo(2)).toBe(true);
    change(root.querySelector<HTMLInputElement>('#setup-P25')!, '-5');
    byText(root, 'Save Setup').click();
    await vi.waitFor(() => {
      const setup = decodeDeviceMemory(controller.snapshot.raw!).setups[0];
      expect(setup.params.P25).toBe(-5);
      expect(setup.items).not.toContainEqual({ kind: 'instrument', bank: 'main', number: 3 });
    });
    controller.close();
  }, 20000);

  it('undoes and redoes single edits across a save (#168)', async () => {
    const { controller, root } = await open(createSetupsPage);
    const field = (): HTMLInputElement => root.querySelector<HTMLInputElement>('#setup-P25')!;
    const stored = (): number => decodeDeviceMemory(controller.snapshot.raw!).setups[0].params.P25;
    const start = stored();
    change(field(), '-5');
    change(field(), '-7');
    expect(controller.snapshot.undoHistory).toHaveLength(2);
    byText(root, 'Save Setup').click();
    await vi.waitFor(() => expect(status(root)).toBe('Setup saved.'));
    change(field(), '3');
    expect(controller.snapshot.undoHistory.map(label => label.startsWith('Save | '))).toEqual(
      [false, true, false, false]);

    await controller.undo();
    expect([stored(), field().value]).toEqual([-7, '-7']);
    await controller.undo(); // the save: memory reverts, the edit is unsaved again
    expect([stored(), field().value]).toEqual([start, '-7']);
    expect(byText(root, 'Save Setup').disabled).toBe(false);
    await controller.undo();
    expect([stored(), field().value]).toEqual([start, '-5']);
    await controller.undo();
    expect(field().value).toBe(String(start));
    expect(byText(root, 'Save Setup').disabled).toBe(true);
    await controller.redo(4);
    expect([stored(), field().value]).toEqual([-7, '3']);
    controller.close();
  }, 20000);

  it('makes Discard changes undoable (#168)', async () => {
    const { controller, root } = await open(createMasterPage);
    const bin = (): string => byLabel<HTMLSelectElement>(root, 'Bank 2, bin 3').value;
    change(byLabel<HTMLSelectElement>(root, 'Bank 2, bin 3'), '44');
    byText(root, 'Discard changes').click();
    await vi.waitFor(() => expect(bin()).not.toBe('44'));
    await controller.undo();
    expect(bin()).toBe('44');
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

  it('locks the active Lists header selectors while saving', async () => {
    const { controller, root } = await open(createListsPage);
    change(byLabel<HTMLSelectElement>(root, 'MIDI list number'), '91');
    change(byLabel<HTMLInputElement>(root, 'Message byte 1'), '11H');
    byText(root, 'Save MIDI list').click();
    expect(byLabel<HTMLSelectElement>(root, 'MIDI list number').disabled).toBe(true);
    expect(byLabel<HTMLSelectElement>(root, 'MIDI list bank').disabled).toBe(true);
    await vi.waitFor(() => expect(status(root)).toBe('MIDI list saved.'));
    controller.close();
  }, 20000);

  it('saves a MIDI list draft as a new unreferenced list number', async () => {
    const { controller, root } = await open(createMidiListsPage);
    change(byLabel<HTMLSelectElement>(root, 'MIDI list number'), '91');
    const memory = decodeDeviceMemory(controller.snapshot.raw!);
    const source = memory.lists.find(list => list.bank === 'main' && list.number === 91)!;
    const target = firstUnreferencedList(memory, 'main', 91, 'midi')!;
    change(root.querySelector<HTMLInputElement>('#list-P1')!, '1');
    byText(root, 'Save as new list number').click();
    await vi.waitFor(() => expect(status(root)).toBe(`Saved as List Main ${target}.`));
    const saved = decodeDeviceMemory(controller.snapshot.raw!);
    expect(saved.lists.find(list => list.bank === 'main' && list.number === source.number)?.params.P1)
      .toBe(source.params.P1);
    expect(saved.lists.find(list => list.bank === 'main' && list.number === target)?.params.P1).toBe(1);
    expect(byLabel<HTMLSelectElement>(root, 'MIDI list number').value).toBe(String(target));
    controller.close();
  }, 20000);

  it('saves an Arp note list draft as a new unreferenced list number', async () => {
    const image = createDemoImage();
    const memory = decodeDeviceMemory(image);
    const withArpLists = encodeDeviceMemory({
      ...memory,
      lists: memory.lists.map(list => list.bank === 'aux' && (list.number === 90 || list.number === 91)
        ? makeArpList('aux', list.number) : list),
    }, image);
    const { controller, root } = await open(createArpListsPage, true, withArpLists);
    const original = decodeDeviceMemory(controller.snapshot.raw!).lists.find(list =>
      list.bank === 'aux' && list.number === 90)!;
    const target = firstUnreferencedList(decodeDeviceMemory(controller.snapshot.raw!), 'aux', 90, 'arp')!;
    change(byLabel<HTMLSelectElement>(root, 'Arp list bank'), 'aux');
    change(byLabel<HTMLSelectElement>(root, 'Note 1'), '64');
    byText(root, 'Save as new list number').click();
    await vi.waitFor(() => expect(status(root)).toBe(`Saved as List Aux ${target}.`));
    const saved = decodeDeviceMemory(controller.snapshot.raw!);
    expect(saved.lists.find(list => list.bank === 'aux' && list.number === original.number)?.params.P3)
      .toBe(60);
    expect(saved.lists.find(list => list.bank === 'aux' && list.number === target)?.params.P3).toBe(64);
    expect(byLabel<HTMLSelectElement>(root, 'Arp list number').value).toBe(String(target));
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

  it('disables Refresh and preserves a draft while device changes are staged', async () => {
    const confirm = vi.fn(async (_prompt: Parameters<PageContext['confirm']>[0]) => true);
    const { controller, page, root } = await open(createInstrumentsPage, confirm);
    change(root.querySelector<HTMLInputElement>('#instrument-P3')!, '7');
    controller.setWriteImmediately(false);
    const bins = decodeDeviceMemory(controller.snapshot.raw!).binBanks;
    const changedBins = bins.map((bank, index) => index === 0
      ? { ...bank, setups: bank.setups.map((setup, bin) => bin === 0 ? setup === 1 ? 2 : 1 : setup) }
      : bank);
    expect(await controller.saveBinBanks(changedBins)).toBe(true);
    expect(controller.snapshot.hasPendingChanges).toBe(true);
    expect(page.isDirty()).toBe(true);
    expect(byText(root, 'Refresh').disabled).toBe(true);
    byText(root, 'Refresh').click();
    await Promise.resolve();
    expect(confirm).not.toHaveBeenCalled();
    expect(page.isDirty()).toBe(true);
    controller.close();
  }, 20000);

  it('keeps a draft when staged changes arrive during the Refresh confirmation', async () => {
    let resolveConfirm!: (answer: boolean) => void;
    const confirm = vi.fn(() => new Promise<boolean>(resolve => { resolveConfirm = resolve; }));
    const { controller, page, root } = await open(createInstrumentsPage, confirm);
    const refreshRecord = vi.spyOn(controller, 'refreshRecord');
    change(root.querySelector<HTMLInputElement>('#instrument-P3')!, '7');
    byText(root, 'Refresh').click();
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());

    controller.setWriteImmediately(false);
    const bins = decodeDeviceMemory(controller.snapshot.raw!).binBanks;
    const changedBins = bins.map((bank, index) => index === 0
      ? { ...bank, setups: bank.setups.map((setup, bin) => bin === 0 ? setup === 1 ? 2 : 1 : setup) }
      : bank);
    expect(await controller.saveBinBanks(changedBins)).toBe(true);
    resolveConfirm(true);
    await Promise.resolve();
    expect(page.isDirty()).toBe(true);
    expect(refreshRecord).not.toHaveBeenCalled();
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
    expect(status(root)).toBe('Items reordered. Choose Save Setup to keep the change.');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Move Instrument Main 1 down');
    byText(root, 'Save Setup').click();
    await vi.waitFor(() => expect(status(root)).toBe('Setup saved.'));
    const after = decodeDeviceMemory(controller.snapshot.raw!).setups[0].items;
    expect(after.slice(0, 2)).toEqual([before[1], before[0]]);
    controller.close();
  }, 20000);

  it('accepts a drag and drop between slots', async () => {
    const { controller, root } = await open(createSetupsPage);
    const rows = root.querySelectorAll('.slot');
    rows[2].dispatchEvent(new Event('dragstart'));
    rows[0].dispatchEvent(new Event('drop'));
    expect(status(root)).toBe('Items reordered. Choose Save Setup to keep the change.');
    byText(root, 'Save Setup').click();
    await vi.waitFor(() => expect(status(root)).toBe('Setup saved.'));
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

  it('converts an arp list to a MIDI list only in an offline image', async () => {
    const { controller } = await open(createMidiListsPage);
    const list: MidiList = {
      bank: 'main',
      number: 90,
      kind: 'midi',
      params: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`P${i + 1}`, 0])) as MidiList['params'],
    };
    expect(decodeDeviceMemory(controller.snapshot.raw!).lists[0].kind).toBe('arp');
    expect(await controller.saveMidiList(list)).toBe(false);
    expect(controller.snapshot.error).toContain('cannot be saved as a MIDI list');

    expect(controller.openEditorImage(createDemoImage(), 'copy.bin')).toBe(true);
    expect(await controller.saveMidiList(list)).toBe(true);
    expect(decodeDeviceMemory(controller.snapshot.raw!).lists[0].kind).toBe('midi');
    controller.close();
  }, 20000);

  it('confirms before replacing either list type in an offline slot', async () => {
    const confirm = vi.fn(async (_prompt: Parameters<PageContext['confirm']>[0]) => false);
    const { controller, root } = await open(createMidiListsPage, confirm);
    expect(controller.openEditorImage(createDemoImage(), 'copy.bin')).toBe(true);
    byText(root, 'Create empty MIDI list in this slot').click();
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.stringContaining("slot's current list"),
    }));
    expect(decodeDeviceMemory(controller.snapshot.raw!).lists[0].kind).toBe('arp');

    confirm.mockResolvedValue(true);
    byText(root, 'Create empty MIDI list in this slot').click();
    await vi.waitFor(() => expect(decodeDeviceMemory(controller.snapshot.raw!).lists[0].kind).toBe('midi'));

    const arpRoot = createArpListsPage({ controller, confirm, clearDrafts: () => {}, dirtyChanged: () => {} }).element;
    confirm.mockResolvedValue(false);
    byText(arpRoot, 'Create empty note list in this slot').click();
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(3));
    expect(decodeDeviceMemory(controller.snapshot.raw!).lists[0].kind).toBe('midi');
    confirm.mockResolvedValue(true);
    byText(arpRoot, 'Create empty note list in this slot').click();
    await vi.waitFor(() => expect(decodeDeviceMemory(controller.snapshot.raw!).lists[0].kind).toBe('arp'));
    controller.close();
  }, 20000);

  it('warns when the stored Master changed beneath a dirty draft', async () => {
    const { controller, root } = await open(createMasterPage);
    expect(controller.openEditorImage(createDemoImage(), 'copy.bin')).toBe(true);
    change(root.querySelector<HTMLSelectElement>('#master-MP1')!, '8');
    const stored = decodeDeviceMemory(controller.snapshot.raw!).master;
    expect(await controller.saveMaster({ ...stored, params: { ...stored.params, MP1: 9 } })).toBe(true);
    expect(status(root)).toBe("The unit's copy changed after you started editing. Saving overwrites it.");
    controller.close();
  }, 20000);

  it('warns when stored bin banks changed beneath a dirty draft', async () => {
    const { controller, root } = await open(createMasterPage);
    expect(controller.openEditorImage(createDemoImage(), 'copy.bin')).toBe(true);
    change(byLabel<HTMLSelectElement>(root, 'Bank 1, bin 1'), '5');
    const banks = decodeDeviceMemory(controller.snapshot.raw!).binBanks;
    const changed = banks.map((bank, index) => index === 0
      ? { ...bank, setups: bank.setups.map((setup, bin) => bin === 0 ? setup === 1 ? 2 : 1 : setup) }
      : bank);
    expect(await controller.saveBinBanks(changed)).toBe(true);
    expect(status(root)).toBe("The unit's copy changed after you started editing. Saving overwrites it.");
    controller.close();
  }, 20000);

  it('styles an invalid MIDI byte edit as a failure', async () => {
    const { controller, root } = await open(createMidiListsPage);
    change(byLabel<HTMLInputElement>(root, 'Message byte 1'), 'invalid');
    expect(root.querySelector('[role="status"]')?.getAttribute('data-tone')).toBe('danger');
    controller.close();
  }, 20000);

  it('warns when Save as new number discards a dirty target draft', async () => {
    const confirm = vi.fn(async (_prompt: Parameters<PageContext['confirm']>[0]) => false);
    const { controller, root } = await open(createInstrumentsPage, confirm);
    const memory = decodeDeviceMemory(controller.snapshot.raw!);
    const target = firstUnreferencedInstrument(memory, 'main', 1)!;
    change(byLabel<HTMLSelectElement>(root, 'Instrument number'), String(target));
    change(root.querySelector<HTMLInputElement>('#instrument-P3')!, '7');
    change(byLabel<HTMLSelectElement>(root, 'Instrument number'), '1');
    byText(root, 'Save as new number').click();
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(confirm.mock.calls[0]?.[0].text).toContain(`Any unsaved edits to Instrument ${target} will be lost.`);
    controller.close();
  }, 20000);

  it('gives the SysEx unit ID a slider that matches the number box (#172)', async () => {
    const { controller, root } = await open(createMasterPage);
    const number = root.querySelector<HTMLInputElement>('#master-MP2')!;
    const slider = byLabel<HTMLInputElement>(root, 'SysEx unit ID slider');
    expect(slider.value).toBe(number.value);
    expect(slider.compareDocumentPosition(number) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    change(slider, '21');
    expect(number.value).toBe('21');
    change(number, '');
    expect(number.value).toBe('21');
    change(number, '200');
    expect(number.value).toBe('127');
    controller.close();
  }, 20000);

  it('reorders a bin bank with arrows and by dragging, without saving (#166)', async () => {
    const { controller, root } = await open(createMasterPage);
    const value = (bin: number): string => byLabel<HTMLSelectElement>(root, `Bank 1, bin ${bin}`).value;
    change(byLabel<HTMLSelectElement>(root, 'Bank 1, bin 1'), '11');
    change(byLabel<HTMLSelectElement>(root, 'Bank 1, bin 2'), '22');
    change(byLabel<HTMLSelectElement>(root, 'Bank 1, bin 3'), '33');
    expect(byLabel<HTMLButtonElement>(root, 'Move Bank 1, bin 1 up').disabled).toBe(true);
    expect(byLabel<HTMLButtonElement>(root, 'Move Bank 1, bin 10 down').disabled).toBe(true);
    byLabel<HTMLButtonElement>(root, 'Move Bank 1, bin 1 down').click();
    expect([value(1), value(2), value(3)]).toEqual(['22', '11', '33']);
    const rows = root.querySelector('.bin-grid')!.querySelectorAll('.slot');
    rows[2].dispatchEvent(new Event('dragstart'));
    rows[0].dispatchEvent(new Event('drop'));
    expect([value(1), value(2), value(3)]).toEqual(['33', '22', '11']);
    expect(byText(root, 'Save changes').disabled).toBe(false);
    controller.close();
  }, 20000);

  it('adds a browser pick to the first empty slot and replaces on double-click (#171)', async () => {
    const { controller, root } = await open(createSetupsPage);
    const pick = (label: string): void => byLabel<HTMLButtonElement>(root, label).click();
    const rows = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.slot-list .slot')];
    byText(root, 'Instruments browser').click();
    pick('Pick Instrument Main 5');
    expect(rows()[3].querySelector('.slot-name')!.textContent).toBe('Instrument Main 5');
    rows()[3].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    pick('Pick Instrument Main 6');
    expect(rows()[3].querySelector('.slot-name')!.textContent).toBe('Instrument Main 6');
    expect(status(root)).toBe('Item replaced. Choose Save Setup to keep the change.');
    controller.close();
  }, 20000);

  it('holds a pick below slot 8 when full, and drops it on save (#171)', async () => {
    const { controller, root } = await open(createSetupsPage);
    const pick = (number: number): void => {
      byText(root, 'Instruments browser').click();
      byLabel<HTMLButtonElement>(root, `Pick Instrument Main ${number}`).click();
    };
    const names = (): string[] => [...root.querySelectorAll('.slot-list .slot-name')].map(n => n.textContent!);
    for (const number of [10, 11, 12, 13, 14]) pick(number);
    pick(15);
    expect(names()).toHaveLength(9);
    expect(names()[8]).toBe('Instrument Main 15');
    expect(status(root)).toContain('discarded on save');
    byLabel<HTMLButtonElement>(root, 'Move Instrument Main 15 up').click();
    expect(names()[7]).toBe('Instrument Main 15');
    expect(names()[8]).toBe('Instrument Main 14');
    byText(root, 'Save Setup').click();
    await vi.waitFor(() => expect(status(root)).toBe('Setup saved.'));
    expect(names()).toHaveLength(8);
    const items = decodeDeviceMemory(controller.snapshot.raw!).setups[0].items;
    expect(items[7]).toMatchObject({ number: 15 });
    expect(items).not.toContainEqual({ kind: 'instrument', bank: 'main', number: 14 });
    controller.close();
  }, 20000);

  it('renders no Select buttons in the bin editor', async () => {
    const { controller, root } = await open(createMasterPage);
    expect(byText(root, 'Select')).toBeUndefined();
    expect(root.querySelectorAll('.bin-grid select')).toHaveLength(30);
    controller.close();
  }, 20000);

  it('switches list type, showing one panel at a time', async () => {
    const { controller, page, root } = await open(createListsPage);
    const panels = (): boolean[] => [...root.querySelectorAll<HTMLElement>(':scope > .page')].map(p => p.hidden === true);
    expect(panels()).toEqual([false, true]);
    await (page as ListsPage).setMode('arp');
    expect(panels()).toEqual([true, false]);
    expect(root.querySelector<HTMLInputElement>('input[value="arp"]')!.checked).toBe(true);
    controller.close();
  }, 20000);

  it('moves the active list selectors and edit actions into the Lists header', async () => {
    const { controller, page, root } = await open(createListsPage);
    const lists = page as ListsPage;
    const header = root.querySelector('.page-header')!;
    expect(header.querySelector('[aria-label="MIDI list bank"]')).not.toBeNull();
    expect(header.querySelector('[aria-label="MIDI list number"]')).not.toBeNull();
    expect([...header.querySelector('[aria-label="MIDI List actions"]')!.querySelectorAll('button')]
      .map(button => button.textContent)).toEqual([
      'Save as new list number', 'Refresh', 'Discard changes', 'Save MIDI list',
    ]);
    expect(header.querySelector('[aria-label="Arp Note List actions"]')?.hasAttribute('hidden')).toBe(true);
    await lists.setMode('arp');
    expect(header.querySelector('[aria-label="MIDI List actions"]')?.hasAttribute('hidden')).toBe(true);
    expect(header.querySelector('[aria-label="Arp list bank"]')).not.toBeNull();
    expect([...header.querySelector('[aria-label="Arp Note List actions"]')!.querySelectorAll('button')]
      .map(button => button.textContent)).toEqual([
        'Save as new list number', 'Refresh', 'Discard changes', 'Save note list',
      ]);
    controller.close();
  }, 20000);

  it('keeps unsaved list edits unless the switch is confirmed', async () => {
    const confirm = vi.fn(async (_prompt: Parameters<PageContext['confirm']>[0]) => false);
    const { controller, page } = await open(createListsPage, confirm);
    const lists = page as ListsPage;
    await lists.setMode('arp');
    change(byLabel<HTMLSelectElement>(page.element, 'Note 1'), '60');
    await lists.setMode('midi');
    expect(lists.mode()).toBe('arp');
    expect(lists.isDirty()).toBe(true);
    confirm.mockResolvedValue(true);
    await lists.setMode('midi');
    expect(lists.mode()).toBe('midi');
    expect(lists.isDirty()).toBe(false);
    controller.close();
  }, 20000);

  it('places the list type selector below the Lists title row', async () => {
    const { controller, root } = await open(createListsPage);
    const header = root.querySelector('.page-header')!;
    const selector = root.querySelector('fieldset.segmented')!;
    expect(header.querySelector('fieldset.segmented')).toBeNull();
    expect(selector.parentElement).toBe(root);
    expect(selector.previousElementSibling).toBe(header);
    controller.close();
  }, 20000);

  it('shows the arp piano roll at once and keeps the slot pop-up in step', async () => {
    const { controller, root } = await open(createArpListsPage);
    const roll = root.querySelector('.pianoroll')!;
    const bars = (): string[] => [...roll.querySelectorAll('.pianoroll-note')].map(n => n.textContent!);
    expect(roll.closest('dialog')).toBeNull();
    expect(root.textContent).toContain('Arp note sequence');
    expect(root.textContent).not.toContain('of 16 notes. Columns are the order played.');
    expect(root.querySelector('.hint')?.textContent).toBe(
      'Click on the grid to add a note, click it again to edit velocity, and double-click it to delete. Keyboard: up and down choose a pitch, Enter adds it, Backspace removes the last note, left and right pick a note and V sets its velocity.');
    const header = root.querySelector('.page-header')!;
    expect(header.querySelector('select[aria-label="Arp list bank"]')).not.toBeNull();
    expect([...header.querySelectorAll('button')].map(button => button.textContent))
      .toEqual(['Save as new list number', 'Refresh', 'Discard changes', 'Save note list']);
    const dialog = root.querySelector<HTMLDialogElement>('#arp-slot-dialog')!;
    expect(dialog.open).toBe(false);
    byText(root, 'Edit note slots').click();
    expect(dialog.open).toBe(true);
    // Pop-up to roll.
    change(byLabel<HTMLSelectElement>(root, 'Note 1'), '60');
    expect(bars()[0]).toBe('C4');
    // Roll to pop-up.
    roll.querySelector('.pianoroll-viewport')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }));
    expect(byLabel<HTMLSelectElement>(root, 'Note 4').value).toBe('0');
    expect(bars()).toHaveLength(3);
    controller.close();
  }, 20000);

  it('inserts a piano-roll note at an edge and shifts later notes', async () => {
    const { controller, root } = await open(createArpListsPage);
    const grid = root.querySelector<HTMLElement>('.pianoroll-roll-page')!;
    vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 1408));
    const y = (108 - 60) * 16 + 8;
    grid.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 40, clientY: y }));
    const preview = root.querySelector<HTMLElement>('.pianoroll-preview')!;
    expect(preview.dataset.insertEdge).toBe('left');

    grid.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 40, clientY: y }));
    expect([...root.querySelectorAll('.pianoroll-note')].map(note => note.textContent))
      .toEqual(['C3', 'C4', 'E3', 'G3', 'B3']);
    controller.close();
  }, 20000);

  it('edits MIDI list bytes in a two-column table', async () => {
    const { controller, root } = await open(createMidiListsPage);
    change(byLabel<HTMLSelectElement>(root, 'MIDI list number'), '91');
    const table = root.querySelector('.byte-table')!;
    expect([...table.querySelectorAll('thead th')].map(th => th.textContent)).toEqual(['byte', 'value']);
    expect(table.querySelectorAll('tbody tr')).toHaveLength(28);
    change(byLabel<HTMLInputElement>(root, 'Message byte 2'), 'B0');
    const row = table.querySelectorAll('tbody tr')[1];
    expect(row.querySelector('input')!.value).toBe('B0H');
    expect(row.textContent).toContain('Control Change');
    controller.close();
  }, 20000);

  it('puts the add controls and instructions above the Setup items (#133)', async () => {
    const { controller, root } = await open(createSetupsPage);
    const body = root.querySelector('.slot-list')!.parentElement!;
    const [controls, hint, slots] = [...body.children];
    expect(controls.querySelector('[aria-label="Item type"]')).not.toBeNull();
    expect(controls.textContent).toContain('MIDI/Arp List');
    expect(hint.textContent).toBe('Drag or use arrows to reorder setup items. Double-click an item to replace it. The first Instrument is the Lead.');
    expect(slots.classList.contains('slot-list')).toBe(true);
    controller.close();
  }, 20000);

  it('holds every arpeggiator parameter in one card', async () => {
    const { controller, root } = await open(createSetupsPage);
    const card = root.querySelector('#setup-P20')!.closest('.module')!;
    for (const id of ['P21', 'P22', 'P23', 'P24', 'P25', 'P27', 'P28', 'P29', 'P30']) {
      expect(card.querySelector(`#setup-${id}`), id).not.toBeNull();
    }
    expect(card.querySelector('#setup-tempo-source')).not.toBeNull();
    expect([...root.querySelectorAll('.module-title')].map(t => t.textContent))
      .not.toContain('Arpeggiator note shift');
    controller.close();
  }, 20000);

  it('keeps compact split fields and the keyboard in step with numeric or named notes', async () => {
    const { controller, page, root } = await open(createSetupsPage);
    const handle = (which: string): Element => root.querySelector(`[data-handle="${which}"]`)!;
    const p1 = root.querySelector<HTMLInputElement>('#setup-P1')!;
    const p2 = root.querySelector<HTMLInputElement>('#setup-P2')!;
    expect(p1.type).toBe('text');
    expect(p2.type).toBe('text');
    expect(p1.closest<HTMLElement>('.field')?.dataset.inline).toBe('true');
    expect(p2.closest<HTMLElement>('.field')?.dataset.inline).toBe('true');
    expect(p1.closest('.field')?.querySelector('label')?.textContent).toBe('Lower split point');
    expect(p2.closest('.field')?.querySelector('label')?.textContent).toBe('Upper split point');
    change(p1, '48');
    change(p2, '72');
    change(p1, 'Db4');
    expect(p1.value).toBe('61');
    expect(handle('lower').getAttribute('aria-valuetext')).toBe('C#4');
    change(p1, '109');
    expect(p1.getAttribute('aria-invalid')).toBe('true');
    expect(p1.closest('.field')?.querySelector<HTMLElement>('.field-error')?.hidden).toBe(false);
    expect(handle('lower').getAttribute('aria-valuetext')).toBe('C#4');
    change(p1, '48');
    expect(handle('lower').getAttribute('aria-valuetext')).toBe('C3');
    expect(root.querySelectorAll('.split-key[data-region="lower"]')).toHaveLength(28);
    expect(root.querySelectorAll('.split-key[data-region="middle"]')).toHaveLength(23);
    expect(root.querySelectorAll('.split-key[data-region="upper"]')).toHaveLength(37);
    handle('upper').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(p2.value).toBe('73');
    expect(page.isDirty()).toBe(true);
    controller.close();
  }, 20000);
});

describe('instruments page layout (#134)', () => {
  beforeEach(() => localStorage.clear());

  it('shows no readout beside Program number and no Setup usage listing', async () => {
    const { controller, root } = await open(createInstrumentsPage);
    const program = root.querySelector<HTMLInputElement>('#instrument-P2')!;
    change(program, '0');
    const control = program.closest('.field-control')!;
    expect(control.querySelector<HTMLElement>('.readout')!.hidden).toBe(true);
    expect(control.textContent).toBe('');
    expect(root.textContent).not.toContain('Used by Setups');
    expect(root.textContent).not.toContain('Not used by any Setup');
    controller.close();
  }, 20000);
});

describe('instrument Program number zero (#146)', () => {
  beforeEach(() => localStorage.clear());

  it('displays Program zero as None in the entry box without adding a readout', async () => {
    const { controller, root } = await open(createInstrumentsPage);
    const program = root.querySelector<HTMLInputElement>('#instrument-P2')!;
    change(program, '0');
    expect(program.value).toBe('None');
    expect(program.classList.contains('numeric-entry')).toBe(true);
    const control = program.closest('.field-control')!;
    expect(control.querySelector<HTMLElement>('.readout')!.hidden).toBe(true);
    expect(control.textContent).toBe('');
    controller.close();
  }, 20000);

  it.each(['0', 'None', 'none'])('accepts %s and stores Program number as numeric zero', async entry => {
    const { controller, root } = await open(createInstrumentsPage);
    expect(controller.openEditorImage(createDemoImage(), 'copy.bin')).toBe(true);
    const program = root.querySelector<HTMLInputElement>('#instrument-P2')!;
    change(program, entry);
    expect(program.value).toBe('None');
    byText(root, 'Save Instrument').click();
    await vi.waitFor(() => {
      const instrument = decodeDeviceMemory(controller.snapshot.raw!).instruments
        .find(item => item.bank === 'main' && item.number === 1)!;
      expect(instrument.params.P2).toBe(0);
    });
    controller.close();
  }, 20000);
});

describe('memory browsers', () => {
  beforeEach(() => localStorage.clear());

  const openDialog = (root: Element): HTMLDialogElement => {
    const dialog = root.querySelector<HTMLDialogElement>('dialog.browser-dialog')!;
    expect(dialog).not.toBeNull();
    return dialog;
  };

  it('opens the Setups browser as a read-only table of all stored setups', async () => {
    const { controller, root } = await open(createSetupsPage);
    expect(byText(root, 'Setups browser').disabled).toBe(false);
    byText(root, 'Setups browser').click();
    const dialog = openDialog(root);
    expect(dialog.open).toBe(true);
    expect([...dialog.querySelectorAll('thead th')].map(th => th.textContent))
      .toEqual([...SETUPS_BROWSER_COLUMNS]);
    expect(dialog.querySelector('table')!.getAttribute('data-fixed-columns')).toBe('1');
    expect(dialog.querySelectorAll('tbody tr')).toHaveLength(99);
    controller.close();
  }, 20000);

  it('loads the selected Setup when its number button is clicked', async () => {
    const { controller, root } = await open(createSetupsPage);
    byText(root, 'Setups browser').click();
    byLabel<HTMLButtonElement>(root, 'Select Setup 2').click();
    expect(openDialog(root).open).toBe(false);
    expect(byLabel<HTMLSelectElement>(root, 'Setup number').value).toBe('2');
    controller.close();
  }, 20000);

  it('loads the selected Setup when another browser cell is clicked', async () => {
    const { controller, root } = await open(createSetupsPage);
    byText(root, 'Setups browser').click();
    const selected = decodeDeviceMemory(controller.snapshot.raw!).setups.find(setup => setup.number === 2)!;
    const selectButton = byLabel<HTMLButtonElement>(root, 'Select Setup 2');
    selectButton.closest('tr')!.querySelector<HTMLTableCellElement>('td:nth-child(2)')!.click();
    expect(openDialog(root).open).toBe(false);
    expect(byLabel<HTMLSelectElement>(root, 'Setup number').value).toBe('2');
    expect(root.querySelector<HTMLInputElement>('#setup-P25')!.value).toBe(String(selected.params.P25));
    controller.close();
  }, 20000);

  it('opens the Instruments browser as a read-only table of all stored instruments', async () => {
    const { controller, root } = await open(createInstrumentsPage);
    expect(byText(root, 'Instruments browser').disabled).toBe(false);
    byText(root, 'Instruments browser').click();
    const dialog = openDialog(root);
    expect(dialog.open).toBe(true);
    expect([...dialog.querySelectorAll('thead th')].map(th => th.textContent))
      .toEqual([...INSTRUMENTS_BROWSER_COLUMNS]);
    expect(dialog.querySelector('table')!.getAttribute('data-fixed-columns')).toBe('2');
    expect(dialog.querySelectorAll('tbody tr')).toHaveLength(178);
    controller.close();
  }, 20000);

  it('loads the selected Instrument bank and number when another browser cell is clicked', async () => {
    const { controller, root } = await open(createInstrumentsPage);
    byText(root, 'Instruments browser').click();
    const selected = decodeDeviceMemory(controller.snapshot.raw!).instruments
      .find(instrument => instrument.bank === 'aux' && instrument.number === 2)!;
    const selectButton = byLabel<HTMLButtonElement>(root, 'Select Instrument Aux 2');
    selectButton.closest('tr')!.querySelector<HTMLTableCellElement>('td:nth-child(2)')!.click();
    expect(openDialog(root).open).toBe(false);
    expect(byLabel<HTMLSelectElement>(root, 'Instrument bank').value).toBe('aux');
    expect(byLabel<HTMLSelectElement>(root, 'Instrument number').value).toBe('2');
    expect(root.querySelector<HTMLInputElement>('#instrument-P1')!.value).toBe(String(selected.params.P1));
    controller.close();
  }, 20000);

  it('opens the Lists browser as a read-only table of all stored lists', async () => {
    const { controller, root } = await open(createListsPage);
    expect(byText(root, 'Lists browser').disabled).toBe(false);
    byText(root, 'Lists browser').click();
    const dialog = openDialog(root);
    expect(dialog.open).toBe(true);
    expect([...dialog.querySelectorAll('thead th')].map(th => th.textContent))
      .toEqual([...LISTS_BROWSER_COLUMNS]);
    expect(dialog.querySelector('table')!.getAttribute('data-fixed-columns')).toBe('2');
    expect(dialog.querySelectorAll('tbody tr')).toHaveLength(20);
    controller.close();
  }, 20000);

  it('switches list type and loads the selected List when another browser cell is clicked', async () => {
    const { controller, page, root } = await open(createListsPage);
    const lists = page as ListsPage;
    byText(root, 'Lists browser').click();
    const dialog = openDialog(root);
    const selectButton = byLabel<HTMLButtonElement>(root, 'Select Arp Note List Main 90');
    selectButton.closest('tr')!.querySelector<HTMLTableCellElement>('td:nth-child(2)')!.click();
    await vi.waitFor(() => expect(dialog.open).toBe(false));
    expect(lists.mode()).toBe('arp');
    expect(root.querySelector<HTMLInputElement>('input[value="arp"]')!.checked).toBe(true);
    expect(byLabel<HTMLSelectElement>(root, 'Arp list bank').value).toBe('main');
    expect(byLabel<HTMLSelectElement>(root, 'Arp list number').value).toBe('90');
    controller.close();
  }, 20000);

  it('loads the selected MIDI List when another browser cell is clicked', async () => {
    const { controller, page, root } = await open(createListsPage);
    const lists = page as ListsPage;
    byText(root, 'Lists browser').click();
    const selectButton = byLabel<HTMLButtonElement>(root, 'Select MIDI List Aux 91');
    selectButton.closest('tr')!.querySelector<HTMLTableCellElement>('td:nth-child(2)')!.click();
    expect(openDialog(root).open).toBe(false);
    expect(lists.mode()).toBe('midi');
    expect(byLabel<HTMLSelectElement>(root, 'MIDI list bank').value).toBe('aux');
    expect(byLabel<HTMLSelectElement>(root, 'MIDI list number').value).toBe('91');
    controller.close();
  }, 20000);

  const openWithoutMemory = async (create: (ctx: PageContext) => Page) => {
    const controller = new CaptureController(
      new MockBoardTransport({ allowWrites: true, region: createDemoImage() }), { isMock: true });
    await controller.connect();
    const page = create({ controller, confirm: async () => true, clearDrafts: () => {}, dirtyChanged: () => {} });
    return { controller, root: page.element };
  };

  it('disables the browser button when no unit memory has been read', async () => {
    const { controller, root } = await openWithoutMemory(createSetupsPage);
    expect(byText(root, 'Setups browser').disabled).toBe(true);
    byText(root, 'Setups browser').click();
    expect(openDialog(root).open).toBe(false);
    controller.close();

    const instruments = await openWithoutMemory(createInstrumentsPage);
    expect(byText(instruments.root, 'Instruments browser').disabled).toBe(true);
    instruments.controller.close();

    const lists = await openWithoutMemory(createListsPage);
    expect(byText(lists.root, 'Lists browser').disabled).toBe(true);
    lists.controller.close();
  }, 20000);
});
