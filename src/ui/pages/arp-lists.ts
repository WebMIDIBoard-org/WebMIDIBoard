import type { ArpNoteList, Bank } from '../../model/models';
import { ARP_NOTE_MAX, ARP_NOTE_MIN, arpListDraftKey, arpListParameterErrors,
  arpListRecallPreview, isPlayableArpNote } from '../arp-list-editor';
import { firstUnreferencedList } from '../list-editor';
import { button, createModule, h, selectBox } from '../components/dom';
import { sliderField } from '../components/fields';
import { noteName } from '../components/labels';
import { closeModal, openModal } from '../components/dialog';
import { createPianoRoll } from '../piano-roll/piano-roll';
import { insertArpNote, readArpSlots, toggleArpNote, writeArpSlots } from './arp-slots';
import type { ArpSlot } from './arp-slots';
import { savedText } from './context';
import type { Page, PageContext } from './context';
import { createRecordPage } from './record-page';

export function createArpListsPage(ctx: PageContext, actions?: HTMLElement): Page & {
  selectRecord(bank: Bank, number: number): void;
} {
  let bank: Bank = 'main';
  let number = 90;
  // The roll may still hold a delayed removal or an open velocity box for the list being left.
  const bankSelect = selectBox('Arp list bank', [{ value: 'main', label: 'Main bank' }, { value: 'aux', label: 'Aux bank' }],
    value => { roll.finish(); bank = value as Bank; page.report(''); });
  const numberSelect = selectBox('Arp list number', Array.from({ length: 10 }, (_, i) => ({ value: 90 + i, label: `List ${90 + i}` })),
    value => { roll.finish(); number = Number(value); page.report(''); });

  const page = createRecordPage<ArpNoteList>(ctx, {
    title: 'Arp Note List',
    heading: 'h2',
    key: () => arpListDraftKey(bank, number),
    label: () => `Arp note list ${bank === 'main' ? 'Main' : 'Aux'} ${number}`,
    read: memory => {
      const list = memory.lists.find(l => l.bank === bank && l.number === number);
      return list?.kind === 'arp' ? list : null;
    },
    unavailable: () => 'This slot holds a MIDI list. In an offline image, use "Create empty note list in this slot" to replace it, or choose another list number.',
    errors: draft => arpListParameterErrors(draft),
    record: () => ({ kind: 'list', number, bank }),
    ...(actions ? { actions } : {}),
    create: {
      label: 'Create empty note list in this slot',
      run: () => {
        const params: Record<string, number> = { P1: 0, P2: 99, P19: 0 };
        for (let i = 3; i <= 18; i++) params[`P${i}`] = 0;
        for (let i = 20; i <= 27; i++) params[`P${i}.high`] = params[`P${i}.low`] = 0;
        return ctx.controller.saveArpList({ bank, number, kind: 'arp', params: params as ArpNoteList['params'] });
      },
    },
    history: {
      target: () => `List | Arp ${bank === 'aux' ? 'Aux' : 'Main'} ${number}`,
      changes: (before, after) => {
        const keys = Object.keys(after.params) as (keyof ArpNoteList['params'])[];
        const changed = keys.filter(key => before.params[key] !== after.params[key]);
        return [
          ...(changed.some(key => key !== 'P19') ? ['Notes'] : []),
          ...(changed.includes('P19') ? ['Most recent velocity'] : []),
        ];
      },
    },
    render(view) {
      const slots = readArpSlots(view.draft);
      rows.forEach((row, i) => {
        const slot = slots[i];
        row.note.value = String(slot?.note ?? 0);
        row.note.disabled = view.busy || i > slots.length;
        row.velocity.set(slot?.velocity ?? 0);
        row.velocity.setDisabled(view.busy || !slot);
      });
      recall.textContent = arpListParameterErrors(view.draft).length ? '' : arpListRecallPreview(view.draft).text;
      recent.set(view.draft.params.P19);
      recent.setDisabled(view.busy);
      open.disabled = view.busy;
      clear.disabled = view.busy || slots.length === 0;
      saveNew.disabled = !view.writable || arpListParameterErrors(view.draft).length > 0;
      const notes = slots.map((slot, time) => ({ pitch: slot.note, time, velocity: slot.velocity }))
        .filter(n => isPlayableArpNote(n.pitch));
      roll.setNotes(notes);
      roll.element.toggleAttribute('inert', view.busy);
      // Centre once per list, and only when the roll is on screen.
      const shownList = `${ctx.controller.snapshot.workspaceId}:${bank}:${number}`;
      if (shownList !== centred && roll.element.clientHeight) {
        centred = shownList;
        roll.centre();
      }
      save.disabled = !view.writable || !view.dirty || arpListParameterErrors(view.draft).length > 0;
    },
  });

  const saveNew = button('Save as new list number', () => { roll.finish(); void onSaveNew(); });
  const save = button('Save note list', () => { roll.finish(); void onSave(); }, 'primary');
  page.actions.append(bankSelect, numberSelect, saveNew, page.reload, page.discard, save);
  let centred = '';

  const change = (next: (slots: ArpSlot[]) => ArpSlot[]): void =>
    page.edit(draft => writeArpSlots(draft, next(readArpSlots(draft))));
  const roll = createPianoRoll({
    label: 'Note list entry',
    columns: 16,
    numbered: true,
    onToggle: (pitch, time) => change(slots => toggleArpNote(slots, pitch, time)),
    onInsert: (pitch, time) => change(slots => insertArpNote(slots, pitch, time)),
    onRemoveLast: () => change(slots => slots.slice(0, -1)),
    onVelocity: (time, velocity) => change(slots => slots.map((s, j) => j === time ? { ...s, velocity } : s)),
  });

  const notes = createModule('Arp note sequence', 'full');
  const open = button('Edit note slots', () => { roll.finish(); openModal(slotDialog); });
  const clear = button('Clear all notes', () => void (async () => {
    roll.finish();
    if (await ctx.confirm({ title: 'Clear all notes?', text: 'The list is emptied in your draft. The unit is unchanged until you save.', ok: 'Clear notes' })) change(() => []);
  })(), 'danger');
  notes.body.append(
    h('p', { class: 'hint' }, 'Click on the grid to add a note, click it again to edit velocity, and double-click it to delete. Keyboard: up and down choose a pitch, Enter adds it, Backspace removes the last note, left and right pick a note and V sets its velocity.'),
    roll.element,
    h('p', { class: 'row' }, open, clear));
  const slotRows = h('section', { class: 'module-body' }, h('h2', { id: 'arp-slot-title' }, 'Edit note slots'));
  const slotDialog = h('dialog', { class: 'dialog', id: 'arp-slot-dialog', 'data-size': 'wide', 'aria-labelledby': 'arp-slot-title' }, slotRows);
  const choices = [{ value: 0, label: 'Empty' }, ...Array.from({ length: ARP_NOTE_MAX - ARP_NOTE_MIN + 1 },
    (_, i) => ({ value: ARP_NOTE_MIN + i, label: noteName(ARP_NOTE_MIN + i) }))];
  const rows = Array.from({ length: 16 }, (_, i) => {
    const note = selectBox(`Note ${i + 1}`, choices, value => change(slots => {
      const pitch = Number(value);
      if (pitch === 0) return slots.filter((_, j) => j !== i);
      return i < slots.length ? slots.map((s, j) => j === i ? { ...s, note: pitch } : s) : [...slots, { note: pitch, velocity: 9 }];
    }));
    const velocity = sliderField(`arp-velocity-${i + 1}`, `Note ${i + 1} velocity`, 0, 15,
      value => change(slots => slots.map((s, j) => j === i ? { ...s, velocity: value } : s)));
    slotRows.append(h('section', { class: 'note-row' }, h('span', { class: 'slot-index' }, String(i + 1)), note, velocity.element));
    return { note, velocity };
  });

  slotRows.append(h('form', { method: 'dialog', class: 'row' },
    h('button', { class: 'button', value: 'close', 'data-variant': 'primary' }, 'Done')));

  const settings = createModule('List settings');
  const recent = sliderField('arp-P19', 'Most recent velocity', 0, 255,
    value => page.edit(draft => ({ ...draft, params: { ...draft.params, P19: value } })));
  const recall = h('p', { class: 'stream' });
  settings.body.append(recent.element, recall);
  page.frame.body.append(notes.element, settings.element);
  page.frame.element.append(slotDialog);

  async function onSave(): Promise<void> {
    const view = page.view();
    if (!view) return;
    const key = arpListDraftKey(view.draft.bank, view.draft.number);
    if (!await ctx.controller.saveArpList(view.draft)) {
      return page.report(ctx.controller.snapshot.error ?? 'Note list save failed or was blocked.', 'danger');
    }
    page.drafts.commit(key, view.draft);
    ctx.controller.syncDraftHistory();
    page.report(savedText(ctx.controller.snapshot, 'Note list saved.'));
  }

  async function onSaveNew(): Promise<void> {
    const view = page.view();
    if (!view) return;
    const target = firstUnreferencedList(view.memory, bank, number, 'arp');
    if (target === null) return page.report('No unused Arp note list number is available in this bank.', 'danger');
    const targetKey = arpListDraftKey(bank, target);
    const targetDraftWarning = page.drafts.isDirty(targetKey)
      ? ` Any unsaved edits to Arp note list ${target} will be lost.` : '';
    if (!await ctx.confirm({
      title: 'Save as a new Arp note list?',
      text: `This overwrites unused Arp note list ${target} in the ${bank === 'main' ? 'Main' : 'Aux'} bank.${targetDraftWarning}`,
      ok: `Save to ${target}`,
    })) return;
    const sourceKey = arpListDraftKey(bank, number);
    const list = { ...view.draft, number: target };
    if (!await ctx.controller.saveArpList(list)) {
      return page.report(ctx.controller.snapshot.error ?? 'Note list save failed or was blocked.', 'danger');
    }
    page.drafts.unregister(sourceKey);
    page.drafts.unregister(targetKey);
    number = target;
    numberSelect.value = String(target);
    ctx.controller.syncDraftHistory();
    page.report(savedText(ctx.controller.snapshot, `Saved as List ${bank === 'main' ? 'Main' : 'Aux'} ${target}.`));
  }

  ctx.controller.onChange(page.refresh);
  page.refresh();
  return {
    element: page.frame.element,
    isDirty: page.isDirty,
    clearDrafts: page.clearDrafts,
    selectRecord(nextBank, nextNumber) {
      roll.finish();
      bank = nextBank;
      number = nextNumber;
      bankSelect.value = bank;
      numberSelect.value = String(number);
      page.report('');
    },
    shown: () => roll.centre(),
    hidden: () => { roll.finish(); closeModal(slotDialog); },
  };
}
