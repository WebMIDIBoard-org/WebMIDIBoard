import { decodeDeviceMemory, encodeDeviceMemory } from '../codec/memory';
import type { Bank, MidiList } from '../model/models';
import { validateList } from '../model/models';
import { findDescriptor } from '../schema/descriptor';
import { LIST_DESCRIPTORS } from '../schema/master-list';
import { DraftRegistry } from './drafts';
import { validateControlValue } from './forms';

export interface MidiListPickerOption {
  readonly value: number;
  readonly label: string;
}

export interface MidiListPickerBounds {
  readonly bank: Bank;
  readonly min: number;
  readonly max: number;
}

export interface Channel1StatusHelper {
  readonly byte: number;
  readonly hex: string;
  readonly label: string;
}

export interface MidiListRecallPreview {
  readonly byteCount: number;
  readonly modifier: number;
  readonly rawBytes: readonly number[];
  readonly transmittedBytes: readonly number[];
  readonly hexStream: string;
}

export const CHANNEL_1_STATUS_BYTES: readonly Channel1StatusHelper[] = [
  { byte: 0x80, hex: '80H', label: 'Note Off' },
  { byte: 0x90, hex: '90H', label: 'Note On' },
  { byte: 0xa0, hex: 'A0H', label: 'Key Pressure' },
  { byte: 0xb0, hex: 'B0H', label: 'Control Change' },
  { byte: 0xc0, hex: 'C0H', label: 'Program Change' },
  { byte: 0xd0, hex: 'D0H', label: 'Channel Pressure' },
  { byte: 0xe0, hex: 'E0H', label: 'Pitch Bend' },
] as const;

const CHANNEL_1_STATUS_BY_BYTE = new Map<number, Channel1StatusHelper>(
  CHANNEL_1_STATUS_BYTES.map(entry => [entry.byte, entry]),
);

export function midiListPickerBounds(bank: Bank): MidiListPickerBounds {
  if (bank !== 'main' && bank !== 'aux') throw new RangeError('Invalid MIDI list bank');
  return { bank, min: 90, max: 99 };
}

export function buildMidiListPickerOptions(bank: Bank): readonly MidiListPickerOption[] {
  const bounds = midiListPickerBounds(bank);
  return Array.from({ length: bounds.max - bounds.min + 1 }, (_, index) => {
    const number = bounds.min + index;
    return { value: number, label: `${bank === 'main' ? 'Main' : 'Aux'} ${number}` };
  });
}

export function midiListDraftKey(bank: Bank, number: number): string {
  midiListPickerBounds(bank);
  if (!Number.isInteger(number) || number < 90 || number > 99) {
    throw new RangeError('MIDI list number must be from 90 to 99');
  }
  return `${bank}:${number}`;
}

export function cloneMidiList(list: MidiList): MidiList {
  return { ...list, params: { ...list.params } };
}

export function midiListDraftIsDirty(base: MidiList | null, draft: MidiList | null): boolean {
  if (!base || !draft) return false;
  return Object.keys(base.params).some(id =>
    base.params[id as keyof MidiList['params']] !== draft.params[id as keyof MidiList['params']]);
}

export function isChannel1StatusByte(byte: number): boolean {
  return Number.isInteger(byte) && byte >= 0x80 && byte <= 0xe0 && (byte & 0x0f) === 0;
}

export function channel1StatusLabel(byte: number): string | null {
  return CHANNEL_1_STATUS_BY_BYTE.get(byte)?.label ?? null;
}

export function formatHexByte(byte: number): string {
  if (!Number.isInteger(byte) || byte < 0 || byte > 255) {
    throw new RangeError('MIDI list byte must be an integer from 0 to 255');
  }
  return `${byte.toString(16).toUpperCase().padStart(2, '0')}H`;
}

export function parseHexByte(text: string): number {
  const trimmed = text.trim().toUpperCase();
  const normalized = trimmed.startsWith('0X')
    ? trimmed.slice(2)
    : trimmed.endsWith('H')
      ? trimmed.slice(0, -1)
      : trimmed;
  if (!/^[0-9A-F]{1,2}$/.test(normalized)) {
    throw new RangeError('Enter a hex byte from 00H to FFH');
  }
  return Number.parseInt(normalized, 16);
}

export function applyChannelModifier(byte: number, modifier: number): number {
  if (!Number.isInteger(byte) || byte < 0 || byte > 255) {
    throw new RangeError('MIDI list byte must be an integer from 0 to 255');
  }
  if (!Number.isInteger(modifier) || modifier < 0 || modifier > 16) {
    throw new RangeError('Channel modifier must be from 0 to 16');
  }
  if (modifier === 0 || !isChannel1StatusByte(byte)) return byte;
  return byte | (modifier - 1);
}

