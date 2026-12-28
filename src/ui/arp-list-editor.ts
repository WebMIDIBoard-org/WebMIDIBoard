import { decodeDeviceMemory, encodeDeviceMemory } from '../codec/memory';
import type { ArpNoteList, Bank, StoredList } from '../model/models';
import { validateList } from '../model/models';
import { findDescriptor } from '../schema/descriptor';
import { ARP_DESCRIPTORS } from '../schema/master-list';
import { DraftRegistry } from './drafts';
import { formatHexByte, parseHexByte } from './midi-list-editor';
import { validateControlValue } from './forms';

// The device's arpeggiator restores each stored note byte by subtracting the
// MIDI bias of 21 and only accepts internal keys 0–87
// (`MB_ARPPEG.A:ARRESTR` — `SB #21`, `BMI`/`CMP #88` skips), and capture writes
// scan-sequence key + 21 into the slot. So a stored note that the engine will
// ever play is 21–108; unused slots are 00H (docs/memory-layout.md §2.4.24).
export const ARP_NOTE_UNUSED = 0;
export const ARP_NOTE_MIN = 21;
export const ARP_NOTE_MAX = 108;

export interface ArpListPickerOption {
  readonly value: number;
  readonly label: string;
}

export interface ArpListPickerBounds {
  readonly bank: Bank;
  readonly min: number;
  readonly max: number;
}

export interface ArpRecallNote {
  readonly index: number;
  readonly note: number;
  readonly name: string;
  readonly velocity: number;
}

export interface ArpListRecallPreview {
  readonly declaredCount: number;
  readonly playableNotes: readonly ArpRecallNote[];
  readonly text: string;
}

export function arpListPickerBounds(bank: Bank): ArpListPickerBounds {
  if (bank !== 'main' && bank !== 'aux') throw new RangeError('Invalid arpeggiator list bank');
  return { bank, min: 90, max: 99 };
}

export function buildArpListPickerOptions(bank: Bank): readonly ArpListPickerOption[] {
  const bounds = arpListPickerBounds(bank);
  return Array.from({ length: bounds.max - bounds.min + 1 }, (_, index) => {
    const number = bounds.min + index;
    return { value: number, label: `${bank === 'main' ? 'Main' : 'Aux'} ${number}` };
  });
}

export function arpListDraftKey(bank: Bank, number: number): string {
  arpListPickerBounds(bank);
  if (!Number.isInteger(number) || number < 90 || number > 99) {
    throw new RangeError('Arpeggiator list number must be from 90 to 99');
  }
  return `${bank}:${number}`;
}

export function cloneArpList(list: ArpNoteList): ArpNoteList {
  return { ...list, params: { ...list.params } };
}

export function arpListDraftIsDirty(base: ArpNoteList | null, draft: ArpNoteList | null): boolean {
  if (!base || !draft) return false;
  return Object.keys(base.params).some(id =>
    base.params[id as keyof ArpNoteList['params']] !== draft.params[id as keyof ArpNoteList['params']]);
}

/** A stored slot is an arp note list exactly when its P2 marker is 99. */
export function isArpList(list: StoredList): boolean {
  return list.kind === 'arp';
}

/**
 * True when the arpeggiator engine will play this stored note byte. The
 * engine skips values 0–20 (including the 00H unused sentinel) and 109–255.
 */
export function isPlayableArpNote(value: number): boolean {
  return Number.isInteger(value) && value >= ARP_NOTE_MIN && value <= ARP_NOTE_MAX;
}

/**
 * True when an entry is well-formed on edit: the 00H unused sentinel or a
 * playable note. Other values never round-trip through the engine.
 */
export function isEditableArpNote(value: number): boolean {
  return value === ARP_NOTE_UNUSED || isPlayableArpNote(value);
}

