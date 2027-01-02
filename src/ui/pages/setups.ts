import type { Bank, DeviceMemory, Setup, SetupItem } from '../../model/models';
import { findDescriptor } from '../../schema/descriptor';
import { SETUP_DESCRIPTORS } from '../../schema/setup';
import { createBrowserDialog } from '../components/browser-dialog';
import { button, createModule, h, selectBox, setChoices } from '../components/dom';
import { noteField, paramField, tempoField } from '../components/fields';
import type { Field } from '../components/fields';
import { noteName } from '../components/labels';
import { createSplitKeyboard } from '../components/split-keyboard';
import { openArpPreview } from '../piano-roll/dialogs';
import { draftValuesEqual } from '../drafts';
import { changedParameterLabels } from '../history-labels';
import { addSetupItem, buildSetupSlotViews, deleteSetupItem, setupParameterErrors,
  firstUnreferencedSetup, HELD_INDEX, placeHeldItem, placeSetupItem, removeHeldItem, replaceSetupItem,
  splitPreview, updateSetupParameter, withoutHeld } from '../setup-editor';
import type { SetupDraft } from '../setup-editor';
import { createDragGroup, moveButtons } from '../components/reorder';
import { memoryView, savedText } from './context';
import { buildInstrumentsBrowserRows, buildListsBrowserRows, buildSetupsBrowserRows,
  INSTRUMENTS_BROWSER_COLUMNS, INSTRUMENTS_BROWSER_WIDTHS, LISTS_BROWSER_COLUMNS, LISTS_BROWSER_WIDTHS,
  SETUPS_BROWSER_COLUMNS, SETUPS_BROWSER_WIDTHS } from '../browsers';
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

  const page = createRecordPage<SetupDraft>(ctx, {
    title: 'Setups',
    key: () => `setup:${number}`,
    label: () => `Setup ${number}`,
    read: memory => memory.setups.find(s => s.number === number) ?? null,
    unavailable: () => 'This Setup is unavailable.',
    errors: (draft, memory) => setupParameterErrors(draft, memory),
    record: () => ({ kind: 'setup', number }),
    history: {
      target: () => `Setup | Setup ${number}`,
      changes: (before, after) => [
        ...changedParameterLabels(before.params, after.params, SETUP_DESCRIPTORS),
        ...(draftValuesEqual(before.items, after.items) ? [] : ['Items']),
        ...(draftValuesEqual(before.held, after.held) ? [] : ['Holding slot']),
      ],
    },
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
      const rows = buildSetupSlotViews(view.draft, view.memory)
        .map(slot => itemRow(slot.index, slot.item, view, slot.lead, slot.conflict));
      if (view.draft.held) rows.push(itemRow(HELD_INDEX, view.draft.held, view, false, false));
      slots.replaceChildren(...rows);
      holding.hidden = !view.draft.held;
      instrumentsButton.disabled = view.busy;
      listsButton.disabled = view.busy;
      add.disabled = view.busy;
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

  // Which slot a browser pick replaces; null adds it to the first empty slot.
  let target: number | null = null;
  const dragRow = createDragGroup((from, to) => move(from, to));
  const itemPicker = (kind: SetupItem['kind'], title: string): ReturnType<typeof createBrowserDialog> => {
    const instrument = kind === 'instrument';
    const dialog = createBrowserDialog(title, instrument ? INSTRUMENTS_BROWSER_COLUMNS : LISTS_BROWSER_COLUMNS, {
      widths: instrument ? INSTRUMENTS_BROWSER_WIDTHS : LISTS_BROWSER_WIDTHS,
      fixedColumns: 2,
      selectLabel: row => `Pick ${instrument ? 'Instrument' : row[2]} ${row[1]} ${row[0]}`,
      onSelect: row => {
        dialog.close();
        pick({ kind, bank: row[1] === 'Main' ? 'main' : 'aux', number: Number(row[0]) });
      },
    });
    page.frame.element.append(dialog.element);
    return dialog;
  };
  const instrumentPicker = itemPicker('instrument', 'Pick an Instrument');
  const listPicker = itemPicker('list', 'Pick a MIDI or Arp list');
  function browseItems(kind: SetupItem['kind'], slot: number | null): void {
    const view = page.view();
    if (!view || view.busy) return;
    target = slot;
    if (kind === 'instrument') instrumentPicker.open(buildInstrumentsBrowserRows(view.memory));
    else listPicker.open(buildListsBrowserRows(view.memory));
  }
  const instrumentsButton = button('Instruments browser', () => browseItems('instrument', null));
  const listsButton = button('Lists browser', () => browseItems('list', null));

  function pick(item: SetupItem): void {
    const view = page.view();
    if (!view || view.busy) return;
    const slot = target;
    const result = slot === null ? placeSetupItem(view.draft, item) : replaceSetupItem(view.draft, slot, item);
    if (result.error) return page.report(result.error, 'danger');
    if (result.setup === view.draft) return;
    page.edit(() => result.setup);
    const held = result.setup.held && result.setup.held !== view.draft.held && slot === null;
    page.report(held
      ? 'All eight slots are full. The item is held below slot 8; move it into a slot or it is discarded on save.'
      : `${slot === null ? 'Item added' : 'Item replaced'}. Choose Save Setup to keep the change.`,
    held ? 'warning' : 'success');
  }

  function itemName(item: SetupItem, memory: DeviceMemory): string {
    const list = item.kind === 'list'
      ? memory.lists.find(l => l.bank === item.bank && l.number === item.number) : null;
    const kind = item.kind === 'instrument' ? 'Instrument' : list?.kind === 'arp' ? 'Arp note list' : 'MIDI list';
    return `${kind} ${bankName(item.bank)} ${item.number}`;
  }

  function itemRow(index: number, item: SetupItem | null, view: { busy: boolean; memory: DeviceMemory },
    lead: boolean, conflict: boolean): HTMLLIElement {
    const held = index === HELD_INDEX;
    const name = item ? itemName(item, view.memory) : 'Empty';
    const label = h('span', { class: 'slot-name', title: item ? `${name} (double-click to replace)` : name }, name);
    const row = h('li', { class: 'slot', 'data-state': item ? 'filled' : 'empty' },
      h('span', { class: 'slot-index' }, held ? '+' : String(index + 1)), label,
      h('span', { class: 'row' },
        ...(held ? [h('span', { class: 'badge', 'data-tone': 'warning' }, 'Holding')] : []),
        ...(lead ? [h('span', { class: 'badge' }, 'Lead')] : []),
        ...(conflict ? [h('span', { class: 'badge', 'data-tone': 'warning' }, 'Shared channel')] : [])));
    if (held) row.classList.add('slot-held');
    row.draggable = !view.busy && item !== null;
    dragRow(row, index);
    if (!item) return row;
    label.tabIndex = 0;
    label.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      browseItems(item.kind, index);
    });
    row.addEventListener('dblclick', event => {
      if (!(event.target as Element).closest('button')) browseItems(item.kind, index);
    });
    const actions = h('span', { class: 'row' });
    const [up, down] = moveButtons(name, step => {
      if (!held) return move(index, index + step);
      // From holding, up takes the last empty slot, or swaps with slot 8 when all are full.
      const empty = page.view()?.draft.items.lastIndexOf(null) ?? -1;
      move(HELD_INDEX, empty >= 0 ? empty : HELD_INDEX - 1);
    });
    up.disabled = view.busy || index === 0;
    down.disabled = view.busy || held || index === HELD_INDEX - 1;
    const remove = button('Remove', () => {
      if (held) {
        page.edit(removeHeldItem);
        return page.report('Held item removed.');
      }
      changeItems(setup => deleteSetupItem(setup, item, { ...view.memory, setups: [setup] }), 'Item removed.');
    }, 'danger');
    remove.setAttribute('aria-label', `Remove ${name}`);
    remove.disabled = view.busy;
    actions.append(up, down, remove);
    row.append(actions);
    return row;
  }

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
  const add = button('Add item', () => changeItems(setup => {
    const item: SetupItem = {
      kind: addKind.value as SetupItem['kind'], bank: addBank.value as Bank, number: Number(addNumber.value),
    };
    return addSetupItem(setup, item, page.view()?.memory);
  }, 'Item added.'));
  const holding = h('p', { class: 'message', 'data-tone': 'warning' },
    'The row below slot 8 has no slot. Drag it or use its arrow to move it into a slot, or it is discarded on save.');
  holding.hidden = true;
  items.body.append(h('p', { class: 'row' }, addKind, addBank, addNumber, add, instrumentsButton, listsButton),
    h('p', { class: 'hint' }, 'Drag or use arrows to reorder setup items. Double-click an item to replace it. The first Instrument is the Lead.'),
    slots, holding);
  page.frame.body.append(items.element);

  const splits = h('p', { class: 'hint' });
  const keyboard = createSplitKeyboard((handle, note) => {
    const gesture = keyboard.gesture();
    page.edit(draft => updateSetupParameter(draft, handle === 'lower' ? 'P1' : 'P2', note),
      gesture === undefined ? undefined : `split:${number}:${handle}:${gesture}`);
  });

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

  // Item changes are draft edits, like parameters; Save Setup writes both.
  function move(from: number, to: number): void {
    const focused = document.activeElement?.getAttribute('aria-label') ?? null;
    if (from === HELD_INDEX) {
      changeItems(setup => ({ setup: placeHeldItem(setup, to), errors: [] }), 'Items reordered.');
    } else if (to === HELD_INDEX) {
      // Dragging a slot onto the holding row swaps the two.
      changeItems(setup => ({ setup: placeHeldItem(setup, from), errors: [] }), 'Items reordered.');
    } else {
      changeItems(setup => ({ setup: moveSetupItem(setup, from, to), errors: [] }), 'Items reordered.');
    }
    // The list is rebuilt, so return focus to the same button on the moved item.
    if (focused) slots.querySelector<HTMLButtonElement>(`[aria-label="${focused}"]`)?.focus();
  }

  function changeItems(change: (setup: SetupDraft) => {
    setup: SetupDraft; errors: ReturnType<typeof addSetupItem>['errors'];
  }, done: string): void {
    const view = page.view();
    if (!view || view.busy) return;
    const result = change(view.draft);
    if (result.errors.length) return page.report(result.errors.map(e => e.message).join('; '), 'danger');
    if (result.setup === view.draft) return;
    page.edit(() => result.setup);
    page.report(`${done} Choose Save Setup to keep the change.`);
  }

  async function onSave(): Promise<void> {
    const view = page.view();
    if (!view) return;
    const stored = view.memory.setups.find(setup => setup.number === number);
    if (!stored) return;
    // Items untouched in this draft keep the stored copy, which may be newer than the draft.
    const items = draftValuesEqual(view.draft.items, view.original.items) ? stored.items : view.draft.items;
    const setup = withoutHeld({ ...view.draft, items });
    if (!await ctx.controller.saveSetup(setup)) {
      return page.report(ctx.controller.snapshot.error ?? 'Save failed or was blocked.', 'danger');
    }
    page.drafts.commit(`setup:${setup.number}`, setup);
    ctx.controller.syncDraftHistory();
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
    const setup = withoutHeld({ ...view.draft, number: target });
    if (!await ctx.controller.saveSetup(setup)) {
      return page.report(ctx.controller.snapshot.error ?? 'Setup save failed or was blocked.', 'danger');
    }
    page.drafts.unregister(sourceKey);
    page.drafts.unregister(targetKey);
    number = target;
    picker.value = String(target);
    ctx.controller.syncDraftHistory();
    page.report(savedText(ctx.controller.snapshot, `Saved as Setup ${target}.`));
  }

  const syncBrowser = (): void => {
    browseButton.disabled = memoryView(ctx.controller.snapshot.raw).memory === null;
  };
  ctx.controller.onChange(() => { syncBrowser(); page.refresh(); });
  page.refresh();
  syncBrowser();
  return { element: page.frame.element, isDirty: page.isDirty, clearDrafts: page.clearDrafts, hidden: () => { browser.close(); instrumentPicker.close(); listPicker.close(); } };
}
