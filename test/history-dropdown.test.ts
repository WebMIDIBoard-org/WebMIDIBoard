// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { decodeDeviceMemory } from '../src/codec/memory';
import { createHistorySplitButton } from '../src/ui/history-dropdown';
import { updateInstrumentParameter } from '../src/ui/instrument-editor';
import { updateSetupParameter } from '../src/ui/setup-editor';
import { startApp } from '../src/ui/app';
import { createDemoImage } from '../src/ui/demo-memory';
import { CaptureController, MockBoardTransport } from '../src/ui/diagnostics/capture';

function setupSplitButton(onAction = vi.fn()) {
  const group = document.createElement('div');
  group.className = 'split-button';
  const action = document.createElement('button');
  action.type = 'button';
  action.className = 'button split-action';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'button split-caret';
  const menu = document.createElement('ul');
  menu.className = 'history-menu';
  menu.hidden = true;
  group.append(action, toggle, menu);
  document.body.append(group);
  const split = createHistorySplitButton({ group, action, toggle, menu, onAction });
  return { group, action, toggle, menu, split, onAction };
}

describe('history split button', () => {
  it('segments action and caret buttons with independent disabled states and single-step action', () => {
    const { group, action, toggle, menu, split, onAction } = setupSplitButton();
    split.update(false, []);
    expect(action.disabled).toBe(true);
    expect(toggle.disabled).toBe(true);
    expect(menu.hidden).toBe(true);

    // Enabled with empty list disables only the caret toggle
    split.update(true, []);
    expect(action.disabled).toBe(false);
    expect(toggle.disabled).toBe(true);

    split.update(true, ['Setup 1', 'Master Parameters']);
    expect(action.disabled).toBe(false);
    expect(toggle.disabled).toBe(false);
    expect(action).not.toBe(toggle);
    expect(action.classList.contains('split-action')).toBe(true);
    expect(toggle.classList.contains('split-caret')).toBe(true);

    action.click();
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith(1);
    group.remove();
  });

  it('highlights cumulative range 0..k on hover, clears on mouseleave, and closes on outside click or Escape', () => {
    const { group, toggle, menu, split, onAction } = setupSplitButton();
    split.update(true, ['Third edit', 'Second edit', 'First edit']);

    toggle.click();
    expect(menu.hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const items = [...menu.querySelectorAll<HTMLButtonElement>('.history-item')];
    expect(items.map(item => item.textContent)).toEqual(['Third edit', 'Second edit', 'First edit']);

    // Hovering index 1 highlights 0 and 1, leaving 2 unhighlighted
    items[1]!.dispatchEvent(new MouseEvent('mouseenter'));
    expect(items[0]!.dataset.highlighted).toBe('true');
    expect(items[1]!.dataset.highlighted).toBe('true');
    expect(items[2]!.dataset.highlighted).toBeUndefined();

    // Hovering index 2 highlights 0..2
    items[2]!.dispatchEvent(new MouseEvent('mouseenter'));
    expect(items.every(item => item.dataset.highlighted === 'true')).toBe(true);

    // Moving back to index 0 immediately clears the entries that will not be applied
    items[0]!.dispatchEvent(new MouseEvent('mouseenter'));
    expect(items[0]!.dataset.highlighted).toBe('true');
    expect(items[1]!.dataset.highlighted).toBeUndefined();
    expect(items[2]!.dataset.highlighted).toBeUndefined();

    // Leaving menu clears highlights
    menu.dispatchEvent(new MouseEvent('mouseleave'));
    expect(items.every(item => item.dataset.highlighted === undefined)).toBe(true);

    // Escape closes menu and restores focus to toggle
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu.hidden).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);

    // Outside click closes menu
    toggle.click();
    expect(menu.hidden).toBe(false);
    document.body.click();
    expect(menu.hidden).toBe(true);

    // Clicking item k calls onAction(k + 1) and closes menu
    toggle.click();
    menu.querySelectorAll<HTMLButtonElement>('.history-item')[1]!.click();
    expect(onAction).toHaveBeenCalledWith(2);
    expect(menu.hidden).toBe(true);
    group.remove();
  });
});