const ARP_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function arpNoteName(midi: number): string {
  if (!Number.isInteger(midi) || midi < 0 || midi > 127) {
    throw new RangeError('Arp note must be an integer MIDI number from 0 to 127');
  }
  return `${ARP_NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

/**
 * The 16 stored note bytes P3–P18, in slot order.
 */
export function arpNoteEntries(list: ArpNoteList): readonly number[] {
  return Array.from({ length: 16 }, (_, index) =>
    list.params[`P${index + 3}` as keyof ArpNoteList['params']]);
}

/**
 * The 4-bit velocity the engine uses for latched note `noteIndex` (0-origin):
 * even-numbered notes pack into the high nibble of their pair byte, odd into
 * the low (`MB_ARPPEG.A:ARCAPR4`, docs §2.4.24).
 */
export function arpVelocityForNote(list: ArpNoteList, noteIndex: number): number {
  if (!Number.isInteger(noteIndex) || noteIndex < 0 || noteIndex > 15) {
    throw new RangeError('Arp note index must be from 0 to 15');
  }
  const pair = Math.floor(noteIndex / 2) + 20;
  const key = `P${pair}${noteIndex % 2 === 0 ? '.high' : '.low'}` as keyof ArpNoteList['params'];
  return list.params[key];
}

/** The two packed velocity nibbles of `pair` (0 = P20 … 7 = P27) as one hex byte. */
export function arpVelocityPairHex(list: ArpNoteList, pair: number): string {
  if (!Number.isInteger(pair) || pair < 0 || pair > 7) {
    throw new RangeError('Arp velocity pair must be from 0 to 7');
  }
  const high = list.params[`P${pair + 20}.high` as keyof ArpNoteList['params']];
  const low = list.params[`P${pair + 20}.low` as keyof ArpNoteList['params']];
  return formatHexByte((high << 4) | low);
}

/**
 * Update one arp-list parameter immutably. Values are checked against the
 * descriptor ranges, then against the documented arpeggiator limits:
 * note slots accept 00H (unused) or 21–108, and the 99 marker never moves.
 */
export function updateArpListParameter(list: ArpNoteList, id: string, value: number): ArpNoteList {
  const descriptor = findDescriptor(ARP_DESCRIPTORS, id);
  if (id === 'P2' && value !== 99) {
    throw new RangeError('The arpeggiator marker (P2) must remain 99');
  }
  const validation = validateControlValue(descriptor, value);
  if (!validation.valid) throw new RangeError(validation.message ?? `${descriptor.label} is invalid`);
  if (/^P([3-9]|1[0-8])$/.test(id) && !isEditableArpNote(value)) {
    throw new RangeError(
      `${descriptor.label} must be 00H (unused) or 21–108; the engine skips any other stored values on restore`,
    );
  }
  return { ...list, params: { ...list.params, [id]: value } } as ArpNoteList;
}

/**
 * Field and cross-field errors for an arp list. Besides the descriptor ranges
 * this enforces the documented capture invariant: P1 equals the number of
 * non-zero note entries (`MB_ARPPEG.A:ARCAPTR` writes one entry per active
 * note and its count).
 */
export function arpListParameterErrors(list: ArpNoteList): readonly string[] {
  const messages = validateList(list).map(error => error.message);
  const declared = list.params.P1;
  if (Number.isInteger(declared) && declared >= 0 && declared <= 16) {
    const nonZero = arpNoteEntries(list).filter(note => note !== 0).length;
    if (declared !== nonZero) {
      messages.push(
        `Note count (P1) is ${declared} but ${nonZero} of the 16 note entries are non-zero; capture keeps these equal`,
      );
    }
  }
  return messages;
}

/**
 * What the arpeggiator will play on restore: the engine re-scans all 16 stored
 * note bytes and activates every 21–108 entry, so the preview lists playable
 * notes with their packed velocities regardless of the declared count.
 */
export function arpListRecallPreview(list: ArpNoteList): ArpListRecallPreview {
  const errors = arpListParameterErrors(list);
  if (errors.length > 0) throw new RangeError(errors.join('; '));
  const playableNotes: ArpRecallNote[] = [];
  const entries = arpNoteEntries(list);
  entries.forEach((note, index) => {
    if (!isPlayableArpNote(note)) return;
    playableNotes.push({ index, note, name: arpNoteName(note), velocity: arpVelocityForNote(list, index) });
  });
  const text = playableNotes.length === 0
    ? 'Recall preview: (no playable notes — the engine plays none of the stored entries)'
    : `Recall preview (${playableNotes.length} playable note${playableNotes.length === 1 ? "" : "s"}): ` +
      playableNotes.map(entry =>
        `${entry.name} (vel ${formatHexByte(entry.velocity)})`).join(' ');
  return { declaredCount: list.params.P1, playableNotes, text };
}

export function prepareArpListSave(original: Uint8Array, list: ArpNoteList): Uint8Array {
  const errors = arpListParameterErrors(list);
  if (errors.length > 0) throw new RangeError(errors.join('; '));
  const memory = decodeDeviceMemory(original);
  const target = memory.lists.find(candidate =>
    candidate.bank === list.bank && candidate.number === list.number);
  if (!target) throw new RangeError('The target arpeggiator list number is unavailable.');
  if (!isArpList(target)) {
    throw new RangeError('Selected slot is a plain MIDI list and cannot be saved as an Arpeggiator Note List.');
  }
  const lists = memory.lists.map(candidate =>
    candidate.bank === list.bank && candidate.number === list.number ? list : candidate);
  return encodeDeviceMemory({ ...memory, lists }, original);
}

export interface ArpListEditorController {
  readonly snapshot: import('./diagnostics/capture/controller').CaptureSnapshot;
  onChange(callback: (snapshot: import('./diagnostics/capture/controller').CaptureSnapshot) => void): () => void;
  readAll(): Promise<void>;
  refreshRecord(kind: 'list', number: number, bank: Bank): Promise<void>;
  saveArpList(list: ArpNoteList): Promise<boolean>;
}

export function createArpListEditorPage(controller: ArpListEditorController): HTMLElement {
  const section = document.createElement('section');
  section.className = 'capture';
  section.insertAdjacentHTML('afterbegin',
    '<h2>Arpeggiator Note List Editor</h2>' +
    '<p>Edit the 16 captured note entries and their 4-bit velocities; unused entries stay 00H and the 99 marker is fixed. ' +
    'The engine only plays stored notes 21–108. Save to the open image; offline edits stay local.</p>');

  const bankSelect = document.createElement('select');
  bankSelect.setAttribute('aria-label', 'Arpeggiator list bank');
  bankSelect.append(optionNode('main', 'Main'), optionNode('aux', 'Aux'));
  const numberSelect = document.createElement('select');
  numberSelect.setAttribute('aria-label', 'Arpeggiator list number');
  const refresh = document.createElement('button');
  refresh.textContent = 'Refresh';
  const discard = document.createElement('button');
  discard.textContent = 'Discard draft';
  const save = document.createElement('button');
  save.textContent = 'Save arp list';
  const createArpList = document.createElement('button');
  createArpList.textContent = 'Create empty Arpeggiator Note List in this slot';
  createArpList.hidden = true;
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const body = document.createElement('div');

  const registry = new DraftRegistry<ArpNoteList>();
  let base: ArpNoteList | null = null;
  let draft: ArpNoteList | null = null;
  let workspaceId = controller.snapshot.workspaceId;

  const renderPicker = (): void => {
    numberSelect.replaceChildren();
    for (const option of buildArpListPickerOptions(bankSelect.value as Bank)) {
      numberSelect.append(optionNode(String(option.value), option.label));
    }
  };

  const render = (snapshot: import('./diagnostics/capture/controller').CaptureSnapshot): void => {
    if (snapshot.workspaceId !== workspaceId) {
      workspaceId = snapshot.workspaceId;
      registry.clear();
      base = null;
      draft = null;
    }
    const memory = snapshot.raw ? decodeDeviceMemory(snapshot.raw) : null;
    const bank = bankSelect.value as Bank;
    const number = Number(numberSelect.value);
    const key = arpListDraftKey(bank, number);
    const stored = memory?.lists.find(list => list.bank === bank && list.number === number) ?? null;
    const deviceList = stored?.kind === 'arp' ? stored : null;
    createArpList.hidden = stored?.kind !== 'midi' || snapshot.workspaceMode !== 'offline';
    createArpList.disabled = snapshot.busy;

    if (deviceList) {
      const existing = registry.get(key);
      if (!existing || !registry.isDirty(key)) {
        registry.register(key, `${bank === 'main' ? 'Main' : 'Aux'} ${number}`, deviceList);
      }
      const registered = registry.get(key);
      draft = registered ? cloneArpList(registered.current) : null;
      base = registered ? cloneArpList(registered.original) : null;
    } else {
      draft = null;
      base = null;
    }

    // While an operation is in flight the whole form is locked, so an edit
    // made mid-write cannot desynchronize what the unit holds from what the
    // page then displays (the save handler commits the snapshot it sent).
    bankSelect.disabled = snapshot.busy;
    numberSelect.disabled = snapshot.busy;
    refresh.disabled = snapshot.busy || snapshot.workspaceMode === 'offline' ||
      snapshot.transportState !== 'ready';
    discard.disabled = snapshot.busy || !draft || !arpListDraftIsDirty(base, draft);
    save.disabled = snapshot.busy || !draft || !arpListDraftIsDirty(base, draft) ||
      arpListParameterErrors(draft).length > 0;
    status.textContent = snapshot.error ?? snapshot.sessionStatus;
    body.replaceChildren();

    if (!memory) {
      body.textContent = 'No list image loaded.';
      return;
    }
    if (stored && stored.kind === 'midi') {
      body.replaceChildren(
        document.createTextNode(`${bank === 'main' ? 'Main' : 'Aux'} ${number} is a plain MIDI list (P2 ≠ 99). Edit it in the MIDI List editor.`),
        document.createElement('br'),
        createArpList,
      );
      return;
    }
    if (!stored || !draft) {
      body.textContent = 'Selected arpeggiator list is unavailable.';
      return;
    }

    const controls = document.createElement('div');
    const countLabel = document.createElement('label');
    countLabel.textContent = 'Note count (P1, 0–16)';
    const countInput = document.createElement('input');
    countInput.type = 'number';
    countInput.min = '0';
    countInput.max = '16';
    countInput.setAttribute('aria-label', 'Note count');
    countInput.value = String(draft.params.P1);
    countLabel.append(document.createTextNode(' '), countInput);

    const markerLabel = document.createElement('span');
    markerLabel.setAttribute('aria-label', 'Format marker');
    markerLabel.textContent = 'Marker P2: 99 (fixed — do not change)';

    const previewBox = document.createElement('p');
    previewBox.setAttribute('aria-label', 'Arpeggiator recall preview');

    const updatePreview = (): void => {
      if (!draft) return;
      try {
        previewBox.textContent = arpListRecallPreview(draft).text;
      } catch (error) {
        previewBox.textContent = error instanceof Error ? error.message : 'Invalid arp list';
      }
    };

    const syncButtons = (): void => {
      if (!draft) return;
      discard.disabled = !arpListDraftIsDirty(base, draft);
      save.disabled = snapshot.busy || !arpListDraftIsDirty(base, draft) ||
        arpListParameterErrors(draft).length > 0;
    };

    countInput.addEventListener('change', () => {
      if (!draft) return;
      try {
        draft = updateArpListParameter(draft, 'P1', Number(countInput.value));
        registry.update(key, draft);
        syncButtons();
        updatePreview();
        status.textContent = 'Note count updated in draft.';
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Invalid note count';
      }
    });

    const noteRow = document.createElement('div');
    const entries = arpNoteEntries(draft);
    for (let index = 0; index < 16; index++) {
      const paramId = `P${index + 3}`;
      const cellLabel = document.createElement('label');
      cellLabel.textContent = `Note ${index + 1}${isPlayableArpNote(entries[index]) ? ` (${arpNoteName(entries[index])})` : ''}`;
      const cellInput = document.createElement('input');
      cellInput.type = 'text';
      cellInput.size = 4;
      cellInput.setAttribute('aria-label', `Arp note ${index + 1}`);
      cellInput.value = formatHexByte(entries[index]);
      cellInput.addEventListener('change', () => {
        if (!draft) return;
        try {
          const parsed = parseHexByte(cellInput.value);
          draft = updateArpListParameter(draft, paramId, parsed);
          registry.update(key, draft);
          cellInput.value = formatHexByte(parsed);
          cellLabel.textContent = `Note ${index + 1}${isPlayableArpNote(parsed) ? ` (${arpNoteName(parsed)})` : ''}`;
          syncButtons();
          updatePreview();
          status.textContent = `Arp note ${index + 1} updated.`;
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : 'Invalid note entry';
        }
      });
      noteRow.append(cellLabel, ' ', cellInput, ' ');
    }

    const recentLabel = document.createElement('label');
    recentLabel.textContent = 'Most recent velocity (P19, 00H–FFH)';
    const recentInput = document.createElement('input');
    recentInput.type = 'text';
    recentInput.size = 4;
    recentInput.setAttribute('aria-label', 'Most recent velocity');
    recentInput.value = formatHexByte(draft.params.P19);
    recentInput.addEventListener('change', () => {
      if (!draft) return;
      try {
        const parsed = parseHexByte(recentInput.value);
        draft = updateArpListParameter(draft, 'P19', parsed);
        registry.update(key, draft);
        recentInput.value = formatHexByte(parsed);
        syncButtons();
        status.textContent = 'Most recent velocity updated.';
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Invalid velocity';
      }
    });

    const velocityRow = document.createElement('div');
    const pairSpans: HTMLSpanElement[] = [];
    for (let index = 0; index < 16; index++) {
      const velocity = arpVelocityForNote(draft, index);
      const cellLabel = document.createElement('label');
      cellLabel.textContent = `Vel ${index + 1}`;
      const cellInput = document.createElement('input');
      cellInput.type = 'number';
      cellInput.min = '0';
      cellInput.max = '15';
      cellInput.setAttribute('aria-label', `Arp velocity ${index + 1}`);
      cellInput.value = String(velocity);
      cellInput.addEventListener('change', () => {
        if (!draft) return;
        try {
          const parsed = Number(cellInput.value);
          const pair = `P${Math.floor(index / 2) + 20}`;
          draft = updateArpListParameter(draft, `${pair}${index % 2 === 0 ? '.high' : '.low'}`, parsed);
          registry.update(key, draft);
          const span = pairSpans[Math.floor(index / 2)];
          if (span) span.textContent = ` (${arpVelocityPairHex(draft, Math.floor(index / 2))})`;
          cellInput.value = String(arpVelocityForNote(draft, index));
          syncButtons();
          updatePreview();
          status.textContent = `Arp velocity ${index + 1} updated.`;
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : 'Invalid velocity';
        }
      });
      velocityRow.append(cellLabel, ' ', cellInput, ' ');
      if (index % 2 === 1) {
        const pairHex = document.createElement('span');
        pairHex.setAttribute('aria-hidden', 'true');
        pairHex.textContent = ` (${arpVelocityPairHex(draft, (index - 1) / 2)})`;
        pairSpans.push(pairHex);
        velocityRow.append(pairHex);
      }
    }

    updatePreview();
    controls.append(countLabel, document.createTextNode(' '), markerLabel, noteRow, recentLabel);
    body.append(controls, velocityRow, previewBox);

    if (snapshot.busy) {
      for (const element of body.querySelectorAll('input')) {
        (element as HTMLInputElement).disabled = true;
      }
    }
  };

  bankSelect.addEventListener('change', () => {
    if (draft && arpListDraftIsDirty(base, draft)) {
      status.textContent = 'Discard the dirty arp list draft before changing selection.';
      bankSelect.value = base?.bank ?? 'main';
      return;
    }
    renderPicker();
    numberSelect.value = '90';
    base = null;
    draft = null;
    render(controller.snapshot);
  });

  numberSelect.addEventListener('change', () => {
    if (draft && arpListDraftIsDirty(base, draft)) {
      status.textContent = 'Discard the dirty arp list draft before changing selection.';
      if (base) numberSelect.value = String(base.number);
      return;
    }
    base = null;
    draft = null;
    render(controller.snapshot);
  });

  discard.addEventListener('click', () => {
    if (!draft) return;
    const key = arpListDraftKey(bankSelect.value as Bank, Number(numberSelect.value));
    registry.discard(key);
    base = null;
    draft = null;
    render(controller.snapshot);
  });

  save.addEventListener('click', async () => {
    if (!draft || !controller.snapshot.raw) return;
    // Snapshot the draft before awaiting: the control is disabled for the
    // whole write, but if this handler ever resumes after a change it must
    // still commit exactly what the unit received.
    const saving = cloneArpList(draft);
    const errors = arpListParameterErrors(saving);
    if (errors.length > 0) {
      status.textContent = errors.join('; ');
      return;
    }
    if (await controller.saveArpList(saving)) {
      const key = arpListDraftKey(saving.bank, saving.number);
      registry.commit(key, saving);
      base = cloneArpList(saving);
      discard.disabled = true;
      save.disabled = true;
      status.textContent = controller.snapshot.hasPendingChanges
        ? 'Arp list staged. Press Write changes to apply it to the device.'
        : 'Arp list saved.';
    } else {
      status.textContent = controller.snapshot.error ?? 'Arp list save failed or was blocked.';
    }
  });

  createArpList.addEventListener('click', async () => {
    if (controller.snapshot.workspaceMode !== 'offline') return;
    const params: Record<string, number> = { P1: 0, P2: 99, P19: 0 };
    for (let note = 3; note <= 18; note++) params[`P${note}`] = 0;
    for (let pair = 20; pair <= 27; pair++) {
      params[`P${pair}.high`] = 0;
      params[`P${pair}.low`] = 0;
    }
    const list: ArpNoteList = {
      bank: bankSelect.value as Bank,
      number: Number(numberSelect.value),
      kind: 'arp',
      params: params as ArpNoteList['params'],
    };
    if (await controller.saveArpList(list)) {
      status.textContent = 'Empty Arpeggiator Note List created in the offline image.';
    } else {
      status.textContent = controller.snapshot.error ?? 'Could not create the Arpeggiator Note List.';
    }
  });

  refresh.addEventListener('click', () => void controller.refreshRecord(
    'list',
    Number(numberSelect.value),
    bankSelect.value as Bank,
  ));

  renderPicker();
  numberSelect.value = '90';
  controller.onChange(render);
  section.append(bankSelect, numberSelect, refresh, discard, save, status, body);
  return section;
}

function optionNode(value: string, text: string): HTMLOptionElement {
  const node = document.createElement('option');
  node.value = value;
  node.textContent = text;
  return node;
}
