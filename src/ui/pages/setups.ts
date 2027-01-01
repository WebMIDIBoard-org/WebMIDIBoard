import type { Bank, Setup, SetupItem } from '../../model/models';
import { findDescriptor } from '../../schema/descriptor';
import { SETUP_DESCRIPTORS } from '../../schema/setup';
import { createBrowserDialog } from '../components/browser-dialog';
import { button, createModule, h, selectBox, setChoices } from '../components/dom';
import { noteField, paramField, tempoField } from '../components/fields';
import type { Field } from '../components/fields';
import { noteName } from '../components/labels';
import { createSplitKeyboard } from '../components/split-keyboard';
import { openArpPreview } from '../piano-roll/dialogs';
import { addSetupItem, buildSetupSlotViews, deleteSetupItem, setupParameterErrors,
  firstUnreferencedSetup, splitPreview, updateSetupParameter } from '../setup-editor';
import { memoryView, savedText } from './context';
import { buildSetupsBrowserRows, SETUPS_BROWSER_COLUMNS,
  SETUPS_BROWSER_WIDTHS } from '../browsers';
import type { Page, PageContext } from './context';
import { createRecordPage } from './record-page';
import { moveSetupItem } from './setup-order';

interface ModuleSpec {
  readonly title: string;
  readonly ids: readonly string[];
  /** A titled group at the foot of the same card. */
  readonly section?: { readonly title: string; readonly ids: readonly string[] };
}

const MODULES: readonly ModuleSpec[] = [
  { title: 'Keyboard splits', ids: ['P1', 'P2'] },
  { title: 'Performance sliders', ids: ['P10', 'P11', 'P12', 'P13', 'P14'] },
  { title: 'Arpeggiator', ids: ['P20', 'P21', 'P22', 'P23', 'P24', 'P26', 'P27', 'P28'],
    section: { title: 'Note shift', ids: ['P25', 'P29', 'P30'] } },
];

const bankName = (bank: Bank): string => bank === 'main' ? 'Main' : 'Aux';

