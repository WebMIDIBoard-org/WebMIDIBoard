import type { BinBank, Master } from '../../model/models';
import { validateMaster } from '../../model/models';
import { button, createFrame, createModule, h, selectBox, setChoices, setMessage } from '../components/dom';
import type { Tone } from '../components/dom';
import { selectField, sliderField } from '../components/fields';
import { createDragGroup, moveButtons, moveInList } from '../components/reorder';
import { BIN_BANKS, BINS_PER_BANK, binEditorStatusText, binUnsavedText } from '../bin-banks';
import { DraftRegistry, draftValuesEqual } from '../drafts';
import { changedParameterLabels, parameterHistoryLabel } from '../history-labels';
import { MASTER_DESCRIPTORS } from '../../schema/master-list';
import { receiveProgramChangePreview } from '../master-editor';
import { EMPTY_TEXT, canWrite, memoryView, savedText, writeWarning } from './context';
import type { Page, PageContext } from './context';

const MASTER_KEY = 'master';
const BINS_KEY = 'bins';

export function createMasterPage(ctx: PageContext): Page {
  const { controller } = ctx;
  const master = new DraftRegistry<Master>();
  const bins = new DraftRegistry<readonly BinBank[]>();
  controller.registerDraftSource(master);
  controller.registerDraftSource(bins);
  const frame = createFrame('Master Parameters');
  let status: { text: string; tone: Tone } = { text: '', tone: 'success' };
  let workspaceId = controller.snapshot.workspaceId;

  const global = createModule('Global parameters');
  const channel = selectField('master-MP1', 'Receive Program Change channel', [
    { value: 0, label: 'Disabled' },
    ...Array.from({ length: 16 }, (_, i) => ({ value: i + 1, label: `Channel ${i + 1}` })),
    { value: 99, label: 'All channels' },
  ], v => edit('MP1', v));
  // An emptied box restores the previous ID instead of silently becoming 0.
  const unitIdField = sliderField('master-MP2', 'SysEx unit ID', 0, 127, v => edit('MP2', v), undefined,
    value => value.trim() === '' ? null : Number(value));
  const unitId = unitIdField.element.querySelector<HTMLInputElement>('#master-MP2')!;
  const program = sliderField('master-preview', 'Preview Program Change', 0, 98, () => render());
  program.set(0);
  const preview = h('p', { class: 'hint' });
  const saveChanges = button('Save changes', () => void onSaveChanges(), 'primary');
  const discardChanges = button('Discard changes', () => void onDiscardChanges());
  const refresh = button('Refresh', () => void controller.refreshMaster());
  const recovery = h('p');
  global.body.append(channel.element,
    unitIdField.element,
    program.element, preview, recovery);

  const binModule = createModule('Bin banks');
  binModule.element.classList.add('bin-card');
  const selects: HTMLSelectElement[] = [];
  const setupChoices = Array.from({ length: 99 }, (_, i) => ({ value: i + 1, label: `Setup ${i + 1}` }));
  const binStatus = h('p', { class: 'hint', id: 'bin-bank-status' });
  const bankRadios: HTMLInputElement[] = [];
  const bankLabels: HTMLElement[] = [];
  const bankLists: HTMLElement[] = [];
  const binRows: HTMLLIElement[] = [];
  const binArrows: [HTMLButtonElement, HTMLButtonElement][] = [];
  const bankPicker = h('fieldset', { class: 'segmented bin-banks' }, h('legend', { class: 'visually-hidden' }, 'Bin bank shown'));
  for (let bank = 0; bank < BIN_BANKS; bank++) {
    const radio = h('input', { type: 'radio', name: 'bin-bank', value: String(bank) });
    radio.addEventListener('change', () => showBank(bank));
    const label = h('span', {}, `Bank ${bank + 1}`);
    bankRadios.push(radio);
    bankLabels.push(label);
    bankPicker.append(h('label', {}, radio, label));
    const list = h('ol', { class: 'slot-list bin-grid' });
    const dragRow = createDragGroup((from, to) => moveBin(bank, from, to));
    for (let bin = 0; bin < BINS_PER_BANK; bin++) {
      const name = `Bank ${bank + 1}, bin ${bin + 1}`;
      const select = selectBox(name, [], value => editBin(bank, bin, Number(value)));
      select.className = 'select input';
      setChoices(select, setupChoices);
      selects.push(select);
      const arrows = moveButtons(name, step => moveBin(bank, bin, bin + step));
      binArrows.push(arrows);
      const row = h('li', { class: 'slot bin-slot' },
        h('span', { class: 'slot-index' }, String(bin + 1)), select, h('span', {}),
        h('span', { class: 'row' }, ...arrows));
      dragRow(row, bin);
      binRows.push(row);
      list.append(row);
    }
    bankLists.push(list);
  }
  function showBank(shown: number): void {
    bankRadios[shown].checked = true;
    bankLists.forEach((list, i) => { list.hidden = i !== shown; });
  }
  showBank(0);
  binModule.body.append(bankPicker, ...bankLists, binStatus);
  frame.actions.append(
    h('span', { class: 'row', role: 'group', 'aria-label': 'Master Parameters actions' },
      saveChanges, discardChanges, refresh));
  frame.body.append(global.element, binModule.element);

  function edit(id: 'MP1' | 'MP2', value: number): void {
    const draft = master.get(MASTER_KEY);
    if (!draft) return;
    const before = controller.captureDrafts();
    const params = { ...draft.current.params, [id]: value };
    master.update(MASTER_KEY, { params });
    status = { text: '', tone: 'success' };
    controller.recordDraftEdit(parameterHistoryLabel('Master Parameters',
      changedParameterLabels(draft.current.params, params, MASTER_DESCRIPTORS)), before);
    render();
  }

  function editBin(bank: number, bin: number, setup: number): void {
    const draft = bins.get(BINS_KEY);
    if (!draft) return;
    const before = controller.captureDrafts();
    bins.update(BINS_KEY, draft.current.map((b, i) => i !== bank ? b
      : { ...b, setups: b.setups.map((s, j) => j === bin ? setup : s) }));
    status = { text: '', tone: 'success' };
    controller.recordDraftEdit(`Master | Bank ${bank + 1}, bin ${bin + 1}`, before);
    render();
  }

  function moveBin(bank: number, from: number, to: number): void {
    const draft = bins.get(BINS_KEY);
    if (!draft || controller.snapshot.busy) return;
    const next = moveInList(draft.current[bank].setups, from, to);
    if (next === draft.current[bank].setups) return;
    const focused = document.activeElement?.getAttribute('aria-label') ?? '';
    const before = controller.captureDrafts();
    bins.update(BINS_KEY, draft.current.map((b, i) => i !== bank ? b : { ...b, setups: [...next] }));
    status = { text: '', tone: 'success' };
    controller.recordDraftEdit(`Master | Bank ${bank + 1} order`, before);
    render();
    // Rows are fixed and values move, so follow the moved value to its new row.
    const match = /^Move .* (up|down)$/.exec(focused);
    if (match) {
      const [up, down] = binArrows[bank * BINS_PER_BANK + to];
      const wanted = match[1] === 'up' ? up : down;
      (wanted.disabled ? (match[1] === 'up' ? down : up) : wanted).focus();
    }
  }

  async function onDiscardChanges(): Promise<void> {
    if (!await ctx.confirm({
      title: 'Discard unsaved changes?',
      text: 'The values last read from the unit will be restored.',
      ok: 'Discard changes',
    })) return;
    const before = controller.captureDrafts();
    master.unregister(MASTER_KEY);
    bins.unregister(BINS_KEY);
    controller.recordDraftEdit('Discard changes | Master Parameters', before);
    render();
  }

  async function onSaveChanges(): Promise<void> {
    const masterDraft = master.get(MASTER_KEY);
    const binsDraft = bins.get(BINS_KEY);
    const masterDirty = master.isDirty(MASTER_KEY);
    const binsDirty = bins.isDirty(BINS_KEY);
    if (!masterDirty && !binsDirty) return;

    const masterCanSave = masterDirty && validateMaster(masterDraft!.current).length === 0;
    const changesId = masterCanSave && masterDraft!.current.params.MP2 !== masterDraft!.original.params.MP2;
    if (changesId && controller.snapshot.workspaceMode === 'device' && !await ctx.confirm({
      title: 'Change the SysEx unit ID?',
      text: `The ID changes from ${masterDraft!.original.params.MP2} to ${masterDraft!.current.params.MP2}. The unit is probed again, and the current image is kept for recovery.`,
      ok: 'Change ID',
    })) return;

    let binsSaved = false;
    if (binsDirty) {
      if (!await controller.saveBinBanks(binsDraft!.current)) {
        status = { text: controller.snapshot.error ?? 'Bin bank save failed or was blocked.', tone: 'danger' };
        render();
        return;
      }
      bins.commit(BINS_KEY, binsDraft!.current);
      controller.syncDraftHistory();
      binsSaved = true;
    }

    if (masterCanSave) {
      if (await controller.saveMaster(masterDraft!.current, changesId)) {
        master.commit(MASTER_KEY, masterDraft!.current);
        controller.syncDraftHistory();
      } else {
        const error = controller.snapshot.error ?? 'Master save failed or was blocked.';
        status = {
          text: binsSaved ? `Bin banks saved. Master save failed: ${error}` : error,
          tone: 'danger',
        };
        render();
        return;
      }
    }

    if (masterDirty && !masterCanSave) {
      status = {
        text: binsSaved
          ? 'Bin banks saved. Master settings remain unsaved: the SysEx unit ID must be 0–127.'
          : 'The SysEx unit ID must be 0–127.',
        tone: 'danger',
      };
    } else {
      const masterSaved = masterDirty && masterCanSave;
      const saved = masterSaved && binsSaved
        ? 'Master settings and bin banks saved and verified.'
        : masterSaved ? 'Master settings saved and verified.' : 'Bin banks saved and verified.';
      status = {
        text: masterSaved && controller.masterIdPending()
          ? `Saved${binsSaved ? ' Master settings and bin banks' : ''}. Power-cycle the MIDIBoard, turn MIDI IN (merge) on, then press Refresh.`
          : savedText(controller.snapshot, saved),
        tone: 'success',
      };
    }
    render();
  }

  let recoveryUrl: string | null = null;
  function renderRecovery(): void {
    const image = controller.masterRecoveryImage();
    if (!image) {
      if (recoveryUrl) URL.revokeObjectURL(recoveryUrl);
      recoveryUrl = null;
      recovery.replaceChildren();
      return;
    }
    if (recoveryUrl) return;
    recoveryUrl = URL.createObjectURL(new Blob([Uint8Array.from(image).buffer]));
    recovery.replaceChildren(h('a', { href: recoveryUrl, download: 'master-pre-change.bin' },
      'Download retained pre-change recovery image'));
  }

  function render(): void {
    const snapshot = controller.snapshot;
    if (snapshot.workspaceId !== workspaceId) {
      workspaceId = snapshot.workspaceId;
      master.clear();
      bins.clear();
      status = { text: '', tone: 'success' };
    }
    const view = memoryView(snapshot.raw);
    if (view.memory) {
      master.register(MASTER_KEY, 'Master Parameters', view.memory.master);
      bins.register(BINS_KEY, 'Bin banks', view.memory.binBanks);
    }
    const m = master.get(MASTER_KEY);
    const b = bins.get(BINS_KEY);
    renderRecovery();
    ctx.dirtyChanged();
    if (!view.memory || !m || !b) {
      frame.setEmpty(view.problem ?? EMPTY_TEXT);
      setMessage(frame.message, snapshot.error ?? '', 'danger');
      return;
    }
    frame.setEmpty(null);
    const writable = canWrite(snapshot);
    const { MP1, MP2 } = m.current.params;
    const invalid = validateMaster(m.current).length > 0;
    channel.set(MP1);
    channel.setDisabled(snapshot.busy);
    unitIdField.set(MP2);
    unitIdField.setDisabled(snapshot.busy);
    unitId.setAttribute('aria-invalid', String(invalid));
    preview.textContent = receiveProgramChangePreview(MP1, Number((frame.element.querySelector('#master-preview') as HTMLInputElement).value));
    const masterDirty = master.isDirty(MASTER_KEY);
    const binsDirty = bins.isDirty(BINS_KEY);
    saveChanges.disabled = !writable || (!masterDirty && !binsDirty) || (invalid && !binsDirty);
    discardChanges.disabled = snapshot.busy || (!masterDirty && !binsDirty);
    const offline = snapshot.workspaceMode === 'offline';
    refresh.disabled = snapshot.busy || offline || snapshot.transportState !== 'ready';
    const saved = b.original.flatMap(bank => bank.setups);
    const changed = b.current.flatMap(bank => bank.setups).map((setup, i) => {
      selects[i].value = String(setup);
      selects[i].disabled = snapshot.busy;
      selects[i].dataset.changed = String(setup !== saved[i]);
      const bin = i % BINS_PER_BANK;
      binRows[i].draggable = !snapshot.busy;
      binArrows[i][0].disabled = snapshot.busy || bin === 0;
      binArrows[i][1].disabled = snapshot.busy || bin === BINS_PER_BANK - 1;
      return setup !== saved[i];
    });
    const changedPerBank = bankLabels.map((label, bank) => {
      const count = changed.slice(bank * BINS_PER_BANK, (bank + 1) * BINS_PER_BANK).filter(Boolean).length;
      label.textContent = `Bank ${bank + 1}${count ? ' •' : ''}`;
      bankRadios[bank].setAttribute('aria-label', `Bank ${bank + 1}${count ? ', unsaved changes' : ''}`);
      return count;
    });
    const statusInput = { busy: snapshot.busy, offline,
      ready: snapshot.transportState === 'ready', unsaved: bins.isDirty(BINS_KEY) };
    binStatus.textContent = (!snapshot.busy && (offline || statusInput.ready) && binUnsavedText(changedPerBank))
      || binEditorStatusText(statusInput);
    binStatus.hidden = binStatus.textContent === '';
    const stale = (master.isDirty(MASTER_KEY) && !draftValuesEqual(view.memory.master, m.original)) ||
      (bins.isDirty(BINS_KEY) && !draftValuesEqual(view.memory.binBanks, b.original));
    const warning = stale
      ? "The unit's copy changed after you started editing. Saving overwrites it."
      : writeWarning(snapshot);
    setMessage(frame.message, snapshot.error ?? (invalid ? 'The SysEx unit ID must be 0–127.' : warning || status.text),
      snapshot.error || invalid ? 'danger' : warning ? 'warning' : status.tone);
  }

  function clearDrafts(): void {
    master.clear();
    bins.clear();
    status = { text: '', tone: 'success' };
    render();
  }

  controller.onChange(render);
  render();
  return { element: frame.element, isDirty: () => master.isDirty(MASTER_KEY) || bins.isDirty(BINS_KEY), clearDrafts };
}
