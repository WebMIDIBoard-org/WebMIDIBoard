import type { Bank, Instrument } from '../../model/models';
import { findDescriptor } from '../../schema/descriptor';
import { INSTRUMENT_DESCRIPTORS } from '../../schema/instrument-b';
import { createBrowserDialog } from '../components/browser-dialog';
import { button, createModule, selectBox } from '../components/dom';
import { paramField } from '../components/fields';
import type { Field } from '../components/fields';
import { INSTRUMENT_LABELS } from '../components/labels';
import { affectedInstrumentSetups, buildInstrumentPickerOptions, firstUnreferencedInstrument,
  instrumentDraftKey, instrumentParameterErrors, updateInstrumentParameter } from '../instrument-editor';
import { changedParameterLabels } from '../history-labels';
import { memoryView, savedText } from './context';
import { buildInstrumentsBrowserRows, INSTRUMENTS_BROWSER_COLUMNS,
  INSTRUMENTS_BROWSER_WIDTHS } from '../browsers';
import type { Page, PageContext } from './context';
import { createRecordPage } from './record-page';

const range = (first: number, count: number): string[] => Array.from({ length: count }, (_, i) => `P${first + i}`);

const MODULES: readonly { title: string; ids: readonly string[] }[] = [
  { title: 'Channel and program', ids: range(1, 6) },
  { title: 'Regions and velocity', ids: ['P7', 'P8', 'P9', 'P10', 'P45', 'P47', 'P48'] },
  { title: 'Pressure', ids: ['P11', 'P12', 'P46'] },
  { title: 'Wheels', ids: ['P13', 'P14', 'P43', 'P15', 'P16', 'P44'] },
  { title: 'Sliders and control pedals', ids: range(17, 4) },
  { title: 'Button 1', ids: range(21, 4) },
  { title: 'Button 2', ids: range(25, 4) },
  { title: 'Button 3', ids: range(29, 4) },
  { title: 'Button 4', ids: range(33, 4) },
  { title: 'Foot switch pedals', ids: range(37, 6) },
];

