// MIDI Lists and Arp Note Lists on one page (#120). Each type keeps its own panel,
// with its own list selection and drafts.
import { createBrowserDialog } from '../components/browser-dialog';
import { button, h } from '../components/dom';
import type { ListMode } from '../shell';
import { createArpListsPage } from './arp-lists';
import { memoryView } from './context';
import type { Page, PageContext } from './context';
import { buildListsBrowserRows, LISTS_BROWSER_COLUMNS,
  LISTS_BROWSER_WIDTHS } from '../browsers';
import { createMidiListsPage } from './midi-lists';

export interface ListsPage extends Page {
  mode(): ListMode;
  /** Switch list type. Unsaved edits to the type being left must be discarded first. */
  setMode(mode: ListMode): Promise<void>;
}

const MODES: readonly { mode: ListMode; label: string }[] = [
  { mode: 'midi', label: 'MIDI List' },
  { mode: 'arp', label: 'Arp Note List' },
];

export function createListsPage(ctx: PageContext): ListsPage {
  const midiActions = h('span', { class: 'row', role: 'group', 'aria-label': 'MIDI List actions' });
  const arpActions = h('span', { class: 'row', role: 'group', 'aria-label': 'Arp Note List actions' });
  const panels = {
    midi: createMidiListsPage(ctx, midiActions),
    arp: createArpListsPage(ctx, arpActions),
  };
  let mode: ListMode = 'midi';
  let switching = false;

  const radios = MODES.map(entry => {
    const radio = h('input', { type: 'radio', name: 'list-type', value: entry.mode });
    radio.addEventListener('change', () => void setMode(entry.mode));
    return radio;
  });
  const selector = h('fieldset', { class: 'segmented' }, h('legend', {}, 'List type'),
    ...MODES.map((entry, i) => h('label', {}, radios[i], h('span', {}, entry.label))));
  const browser = createBrowserDialog('Lists browser', LISTS_BROWSER_COLUMNS, {
    widths: LISTS_BROWSER_WIDTHS,
    fixedColumns: 2,
    selectLabel: row => `Select ${row[2]} ${row[1]} ${row[0]}`,
    onSelect: row => void selectList(row),
  });
  const browseButton = button('Lists browser', () => {
    const { memory } = memoryView(ctx.controller.snapshot.raw);
    if (memory) browser.open(buildListsBrowserRows(memory));
  });
  browseButton.disabled = memoryView(ctx.controller.snapshot.raw).memory === null;
  const actions = h('span', { class: 'row' }, browseButton, midiActions, arpActions);
  const element = h('section', { class: 'page' },
    h('header', { class: 'page-header' }, h('h1', {}, 'Lists'), actions),
    selector, panels.midi.element, panels.arp.element, browser.element);

  function show(): void {
    MODES.forEach((entry, i) => {
      radios[i].checked = entry.mode === mode;
      panels[entry.mode].element.hidden = entry.mode !== mode;
    });
    midiActions.hidden = mode !== 'midi';
    arpActions.hidden = mode !== 'arp';
  }

  async function setMode(next: ListMode): Promise<void> {
    if (next === mode || switching || ctx.controller.snapshot.busy) return show();
    const leaving = panels[mode];
    leaving.hidden?.(); // may commit a pending roll edit into the draft
    if (leaving.isDirty()) {
      switching = true;
      const confirmed = await ctx.confirm({
        title: 'Discard unsaved changes?',
        text: `Discard unsaved list edits and switch to ${MODES.find(entry => entry.mode === next)!.label}?`,
        ok: 'Discard changes',
      });
      switching = false;
      if (!confirmed || ctx.controller.snapshot.busy) return show();
      const before = ctx.controller.captureDrafts();
      leaving.clearDrafts();
      ctx.controller.recordDraftEdit('Discard changes | Lists', before);
    }
    mode = next;
    show();
    panels[mode].shown?.();
  }

  async function selectList(row: readonly string[]): Promise<void> {
    const nextMode = row[2] === 'Arp Note List' ? 'arp' : 'midi';
    if (nextMode !== mode) {
      await setMode(nextMode);
      if (mode !== nextMode) return;
    }
    panels[nextMode].selectRecord(row[1] === 'Main' ? 'main' : 'aux', Number(row[0]));
    browser.close();
  }

  ctx.controller.onChange(snapshot => {
    selector.disabled = snapshot.busy;
    browseButton.disabled = memoryView(snapshot.raw).memory === null;
  });
  show();

  return {
    element,
    mode: () => mode,
    setMode,
    isDirty: () => panels.midi.isDirty() || panels.arp.isDirty(),
    clearDrafts() {
      panels.midi.clearDrafts();
      panels.arp.clearDrafts();
    },
    shown: () => panels[mode].shown?.(),
    hidden() {
      browser.close();
      panels[mode].hidden?.();
    },
  };
}