describe('top-bar undo/redo history dropdown integration', () => {
  it('orders undo most-recent-first, redo opposite, and executes batch undo/redo atomically', async () => {
    const html = readFileSync('index.html', 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body id="app">') + 15, html.indexOf('<script'));
    const transport = new MockBoardTransport({ allowWrites: true, region: createDemoImage() });
    const controller = new CaptureController(transport, { isMock: true });
    startApp(document.body, transport, controller, true);
    expect(controller.openEditorImage(createDemoImage(), 'demo.bin')).toBe(true);

    const img0 = Uint8Array.from(controller.snapshot.raw!);
    const mem0 = decodeDeviceMemory(img0);

    // Edit 1: Master Parameters
    const master1 = {
      ...mem0.master,
      params: { ...mem0.master.params, MP2: mem0.master.params.MP2 === 16 ? 17 : 16 },
    };
    expect(await controller.saveMaster(master1, true)).toBe(true);
    const img1 = Uint8Array.from(controller.snapshot.raw!);

    // Edit 2: Setup 1
    const setup0 = mem0.setups[0]!;
    const setup1 = updateSetupParameter(setup0, 'P10', setup0.params.P10 === 10 ? 9 : setup0.params.P10 + 1);
    expect(await controller.saveSetup(setup1)).toBe(true);
    const img2 = Uint8Array.from(controller.snapshot.raw!);

    // Edit 3: Instrument 5
    const inst0 = mem0.instruments.find(instrument => instrument.bank === 'main' && instrument.number === 5)!;
    const inst1 = updateInstrumentParameter(inst0, 'P45', inst0.params.P45 === 4 ? 3 : inst0.params.P45 + 1);
    expect(await controller.saveInstrument(inst1)).toBe(true);
    const img3 = Uint8Array.from(controller.snapshot.raw!);

    const undoBtn = document.querySelector<HTMLButtonElement>('#undo')!;
    const undoToggle = document.querySelector<HTMLButtonElement>('#undo-history-toggle')!;
    const undoMenu = document.querySelector<HTMLElement>('#undo-history-menu')!;
    const redoBtn = document.querySelector<HTMLButtonElement>('#redo')!;
    const redoToggle = document.querySelector<HTMLButtonElement>('#redo-history-toggle')!;
    const redoMenu = document.querySelector<HTMLElement>('#redo-history-menu')!;

    expect(undoBtn.disabled).toBe(false);
    expect(undoToggle.disabled).toBe(false);
    expect(redoBtn.disabled).toBe(true);
    expect(redoToggle.disabled).toBe(true);

    // Undo list: most recent to least recent
    undoToggle.click();
    expect(undoMenu.hidden).toBe(false);
    const undoItems = [...undoMenu.querySelectorAll<HTMLButtonElement>('.history-item')];
    expect(undoItems.map(item => item.textContent)).toEqual([
      'Save | Instrument | Instrument 5 | Velocity map',
      'Save | Setup | Setup 1 | Attack velocity slider',
      'Save | Master Parameters | SysEx Unit ID',
    ]);

    // Hovering the Setup entry (index 1) highlights both pending edits
    undoItems[1]!.dispatchEvent(new MouseEvent('mouseenter'));
    expect(undoItems[0]!.dataset.highlighted).toBe('true');
    expect(undoItems[1]!.dataset.highlighted).toBe('true');
    expect(undoItems[2]!.dataset.highlighted).toBeUndefined();

    // Clicking the Setup entry (index 1) undoes 2 steps -> back to img1
    undoItems[1]!.click();
    await vi.waitFor(() => expect(controller.snapshot.raw).toEqual(img1));
    expect(undoMenu.hidden).toBe(true);
    expect(controller.snapshot.undoHistory).toEqual(['Save | Master Parameters | SysEx Unit ID']);
    expect(controller.snapshot.redoHistory).toEqual([
      'Save | Setup | Setup 1 | Attack velocity slider',
      'Save | Instrument | Instrument 5 | Velocity map',
    ]);
    expect(redoBtn.disabled).toBe(false);
    expect(redoToggle.disabled).toBe(false);

    // Redo list: opposite order (next-to-redo first -> furthest redoable edit)
    redoToggle.click();
    expect(redoMenu.hidden).toBe(false);
    const redoItems = [...redoMenu.querySelectorAll<HTMLButtonElement>('.history-item')];
    expect(redoItems.map(item => item.textContent)).toEqual([
      'Save | Setup | Setup 1 | Attack velocity slider',
      'Save | Instrument | Instrument 5 | Velocity map',
    ]);

    // Clicking the Instrument entry (index 1) redoes 2 steps -> back to img3
    redoItems[1]!.click();
    await vi.waitFor(() => expect(controller.snapshot.raw).toEqual(img3));
    expect(redoMenu.hidden).toBe(true);
    expect(controller.snapshot.undoHistory).toEqual([
      'Save | Instrument | Instrument 5 | Velocity map',
      'Save | Setup | Setup 1 | Attack velocity slider',
      'Save | Master Parameters | SysEx Unit ID',
    ]);
    expect(controller.snapshot.redoHistory).toEqual([]);
    expect(redoBtn.disabled).toBe(true);
    expect(redoToggle.disabled).toBe(true);

    // Also verify single-step undo via left segment still works
    undoBtn.click();
    await vi.waitFor(() => expect(controller.snapshot.raw).toEqual(img2));
    expect(controller.snapshot.redoHistory).toEqual(['Save | Instrument | Instrument 5 | Velocity map']);

    // And batch undo all the way to img0 updates Master UI input
    undoToggle.click();
    const remainingUndo = [...undoMenu.querySelectorAll<HTMLButtonElement>('.history-item')];
    remainingUndo[1]!.click();
    await vi.waitFor(() => expect(controller.snapshot.raw).toEqual(img0));
    expect(document.querySelector<HTMLInputElement>('#master-MP2')!.value).toBe(String(mem0.master.params.MP2));
    expect(undoBtn.disabled).toBe(true);
    expect(undoToggle.disabled).toBe(true);

    controller.close();
  });

  it('labels dropdown entries with the category and action for each record type', async () => {
    const html = readFileSync('index.html', 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body id="app">') + 15, html.indexOf('<script'));
    const transport = new MockBoardTransport({ allowWrites: true, region: createDemoImage() });
    const controller = new CaptureController(transport, { isMock: true });
    startApp(document.body, transport, controller, true);
    expect(controller.openEditorImage(createDemoImage(), 'demo.bin')).toBe(true);

    const memory = decodeDeviceMemory(controller.snapshot.raw!);
    const master = {
      ...memory.master,
      params: { ...memory.master.params, MP1: memory.master.params.MP1 === 0 ? 1 : 0 },
    };
    const setup = updateSetupParameter(memory.setups[0]!, 'P1',
      memory.setups[0]!.params.P1 === 36 ? 48 : 36);
    const auxInstrument = memory.instruments.find(candidate => candidate.bank === 'aux')!;
    const instrument = updateInstrumentParameter(auxInstrument, 'P2',
      auxInstrument.params.P2 === 64 ? 63 : 64);
    const list = memory.lists.find(candidate => candidate.kind === 'midi')!;
    const midiList = {
      ...list,
      params: { ...list.params, P1: list.params.P1 === 28 ? 27 : list.params.P1 + 1 },
    };
    const arpList = memory.lists.find(candidate => candidate.kind === 'arp')!;
    const changedArpList = {
      ...arpList,
      params: { ...arpList.params, P19: arpList.params.P19 === 255 ? 254 : arpList.params.P19 + 1 },
    };
    const changedBinBanks = memory.binBanks.map((bank, index) => index === 0
      ? { ...bank, setups: bank.setups.map((setup, slot) => slot === 0 ? (setup === 1 ? 2 : 1) : setup) }
      : bank);

    expect(await controller.saveMaster(master)).toBe(true);
    expect(await controller.saveSetup(setup)).toBe(true);
    expect(await controller.saveInstrument(instrument)).toBe(true);
    expect(await controller.saveMidiList(midiList)).toBe(true);
    expect(await controller.saveArpList(changedArpList)).toBe(true);
    expect(await controller.saveBinBanks(changedBinBanks)).toBe(true);

    document.querySelector<HTMLButtonElement>('#undo-history-toggle')!.click();
    const menu = document.querySelector<HTMLElement>('#undo-history-menu')!;
    expect([...menu.querySelectorAll<HTMLButtonElement>('.history-item')].map(item => item.textContent))
      .toEqual([
        'Save | Master | Bin banks',
        `Save | List | Arp ${arpList.bank === 'aux' ? 'Aux' : 'Main'} ${arpList.number}`,
        `Save | List | MIDI ${list.bank === 'aux' ? 'Aux' : 'Main'} ${list.number}`,
        `Save | Instrument | Aux Instrument ${auxInstrument.number} | Program number`,
        'Save | Setup | Setup 1 | Left split point',
        'Save | Master Parameters | Receive Program Change mapping',
      ]);
    controller.close();
  });

  it('lists multiple changed parameter names in schema order without values', async () => {
    const controller = new CaptureController(new MockBoardTransport());
    expect(controller.createNewEditorImage()).toBe(true);
    const setup = decodeDeviceMemory(controller.snapshot.raw!).setups[0]!;
    const changed = updateSetupParameter(
      updateSetupParameter(setup, 'P10', setup.params.P10 === 10 ? 9 : setup.params.P10 + 1),
      'P1',
      setup.params.P1 === 36 ? 48 : 36,
    );

    expect(await controller.saveSetup(changed)).toBe(true);
    expect(controller.snapshot.undoHistory).toEqual([
      'Save | Setup | Setup 1 | Left split point, Attack velocity slider',
    ]);
    controller.close();
  });

  it('batches device-mode undo and redo writes through MockBoardTransport', async () => {
    const html = readFileSync('index.html', 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body id="app">') + 15, html.indexOf('<script'));
    const transport = new MockBoardTransport({ allowWrites: true, region: createDemoImage() });
    const controller = new CaptureController(transport, { isMock: true });
    startApp(document.body, transport, controller, true);
    await controller.connect();
    await controller.readAll();

    const img0 = Uint8Array.from(controller.snapshot.raw!);
    const mem0 = decodeDeviceMemory(img0);
    const setup1 = updateSetupParameter(mem0.setups[0]!, 'P1', mem0.setups[0]!.params.P1 === 36 ? 48 : 36);
    const inst1 = updateInstrumentParameter(mem0.instruments[0]!, 'P2', mem0.instruments[0]!.params.P2 === 64 ? 63 : 64);

    expect(await controller.saveSetup(setup1)).toBe(true);
    expect(await controller.saveInstrument(inst1)).toBe(true);
    const img2 = Uint8Array.from(controller.snapshot.raw!);

    expect(await controller.undo(2)).toBe(true);
    expect(controller.snapshot.raw).toEqual(img0);
    expect(controller.snapshot.redoHistory).toEqual([
      'Save | Setup | Setup 1 | Left split point',
      'Save | Instrument | Instrument 1 | Program number',
    ]);

    expect(await controller.redo(2)).toBe(true);
    expect(controller.snapshot.raw).toEqual(img2);
    expect(controller.snapshot.undoHistory).toEqual([
      'Save | Instrument | Instrument 1 | Program number',
      'Save | Setup | Setup 1 | Left split point',
    ]);
    controller.close();
  }, 30000);
});