export function updateMidiListParameter(list: MidiList, id: string, value: number): MidiList {
  const descriptor = findDescriptor(LIST_DESCRIPTORS, id);
  const validation = validateControlValue(descriptor, value);
  if (!validation.valid) throw new RangeError(validation.message ?? `${descriptor.label} is invalid`);
  if (id === 'P2' && value === 99) {
    throw new RangeError('99 identifies an arp note list');
  }
  return { ...list, params: { ...list.params, [id]: value } } as MidiList;
}

export function midiListParameterErrors(list: MidiList): readonly string[] {
  return validateList(list).map(error => error.message);
}

export function midiListRecallPreview(list: MidiList): MidiListRecallPreview {
  const errors = midiListParameterErrors(list);
  if (errors.length > 0) throw new RangeError(errors.join('; '));
  const byteCount = list.params.P1;
  const modifier = list.params.P2;
  const rawBytes: number[] = [];
  const transmittedBytes: number[] = [];
  for (let index = 0; index < byteCount; index++) {
    const paramId = `P${index + 3}` as keyof MidiList['params'];
    const byte = list.params[paramId];
    rawBytes.push(byte);
    transmittedBytes.push(applyChannelModifier(byte, modifier));
  }
  return {
    byteCount,
    modifier,
    rawBytes,
    transmittedBytes,
    hexStream: transmittedBytes.map(formatHexByte).join(' '),
  };
}

export function prepareMidiListSave(original: Uint8Array, list: MidiList): Uint8Array {
  const errors = midiListParameterErrors(list);
  if (errors.length > 0) throw new RangeError(errors.join('; '));
  const memory = decodeDeviceMemory(original);
  const target = memory.lists.find(candidate =>
    candidate.bank === list.bank && candidate.number === list.number);
  if (!target) throw new RangeError('The target MIDI list number is unavailable.');
  if (target.kind === 'arp') {
    throw new RangeError('Selected slot is an Arpeggiator Note List (P2 = 99) and cannot be saved as a MIDI list.');
  }
  const lists = memory.lists.map(candidate =>
    candidate.bank === list.bank && candidate.number === list.number ? list : candidate);
  return encodeDeviceMemory({ ...memory, lists }, original);
}

export interface MidiListEditorController {
  readonly snapshot: import('./diagnostics/capture/controller').CaptureSnapshot;
  onChange(callback: (snapshot: import('./diagnostics/capture/controller').CaptureSnapshot) => void): () => void;
  readAll(): Promise<void>;
  refreshRecord(kind: 'list', number: number, bank: Bank): Promise<void>;
  saveMidiList(list: MidiList): Promise<boolean>;
}