export function createInstrumentsPage(ctx: PageContext): Page {
  let bank: Bank = 'main';
  let number = 1;
  const fields = new Map<string, Field>();
  const name = (): string => `${bank === 'main' ? 'Main' : 'Aux'} ${number}`;

  const bankSelect = selectBox('Instrument bank', [{ value: 'main', label: 'Main bank' }, { value: 'aux', label: 'Aux bank' }],
    value => { bank = value as Bank; page.report(''); });
  const numberSelect = selectBox('Instrument number', buildInstrumentPickerOptions('main')
    .map(o => ({ value: o.value, label: `Instrument ${o.value}` })), value => { number = Number(value); page.report(''); });

  const page = createRecordPage<Instrument>(ctx, {
    title: 'Instruments',
    key: () => instrumentDraftKey(bank, number),
    label: () => `Instrument ${name()}`,
    read: memory => memory.instruments.find(i => i.bank === bank && i.number === number) ?? null,
    unavailable: () => 'This Instrument is unavailable.',
    errors: draft => instrumentParameterErrors(draft),
    record: () => ({ kind: 'instrument', number, bank }),
    history: {
      target: () => `Instrument | ${bank === 'aux' ? 'Aux Instrument' : 'Instrument'} ${number}`,
      changes: (before, after) => changedParameterLabels(before.params, after.params, INSTRUMENT_DESCRIPTORS),
    },
    render(view) {
      for (const [id, field] of fields) {
        field.set(view.draft.params[id as keyof Instrument['params']]);
        field.setDisabled(view.busy);
      }
      const valid = instrumentParameterErrors(view.draft).length === 0;
      saveNew.disabled = !view.writable || !valid;
      saveOver.disabled = !view.writable || !valid || !view.dirty;
    },
  });

  const saveNew = button('Save as new number', () => void onSaveNew());
  const saveOver = button('Save Instrument', () => void onSaveOver(), 'primary');
  const browser = createBrowserDialog('Instruments browser', INSTRUMENTS_BROWSER_COLUMNS, {
    widths: INSTRUMENTS_BROWSER_WIDTHS,
    fixedColumns: 2,
    selectLabel: row => `Select Instrument ${row[1]} ${row[0]}`,
    onSelect: row => {
      bank = row[1] === 'Main' ? 'main' : 'aux';
      number = Number(row[0]);
      bankSelect.value = bank;
      numberSelect.value = row[0]!;
      page.report('');
      browser.close();
    },
  });
  const browseButton = button('Instruments browser', () => {
    const { memory } = memoryView(ctx.controller.snapshot.raw);
    if (memory) browser.open(buildInstrumentsBrowserRows(memory));
  });
  page.frame.actions.append(bankSelect, numberSelect, browseButton, page.reload, page.discard, saveNew, saveOver);
  page.frame.element.append(browser.element);

  for (const spec of MODULES) {
    const module = createModule(spec.title);
    for (const id of spec.ids) {
      const field = paramField(findDescriptor(INSTRUMENT_DESCRIPTORS, id), 'instrument',
        value => page.edit(draft => updateInstrumentParameter(draft, id, value)), {
          labels: INSTRUMENT_LABELS[id],
          ...(id === 'P2' ? {
            formatInput: value => value === 0 ? 'None' : String(value),
            parseInput: value => {
              const normalized = value.trim();
              if (normalized.toLowerCase() === 'none') return 0;
              if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(normalized)) return null;
              const parsed = Number(normalized);
              return Number.isFinite(parsed) ? parsed : null;
            },
          } : {}),
        });
      fields.set(id, field);
      module.body.append(field.element);
    }
    page.frame.body.append(module.element);
  }

  async function onSaveNew(): Promise<void> {
    const view = page.view();
    if (!view) return;
    const target = firstUnreferencedInstrument(view.memory, bank, number);
    if (target === null) return page.report('No unused Instrument number is available in this bank.', 'danger');
    const targetKey = instrumentDraftKey(bank, target);
    const targetDraftWarning = page.drafts.isDirty(targetKey)
      ? ` Any unsaved edits to Instrument ${target} will be lost.` : '';
    if (!await ctx.confirm({
      title: 'Save as a new Instrument?',
      text: `This overwrites unused Instrument ${target} in the same bank.${targetDraftWarning}`,
      ok: `Save to ${target}`,
    })) return;
    const source = instrumentDraftKey(bank, number);
    const saved = { ...view.draft, number: target };
    if (!await ctx.controller.saveInstrument(saved)) {
      return page.report(ctx.controller.snapshot.error ?? 'Instrument save failed or was blocked.', 'danger');
    }
    page.drafts.unregister(source);
    page.drafts.unregister(instrumentDraftKey(bank, target));
    number = target;
    numberSelect.value = String(target);
    ctx.controller.syncDraftHistory();
    page.report(savedText(ctx.controller.snapshot, `Saved as ${name()}.`));
  }

  async function onSaveOver(): Promise<void> {
    const view = page.view();
    if (!view) return;
    const used = affectedInstrumentSetups(view.memory, bank, number);
    if (used.length && !await ctx.confirm({ title: 'Overwrite this Instrument?', text: `Setups ${used.join(', ')} will change.`, ok: 'Overwrite' })) return;
    const key = instrumentDraftKey(bank, number);
    if (!await ctx.controller.saveInstrument(view.draft)) {
      return page.report(ctx.controller.snapshot.error ?? 'Instrument save failed or was blocked.', 'danger');
    }
    page.drafts.commit(key, view.draft);
    ctx.controller.syncDraftHistory();
    page.report(savedText(ctx.controller.snapshot, 'Instrument saved.'));
  }

  const syncBrowser = (): void => {
    browseButton.disabled = memoryView(ctx.controller.snapshot.raw).memory === null;
  };
  ctx.controller.onChange(() => { syncBrowser(); page.refresh(); });
  page.refresh();
  syncBrowser();
  return { element: page.frame.element, isDirty: page.isDirty, clearDrafts: page.clearDrafts, hidden: () => browser.close() };
}
