import type { Bank, MidiList } from '../../model/models';
import { findDescriptor } from '../../schema/descriptor';
import { LIST_DESCRIPTORS } from '../../schema/master-list';
import { button, createModule, h, selectBox } from '../components/dom';
import { selectField, sliderField } from '../components/fields';
import { CHANNEL_1_STATUS_BYTES, channel1StatusLabel, formatHexByte, midiListDraftKey,
  midiListParameterErrors, midiListRecallPreview, parseHexByte, updateMidiListParameter } from '../midi-list-editor';
import { firstUnreferencedList } from '../list-editor';
import { changedParameterLabels } from '../history-labels';
import { savedText } from './context';
import type { Page, PageContext } from './context';
import { createRecordPage } from './record-page';

export function createMidiListsPage(ctx: PageContext, actions?: HTMLElement): Page & {
  selectRecord(bank: Bank, number: number): void;
} {
  let bank: Bank = 'main';
  let number = 90;
  let selected = 0;
  const bankSelect = selectBox('MIDI list bank', [{ value: 'main', label: 'Main bank' }, { value: 'aux', label: 'Aux bank' }],
    value => { bank = value as Bank; page.report(''); });
  const numberSelect = selectBox('MIDI list number', Array.from({ length: 10 }, (_, i) => ({ value: 90 + i, label: `List ${90 + i}` })),
    value => { number = Number(value); page.report(''); });

  const page = createRecordPage<MidiList>(ctx, {
    title: 'MIDI List',
    heading: 'h2',
    key: () => midiListDraftKey(bank, number),
    label: () => `MIDI list ${bank === 'main' ? 'Main' : 'Aux'} ${number}`,
    read: memory => {
      const list = memory.lists.find(l => l.bank === bank && l.number === number);
      return list?.kind === 'midi' ? list : null;
    },
    unavailable: () => 'This slot holds an arpeggiator note list. In an offline image, use "Create empty MIDI list in this slot" to replace it, or set List type to Arp Note List to edit it.',
    errors: draft => midiListParameterErrors(draft),
    record: () => ({ kind: 'list', number, bank }),
    ...(actions ? { actions } : {}),
    create: {
      label: 'Create empty MIDI list in this slot',
      run: () => ctx.controller.saveMidiList({ bank, number, kind: 'midi',
        params: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`P${i + 1}`, 0])) as MidiList['params'] }),
    },
    history: {
      target: () => `List | MIDI ${bank === 'aux' ? 'Aux' : 'Main'} ${number}`,
      changes: (before, after) => changedParameterLabels(before.params, after.params, LIST_DESCRIPTORS),
    },
    render(view) {
      count.set(view.draft.params.P1);
      modifier.set(view.draft.params.P2);
      count.setDisabled(view.busy);
      modifier.setDisabled(view.busy);
      inputs.forEach((input, i) => {
        const byte = view.draft.params[`P${i + 3}` as keyof MidiList['params']];
        const hint = channel1StatusLabel(byte);
        input.value = formatHexByte(byte);
        input.disabled = view.busy;
        input.title = hint ?? '';
        hints[i].textContent = hint ?? '';
        rows[i].dataset.active = String(i < view.draft.params.P1);
      });
      for (const helper of helpers) helper.disabled = view.busy;
      const preview = midiListParameterErrors(view.draft).length ? '' : midiListRecallPreview(view.draft).hexStream;
      stream.textContent = preview || 'Nothing is sent.';
      saveNew.disabled = !view.writable || midiListParameterErrors(view.draft).length > 0;
      save.disabled = !view.writable || !view.dirty || midiListParameterErrors(view.draft).length > 0;
    },
  });

  const saveNew = button('Save as new list number', () => void onSaveNew());
  const save = button('Save MIDI list', () => void onSave(), 'primary');
  page.actions.append(bankSelect, numberSelect, saveNew, page.reload, page.discard, save);

  const set = (id: string, value: number): void => page.edit(draft => updateMidiListParameter(draft, id, value));
  const settings = createModule('List settings');
  const count = sliderField('list-P1', findDescriptor(LIST_DESCRIPTORS, 'P1').label, 0, 28, v => set('P1', v));
  const modifier = selectField('list-P2', findDescriptor(LIST_DESCRIPTORS, 'P2').label,
    Array.from({ length: 17 }, (_, i) => ({ value: i, label: i ? `Channel ${i}` : 'None' })), v => set('P2', v));
  const stream = h('output', { class: 'stream' });
  settings.body.append(count.element, modifier.element, h('h3', {}, 'Sent when a Setup selects this list'), stream);

  const bytes = createModule('Message bytes');
  const helpers = CHANNEL_1_STATUS_BYTES.map(entry =>
    button(`${entry.label} (${entry.hex})`, () => set(`P${selected + 3}`, entry.byte)));
  const hints: HTMLSpanElement[] = [];
  const inputs = Array.from({ length: 28 }, (_, i) => {
    const input = h('input', { type: 'text', class: 'input', maxlength: '4', 'aria-label': `Message byte ${i + 1}` });
    input.addEventListener('focus', () => { selected = i; });
    input.addEventListener('change', () => page.edit(draft =>
      updateMidiListParameter(draft, `P${i + 3}`, parseHexByte(input.value))));
    hints.push(h('span', { class: 'byte-hint' }));
    return input;
  });
  const rows = inputs.map((input, i) => h('tr', {},
    h('th', { scope: 'row' }, String(i + 1)),
    h('td', {}, h('span', { class: 'row' }, input, hints[i]))));
  bytes.body.append(
    h('p', { class: 'hint' }, 'A helper button writes its status byte into the last focused box. Dashed boxes are past the byte count and are not sent.'),
    h('p', { class: 'row' }, ...helpers),
    h('section', { class: 'byte-scroll' }, h('table', { class: 'byte-table' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'byte'), h('th', { scope: 'col' }, 'value'))),
      h('tbody', {}, ...rows))));
  page.frame.body.append(settings.element, bytes.element);

  async function onSave(): Promise<void> {
    const view = page.view();
    if (!view) return;
    const key = midiListDraftKey(view.draft.bank, view.draft.number);
    if (!await ctx.controller.saveMidiList(view.draft)) {
      return page.report(ctx.controller.snapshot.error ?? 'MIDI list save failed or was blocked.', 'danger');
    }
    page.drafts.commit(key, view.draft);
    ctx.controller.syncDraftHistory();
    page.report(savedText(ctx.controller.snapshot, 'MIDI list saved.'));
  }

  async function onSaveNew(): Promise<void> {
    const view = page.view();
    if (!view) return;
    const target = firstUnreferencedList(view.memory, bank, number, 'midi');
    if (target === null) return page.report('No unused MIDI list number is available in this bank.', 'danger');
    const targetKey = midiListDraftKey(bank, target);
    const targetDraftWarning = page.drafts.isDirty(targetKey)
      ? ` Any unsaved edits to MIDI list ${target} will be lost.` : '';
    if (!await ctx.confirm({
      title: 'Save as a new MIDI list?',
      text: `This overwrites unused MIDI list ${target} in the ${bank === 'main' ? 'Main' : 'Aux'} bank.${targetDraftWarning}`,
      ok: `Save to ${target}`,
    })) return;
    const sourceKey = midiListDraftKey(bank, number);
    const list = { ...view.draft, number: target };
    if (!await ctx.controller.saveMidiList(list)) {
      return page.report(ctx.controller.snapshot.error ?? 'MIDI list save failed or was blocked.', 'danger');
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
      bank = nextBank;
      number = nextNumber;
      bankSelect.value = bank;
      numberSelect.value = String(number);
      page.report('');
    },
  };
}