export function createMidiListEditorPage(controller: MidiListEditorController): HTMLElement {
  const section = document.createElement('section');
  section.className = 'capture';
  section.insertAdjacentHTML('afterbegin',
    '<h2>MIDI List Editor</h2><p>Edit up to 28 hex bytes and channel-1 status modifiers in the open image; offline edits stay local.</p>');

  const bankSelect = document.createElement('select');
  bankSelect.setAttribute('aria-label', 'MIDI list bank');
  bankSelect.append(optionNode('main', 'Main'), optionNode('aux', 'Aux'));
  const numberSelect = document.createElement('select');
  numberSelect.setAttribute('aria-label', 'MIDI list number');
  const refresh = document.createElement('button');
  refresh.textContent = 'Refresh';
  const discard = document.createElement('button');
  discard.textContent = 'Discard draft';
  const save = document.createElement('button');
  save.textContent = 'Save MIDI list';
  const createMidiList = document.createElement('button');
  createMidiList.textContent = 'Create empty MIDI list in this slot';
  createMidiList.hidden = true;
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const body = document.createElement('div');

  const registry = new DraftRegistry<MidiList>();
  let base: MidiList | null = null;
  let draft: MidiList | null = null;
  let selectedByteIndex = 0;
  let workspaceId = controller.snapshot.workspaceId;

  const renderPicker = (): void => {
    numberSelect.replaceChildren();
    for (const option of buildMidiListPickerOptions(bankSelect.value as Bank)) {
      numberSelect.append(optionNode(String(option.value), option.label));
    }
  };

  const render = (snapshot: import('./diagnostics/capture/controller').CaptureSnapshot): void => {
    if (snapshot.workspaceId !== workspaceId) {
      workspaceId = snapshot.workspaceId;
      registry.clear();
      base = null;
      draft = null;
      selectedByteIndex = 0;
    }
    const memory = snapshot.raw ? decodeDeviceMemory(snapshot.raw) : null;
    const bank = bankSelect.value as Bank;
    const number = Number(numberSelect.value);
    const key = midiListDraftKey(bank, number);
    const stored = memory?.lists.find(list => list.bank === bank && list.number === number) ?? null;
    const isArp = stored?.kind === 'arp';
    const deviceList = stored?.kind === 'midi' ? stored : null;
    createMidiList.hidden = !isArp || snapshot.workspaceMode !== 'offline';
    createMidiList.disabled = snapshot.busy;

    if (deviceList) {
      const existing = registry.get(key);
      if (!existing || !registry.isDirty(key)) {
        registry.register(key, `${bank === 'main' ? 'Main' : 'Aux'} ${number}`, deviceList);
      }
      const registered = registry.get(key);
      draft = registered ? cloneMidiList(registered.current) : null;
      base = registered ? cloneMidiList(registered.original) : null;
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
    discard.disabled = snapshot.busy || !draft || !midiListDraftIsDirty(base, draft);
    save.disabled = snapshot.busy || !draft || !midiListDraftIsDirty(base, draft) ||
      midiListParameterErrors(draft).length > 0;
    status.textContent = snapshot.error ?? snapshot.sessionStatus;
    body.replaceChildren();

    if (!memory) {
      body.textContent = 'No MIDI list image loaded.';
      return;
    }
    if (isArp) {
      body.replaceChildren(
        document.createTextNode(`${bank === 'main' ? 'Main' : 'Aux'} ${number} is an Arpeggiator Note List (P2 = 99). Edit it in the Arpeggiator List editor.`),
        document.createElement('br'),
        createMidiList,
      );
      return;
    }
    if (!draft) {
      body.textContent = 'Selected MIDI list is unavailable.';
      return;
    }

    const controls = document.createElement('div');
    const countLabel = document.createElement('label');
    countLabel.textContent = 'Byte count (P1, 0–28)';
    const countInput = document.createElement('input');
    countInput.type = 'number';
    countInput.min = '0';
    countInput.max = '28';
    countInput.setAttribute('aria-label', 'Byte count');
    countInput.value = String(draft.params.P1);
    countLabel.append(document.createTextNode(' '), countInput);

    const modLabel = document.createElement('label');
    modLabel.textContent = 'Channel modifier (P2, 0=none, 1–16)';
    const modInput = document.createElement('input');
    modInput.type = 'number';
    modInput.min = '0';
    modInput.max = '16';
    modInput.setAttribute('aria-label', 'Channel modifier');
    modInput.value = String(draft.params.P2);
    modLabel.append(document.createTextNode(' '), modInput);

    const previewBox = document.createElement('p');
    previewBox.setAttribute('aria-label', 'Recall-stream preview');

    const updatePreview = (): void => {
      if (!draft) return;
      try {
        const preview = midiListRecallPreview(draft);
        previewBox.textContent = preview.byteCount === 0
          ? 'Recall preview: (empty — 0 bytes sent)'
          : `Recall preview (${preview.byteCount} bytes, mod ${preview.modifier}): ${preview.hexStream}`;
      } catch (error) {
        previewBox.textContent = error instanceof Error ? error.message : 'Invalid MIDI list';
      }
    };

    const syncButtons = (): void => {
      if (!draft) return;
      discard.disabled = !midiListDraftIsDirty(base, draft);
      save.disabled = snapshot.busy || !midiListDraftIsDirty(base, draft) ||
        midiListParameterErrors(draft).length > 0;
    };

    countInput.addEventListener('change', () => {
      if (!draft) return;
      try {
        draft = updateMidiListParameter(draft, 'P1', Number(countInput.value));
        registry.update(key, draft);
        syncButtons();
        updatePreview();
        for (let i = 0; i < 28; i++) updateCellLabel(i);
        status.textContent = 'Byte count updated in draft.';
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Invalid byte count';
      }
    });

    modInput.addEventListener('change', () => {
      if (!draft) return;
      try {
        draft = updateMidiListParameter(draft, 'P2', Number(modInput.value));
        registry.update(key, draft);
        syncButtons();
        updatePreview();
        status.textContent = 'Channel modifier updated in draft.';
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Invalid channel modifier';
      }
    });

    const helperBar = document.createElement('div');
    helperBar.textContent = 'Channel-1 status helpers: ';
    const grid = document.createElement('div');
    const byteInputs: HTMLInputElement[] = [];
    const cellTexts: HTMLSpanElement[] = [];

    const updateCellLabel = (index: number): void => {
      const span = cellTexts[index];
      if (!span || !draft) return;
      const paramId = `P${index + 3}` as keyof MidiList['params'];
      const active = index < draft.params.P1;
      const statusHint = channel1StatusLabel(draft.params[paramId]);
      span.textContent = `#${index + 1}${active ? '*' : ''}${statusHint ? ` (${statusHint})` : ''}`;
    };

    for (const helper of CHANNEL_1_STATUS_BYTES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = `${helper.label} (${helper.hex})`;
      btn.addEventListener('click', () => {
        if (!draft) return;
        const paramId = `P${selectedByteIndex + 3}`;
        draft = updateMidiListParameter(draft, paramId, helper.byte);
        registry.update(key, draft);
        updateCellLabel(selectedByteIndex);
        const cell = byteInputs[selectedByteIndex];
        if (cell) cell.value = formatHexByte(helper.byte);
        syncButtons();
        updatePreview();
        status.textContent = `Set Byte ${selectedByteIndex + 1} to ${helper.label} (${helper.hex}).`;
      });
      helperBar.append(btn, document.createTextNode(' '));
    }

    for (let index = 0; index < 28; index++) {
      const paramId = `P${index + 3}` as keyof MidiList['params'];
      const value = draft.params[paramId];
      const cellLabel = document.createElement('label');
      const cellText = document.createElement('span');
      cellTexts.push(cellText);
      updateCellLabel(index);
      const cellInput = document.createElement('input');
      cellInput.type = 'text';
      cellInput.size = 4;
      cellInput.setAttribute('aria-label', `Message byte ${index + 1}`);
      cellInput.value = formatHexByte(value);
      cellInput.addEventListener('focus', () => {
        selectedByteIndex = index;
      });
      cellInput.addEventListener('change', () => {
        if (!draft) return;
        try {
          const parsed = parseHexByte(cellInput.value);
          draft = updateMidiListParameter(draft, paramId, parsed);
          registry.update(key, draft);
          updateCellLabel(index);
          cellInput.value = formatHexByte(parsed);
          syncButtons();
          updatePreview();
          const hint = channel1StatusLabel(parsed);
          status.textContent = hint
            ? `Message byte ${index + 1} updated (${hint}).`
            : `Message byte ${index + 1} updated.`;
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : 'Invalid hex byte';
        }
      });
      byteInputs.push(cellInput);
      cellLabel.append(cellText, ' ', cellInput);
      grid.append(cellLabel, document.createTextNode(' '));
    }

    updatePreview();
    controls.append(countLabel, document.createTextNode(' '), modLabel);
    body.append(controls, helperBar, grid, previewBox);

    if (snapshot.busy) {
      // The status helper buttons edit the draft, so they lock with the rest.
      for (const element of body.querySelectorAll('input, button')) {
        (element as HTMLInputElement | HTMLButtonElement).disabled = true;
      }
    }
  };

  bankSelect.addEventListener('change', () => {
    if (draft && midiListDraftIsDirty(base, draft)) {
      status.textContent = 'Discard the dirty MIDI list draft before changing selection.';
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
    if (draft && midiListDraftIsDirty(base, draft)) {
      status.textContent = 'Discard the dirty MIDI list draft before changing selection.';
      if (base) numberSelect.value = String(base.number);
      return;
    }
    base = null;
    draft = null;
    render(controller.snapshot);
  });

  discard.addEventListener('click', () => {
    if (!draft) return;
    const key = midiListDraftKey(bankSelect.value as Bank, Number(numberSelect.value));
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
    const saving = cloneMidiList(draft);
    const errors = midiListParameterErrors(saving);
    if (errors.length > 0) {
      status.textContent = errors.join('; ');
      return;
    }
    if (await controller.saveMidiList(saving)) {
      const key = midiListDraftKey(saving.bank, saving.number);
      registry.commit(key, saving);
      base = cloneMidiList(saving);
      discard.disabled = true;
      save.disabled = true;
      status.textContent = controller.snapshot.hasPendingChanges
        ? 'MIDI list staged. Press Write changes to apply it to the device.'
        : 'MIDI list saved.';
    } else {
      status.textContent = controller.snapshot.error ?? 'MIDI list save failed or was blocked.';
    }
  });

  createMidiList.addEventListener('click', async () => {
    if (controller.snapshot.workspaceMode !== 'offline') return;
    const list: MidiList = {
      bank: bankSelect.value as Bank,
      number: Number(numberSelect.value),
      kind: 'midi',
      params: Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`P${index + 1}`, 0])) as MidiList['params'],
    };
    if (await controller.saveMidiList(list)) {
      status.textContent = 'Empty MIDI list created in the offline image.';
    } else {
      status.textContent = controller.snapshot.error ?? 'Could not create the MIDI list.';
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