export function createSetupsPage(ctx: PageContext): Page {
  let number = 1;
  const fields = new Map<string, Field>();
  const picker = selectBox('Setup number', Array.from({ length: 99 }, (_, i) => ({ value: i + 1, label: `Setup ${i + 1}` })),
    value => { fields.get('P26')?.reset?.(); number = Number(value); page.report(''); });

  const page = createRecordPage<Setup>(ctx, {
    title: 'Setups',
    key: () => `setup:${number}`,
    label: () => `Setup ${number}`,
    read: memory => memory.setups.find(s => s.number === number) ?? null,
    unavailable: () => 'This Setup is unavailable.',
    errors: (draft, memory) => setupParameterErrors(draft, memory),
    record: () => ({ kind: 'setup', number }),
    render(view) {
      for (const [id, field] of fields) {
        field.set(view.draft.params[id as keyof Setup['params']]);
        field.setDisabled(view.busy);
      }
      const { P1, P2 } = view.draft.params;
      keyboard.set(P1, P2);
      keyboard.setDisabled(view.busy);
      splits.textContent = splitPreview(P1, P2)
        .map(r => r.last < r.first ? `${r.region}: empty` : `${r.region}: ${noteName(r.first)}–${noteName(r.last)}`).join('. ');
      const stored = view.memory.setups.find(setup => setup.number === number)!;
      slots.replaceChildren(...buildSetupSlotViews(stored, view.memory).map(slot => {
        const item = slot.item;
        let name = 'Empty';
        if (item) {
          const list = item.kind === 'list'
            ? view.memory.lists.find(l => l.bank === item.bank && l.number === item.number) : null;
          const kind = item.kind === 'instrument' ? 'Instrument' : list?.kind === 'arp' ? 'Arp note list' : 'MIDI list';
          name = `${kind} ${bankName(item.bank)} ${item.number}`;
        }
        const row = h('li', { class: 'slot', 'data-state': item ? 'filled' : 'empty' },
          h('span', { class: 'slot-index' }, String(slot.index + 1)),
          h('span', { class: 'slot-name', title: name }, name),
          h('span', { class: 'row' },
            ...(slot.lead ? [h('span', { class: 'badge' }, 'Lead')] : []),
            ...(slot.conflict ? [h('span', { class: 'badge', 'data-tone': 'warning' }, 'Shared channel')] : [])));
        row.draggable = view.writable && item !== null;
        row.addEventListener('dragstart', event => {
          dragFrom = slot.index;
          row.dataset.drag = 'source';
          event.dataTransfer?.setData('text/plain', String(slot.index)); // Firefox needs data to drag
        });
        row.addEventListener('dragend', () => { dragFrom = null; delete row.dataset.drag; });
        row.addEventListener('dragover', event => {
          if (dragFrom === null || dragFrom === slot.index) return;
          event.preventDefault();
          row.dataset.drag = 'over';
        });
        row.addEventListener('dragleave', () => { if (row.dataset.drag === 'over') delete row.dataset.drag; });
        row.addEventListener('drop', event => {
          event.preventDefault();
          if (dragFrom !== null) void move(dragFrom, slot.index);
          dragFrom = null;
        });
        if (item) {
          const actions = h('span', { class: 'row' });
          for (const [step, symbol, word] of [[-1, '↑', 'up'], [1, '↓', 'down']] as const) {
            const arrow = button(symbol, () => void move(slot.index, slot.index + step));
            arrow.className = 'button icon-button';
            arrow.setAttribute('aria-label', `Move ${name} ${word}`);
            arrow.disabled = !view.writable || slot.index + step < 0 || slot.index + step > 7;
            actions.append(arrow);
          }
          const remove = button('Remove', () => void changeItems(setup => deleteSetupItem(setup, item, view.memory), 'Item removed.'), 'danger');
          remove.setAttribute('aria-label', `Remove ${name}`);
          remove.disabled = !view.writable;
          actions.append(remove);
          row.append(actions);
        }
        return row;
      }));
      add.disabled = !view.writable;
      saveNew.disabled = !view.writable || setupParameterErrors(view.draft, view.memory).length > 0;
      save.disabled = !view.writable || !view.dirty || setupParameterErrors(view.draft, view.memory).length > 0;
    },
  });

  const saveNew = button('Save as new setup number', () => void onSaveNew());
  const save = button('Save Setup', () => void onSave(), 'primary');
  const browser = createBrowserDialog('Setups browser', SETUPS_BROWSER_COLUMNS, {
    widths: SETUPS_BROWSER_WIDTHS,
    selectLabel: row => `Select Setup ${row[0]}`,
    onSelect: row => {
      number = Number(row[0]);
      picker.value = row[0]!;
      page.report('');
      browser.close();
    },
  });
  const browseButton = button('Setups browser', () => {
    const { memory } = memoryView(ctx.controller.snapshot.raw);
    if (memory) browser.open(buildSetupsBrowserRows(memory));
  });
  page.frame.actions.append(picker, browseButton, page.reload, page.discard, saveNew, save);
  page.frame.element.append(browser.element);

  let dragFrom: number | null = null;
  const items = createModule('Items', 'full');
  const slots = h('ol', { class: 'slot-list' });
  const addKind = selectBox('Item type', [{ value: 'instrument', label: 'Instrument' }, { value: 'list', label: 'MIDI/Arp List' }],
    () => fillNumbers());
  const addBank = selectBox('Item bank', [{ value: 'main', label: 'Main' }, { value: 'aux', label: 'Aux' }], () => {});
  const addNumber = selectBox('Item number', [], () => {});
  function fillNumbers(): void {
    const [first, count] = addKind.value === 'instrument' ? [1, 89] : [90, 10];
    setChoices(addNumber, Array.from({ length: count }, (_, i) => ({ value: first + i, label: String(first + i) })));
  }
  fillNumbers();
  const add = button('Add item', () => void changeItems(setup => addSetupItem(setup, {
    kind: addKind.value as SetupItem['kind'], bank: addBank.value as Bank, number: Number(addNumber.value),
  }, page.view()?.memory), 'Item added.'));
  items.body.append(h('p', { class: 'row' }, addKind, addBank, addNumber, add),
    h('p', { class: 'hint' }, 'Drag or use arrows to reorder setup items. The first Instrument is the Lead.'),
    slots);
  page.frame.body.append(items.element);

  const splits = h('p', { class: 'hint' });
  const keyboard = createSplitKeyboard((handle, note) =>
    page.edit(draft => updateSetupParameter(draft, handle === 'lower' ? 'P1' : 'P2', note)));

  function addField(body: HTMLElement, id: string): void {
    const descriptor = findDescriptor(SETUP_DESCRIPTORS, id);
    const onChange = (value: number): void => page.edit(draft => updateSetupParameter(draft, id, value));
    const isSplit = id === 'P1' || id === 'P2';
    const format = /^P1[0-4]$/.test(id) ? (v: number) => v === 0 ? 'Physical' : 'Fixed' : undefined;
    const field = isSplit
      ? noteField(`setup-${id}`, id === 'P1' ? 'Lower split point' : 'Upper split point',
        descriptor.transform.range.min, descriptor.transform.range.max, onChange)
      : id === 'P26' ? tempoField(descriptor, 'setup', onChange)
      : paramField(descriptor, 'setup', onChange, { format, slider: !isSplit });
    fields.set(id, field);
    body.append(field.element);
  }

  for (const spec of MODULES) {
    const isSplits = spec.title === 'Keyboard splits';
    const module = createModule(spec.title, isSplits ? 'full' : undefined);
    if (isSplits) module.body.append(keyboard.element);
    for (const id of spec.ids) addField(module.body, id);
    if (isSplits) module.body.append(splits);
    if (spec.section) {
      module.body.append(h('h3', {}, spec.section.title));
      for (const id of spec.section.ids) addField(module.body, id);
    }
    if (spec.title === 'Arpeggiator') {
      module.body.append(h('p', { class: 'row' }, button('Preview arpeggio', () => {
        const view = page.view();
        if (view) openArpPreview(view.draft, view.memory);
      })));
    }
    page.frame.body.append(module.element);
  }

  // Item changes use current stored items while preserving only parameter edits made in this draft.
  async function move(from: number, to: number): Promise<void> {
    const focused = document.activeElement?.getAttribute('aria-label') ?? null;
    await changeItems(setup => ({ setup: moveSetupItem(setup, from, to), errors: [] }), 'Items reordered.');
    // The list is rebuilt, so return focus to the same button on the moved item.
    if (focused) slots.querySelector<HTMLButtonElement>(`[aria-label="${focused}"]`)?.focus();
  }

  async function changeItems(change: (setup: Setup) => ReturnType<typeof addSetupItem>, done: string): Promise<void> {
    const view = page.view();
    if (!view) return;
    const stored = view.memory.setups.find(setup => setup.number === number);
    if (!stored) return;
    const result = change(stored);
    if (result.errors.length) return page.report(result.errors.map(e => e.message).join('; '), 'danger');
    if (result.setup === stored) return;
    const params = { ...result.setup.params };
    for (const key of Object.keys(view.draft.params) as (keyof Setup['params'])[]) {
      if (view.draft.params[key] !== view.original.params[key]) params[key] = view.draft.params[key];
    }
    const key = `setup:${number}`;
    if (!await ctx.controller.saveSetup(result.setup)) {
      return page.report(ctx.controller.snapshot.error ?? 'Save failed or was blocked.', 'danger');
    }
    page.drafts.unregister(key);
    page.drafts.register(key, `Setup ${result.setup.number}`, result.setup);
    page.drafts.update(key, { ...result.setup, params });
    page.report(savedText(ctx.controller.snapshot, done));
  }

  async function onSave(): Promise<void> {
    const view = page.view();
    if (!view) return;
    const stored = view.memory.setups.find(setup => setup.number === number);
    if (!stored) return;
    const setup = { ...view.draft, items: stored.items };
    if (!await ctx.controller.saveSetup(setup)) {
      return page.report(ctx.controller.snapshot.error ?? 'Save failed or was blocked.', 'danger');
    }
    page.drafts.commit(`setup:${setup.number}`, setup);
    page.report(savedText(ctx.controller.snapshot, 'Setup saved.'));
  }

  async function onSaveNew(): Promise<void> {
    const view = page.view();
    if (!view) return;
    const target = firstUnreferencedSetup(view.memory, number);
    if (target === null) return page.report('No unused Setup number is available.', 'danger');
    const targetKey = `setup:${target}`;
    const targetDraftWarning = page.drafts.isDirty(targetKey)
      ? ` Any unsaved edits to Setup ${target} will be lost.` : '';
    if (!await ctx.confirm({
      title: 'Save as a new Setup?',
      text: `This overwrites unused Setup ${target}.${targetDraftWarning}`,
      ok: `Save to ${target}`,
    })) return;
    const sourceKey = `setup:${number}`;
    const setup = { ...view.draft, number: target };
    if (!await ctx.controller.saveSetup(setup)) {
      return page.report(ctx.controller.snapshot.error ?? 'Setup save failed or was blocked.', 'danger');
    }
    page.drafts.unregister(sourceKey);
    page.drafts.unregister(targetKey);
    number = target;
    picker.value = String(target);
    page.report(savedText(ctx.controller.snapshot, `Saved as Setup ${target}.`));
  }

  const syncBrowser = (): void => {
    browseButton.disabled = memoryView(ctx.controller.snapshot.raw).memory === null;
  };
  ctx.controller.onChange(() => { syncBrowser(); page.refresh(); });
  page.refresh();
  syncBrowser();
  return { element: page.frame.element, isDirty: page.isDirty, clearDrafts: page.clearDrafts, hidden: () => browser.close() };
}
