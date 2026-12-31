// MIDI Lists and Arp Note Lists on one page (#120). Each type keeps its own panel,
// with its own list selection and drafts.
import { h } from '../components/dom';
import type { ListMode } from '../shell';
import { createArpListsPage } from './arp-lists';
import type { Page, PageContext } from './context';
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
  const panels: Record<ListMode, Page> = { midi: createMidiListsPage(ctx), arp: createArpListsPage(ctx) };
  let mode: ListMode = 'midi';
  let switching = false;

  const radios = MODES.map(entry => {
    const radio = h('input', { type: 'radio', name: 'list-type', value: entry.mode });
    radio.addEventListener('change', () => void setMode(entry.mode));
    return radio;
  });
  const selector = h('fieldset', { class: 'segmented' }, h('legend', {}, 'List type'),
    ...MODES.map((entry, i) => h('label', {}, radios[i], h('span', {}, entry.label))));
  const element = h('section', { class: 'page' },
    h('header', { class: 'page-header' }, h('h1', {}, 'Lists'), selector),
    panels.midi.element, panels.arp.element);

  function show(): void {
    MODES.forEach((entry, i) => {
      radios[i].checked = entry.mode === mode;
      panels[entry.mode].element.hidden = entry.mode !== mode;
    });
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
      leaving.clearDrafts();
    }
    mode = next;
    show();
    panels[mode].shown?.();
  }

  ctx.controller.onChange(snapshot => { selector.disabled = snapshot.busy; });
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
    hidden: () => panels[mode].hidden?.(),
  };
}
