import { decodeDeviceMemory, encodeDeviceMemory } from '../codec/memory';
import type { DeviceMemory, Setup, SetupItem } from '../model/models';
import { SETUP_DESCRIPTORS } from '../schema/setup';
import { findDescriptor } from '../schema/descriptor';
import { validateSetupAdd, validateSetupDelete, validateSetupRelations } from '../validation/cross-field';
import { descriptorToControl, validateControlValue } from './forms';

export interface SetupSlotView {
  readonly index: number;
  readonly item: SetupItem | null;
  readonly lead: boolean;
  readonly conflict: boolean;
}

export function setupLeadIndex(setup: Setup): number {
  return setup.items.findIndex(item => item?.kind === 'instrument');
}

export function buildSetupSlotViews(setup: Setup, memory?: DeviceMemory): readonly SetupSlotView[] {
  const leadIndex = setupLeadIndex(setup);
  const channels = new Map<number, number>();
  setup.items.forEach((item) => {
    if (!item || item.kind !== 'instrument' || !memory) return;
    const instrument = memory.instruments.find(candidate =>
      candidate.bank === item.bank && candidate.number === item.number);
    if (instrument) {
      const channel = instrument.params.P1;
      if (channel !== undefined) channels.set(channel, (channels.get(channel) ?? 0) + 1);
    }
  });
  return setup.items.map((item, index) => {
    let conflict = false;
    if (item?.kind === 'instrument' && memory) {
      const instrument = memory.instruments.find(candidate =>
        candidate.bank === item.bank && candidate.number === item.number);
      if (instrument) conflict = (channels.get(instrument.params.P1) ?? 0) > 1;
    }
    return { index, item, lead: index === leadIndex, conflict };
  });
}

export function addSetupItem(setup: Setup, item: SetupItem, memory?: DeviceMemory):
  { setup: Setup; errors: readonly import('../validation/cross-field').CrossFieldError[] } {
  const context = memory ? {
    setups: memory.setups,
    instruments: memory.instruments,
    lists: memory.lists,
  } : undefined;
  const errors = validateSetupAdd(setup, item, context);
  if (errors.length) return { setup, errors };
  const index = setup.items.findIndex(slot => slot === null);
  if (index < 0) return { setup, errors: [{
    path: 'items',
    code: 'full',
    deviceCode: 43,
    message: 'All eight slots are occupied',
  }] };
  const items = [...setup.items] as unknown as (SetupItem | null)[];
  items[index] = item;
  return { setup: { ...setup, items: items as unknown as Setup['items'] }, errors: [] };
}

export function deleteSetupItem(setup: Setup, item: SetupItem, memory?: DeviceMemory):
  { setup: Setup; errors: readonly import('../validation/cross-field').CrossFieldError[] } {
  const context = memory ? {
    setups: memory.setups,
    instruments: memory.instruments,
    lists: memory.lists,
  } : { setups: [setup] };
  const errors = validateSetupDelete(setup.number, item, context);
  if (errors.length) return { setup, errors };
  const items = setup.items.map(slot => slot && slot.bank === item.bank &&
    slot.kind === item.kind && slot.number === item.number ? null : slot) as unknown as Setup['items'];
  return { setup: { ...setup, items }, errors: [] };
}

export function splitPreview(p1: number, p2: number):
  readonly { region: 'Lower' | 'Middle' | 'Upper'; first: number; last: number }[] {
  if (p2 < p1) return [];
  return [
    { region: 'Lower', first: 21, last: p1 - 1 },
    { region: 'Middle', first: p1, last: p2 - 1 },
    { region: 'Upper', first: p2, last: 108 },
  ];
}

export function updateSetupParameter(setup: Setup, id: string, value: number): Setup {
  const descriptor = findDescriptor(SETUP_DESCRIPTORS, id);
  if (!validateControlValue(descriptor, value).valid) throw new RangeError(`${descriptor.label} is invalid`);
  return { ...setup, params: { ...setup.params, [id]: value } };
}

export function setupParameterErrors(setup: Setup, memory?: DeviceMemory): readonly string[] {
  const relations = validateSetupRelations(setup, memory);
  return relations.map(error => error.message);
}

export function prepareSetupSave(original: Uint8Array, setup: Setup): Uint8Array {
  const memory = decodeDeviceMemory(original);
  const setups = memory.setups.map(candidate => candidate.number === setup.number ? setup : candidate);
  return encodeDeviceMemory({ ...memory, setups }, original);
}

export function tempoDisplay(value: number): string {
  return value >= 40 ? `${value} bpm` : `${value} - tempo source`;
}

export interface SetupEditorController {
  readonly snapshot: import('./diagnostics/capture/controller').CaptureSnapshot;
  onChange(callback: (snapshot: import('./diagnostics/capture/controller').CaptureSnapshot) => void): () => void;
  readAll(): Promise<void>;
  refreshRecord(kind: 'setup', number: number): Promise<void>;
  saveSetup(setup: Setup): Promise<boolean>;
}

export function createSetupEditorPage(controller: SetupEditorController): HTMLElement {
  const section = document.createElement('section');
  section.className = 'capture';
  section.insertAdjacentHTML('afterbegin',
    '<h1>Setup Editor</h1><p>Open a saved image, create a memory image, or refresh from a connected device before editing.</p>');

  const numberSelect = document.createElement('select');
  numberSelect.setAttribute('aria-label', 'Setup number');
  for (let number = 1; number <= 99; number++) {
    const option = document.createElement('option');
    option.value = String(number);
    option.textContent = `Setup ${number}`;
    numberSelect.append(option);
  }
  const refresh = document.createElement('button');
  refresh.textContent = 'Refresh';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const slots = document.createElement('div');
  const parameters = document.createElement('div');
  const save = document.createElement('button');
  save.textContent = 'Save parameters';

  let base: Setup | null = null;
  let draft: Setup | null = null;
  let workspaceId = controller.snapshot.workspaceId;

  const render = (snapshot: import('./diagnostics/capture/controller').CaptureSnapshot): void => {
    if (snapshot.workspaceId !== workspaceId) {
      workspaceId = snapshot.workspaceId;
      base = null;
      draft = null;
    }
    const memory = snapshot.raw ? decodeDeviceMemory(snapshot.raw) : null;
    const number = Number(numberSelect.value);
    const deviceSetup = memory?.setups.find(candidate => candidate.number === number) ?? null;
    if (!draft || (base && deviceSetup && draft.number !== number)) {
      base = deviceSetup;
      draft = deviceSetup ? cloneSetup(deviceSetup) : null;
      numberSelect.value = String(number);
    } else if (deviceSetup && base?.number === number && !isDirty(base, draft)) {
      base = deviceSetup;
      draft = cloneSetup(deviceSetup);
    }

    refresh.disabled = snapshot.busy || snapshot.workspaceMode === 'offline' ||
      snapshot.transportState !== 'ready';
    save.disabled = snapshot.busy || !draft || !isDirty(base, draft);
    status.textContent = snapshot.error ?? snapshot.sessionStatus;

    slots.replaceChildren();
    parameters.replaceChildren();
    if (!draft || !memory) {
      slots.textContent = 'No Setup image loaded.';
      return;
    }

    for (const view of buildSetupSlotViews(draft, memory)) {
      const row = document.createElement('div');
      const item = view.item;
      row.textContent = `${view.index + 1}: ${item ? `${item.bank} ${item.kind} ${item.number}` : 'empty'}${view.lead ? ' [Lead]' : ''}${view.conflict ? ' [same channel]' : ''}`;
      slots.append(row);
    }

    const split = document.createElement('p');
    const p1 = draft.params.P1;
    const p2 = draft.params.P2;
    split.textContent = `Split preview: ${splitPreview(p1, p2).map(region =>
      `${region.region} ${region.first}-${region.last}`).join(' | ')}`;
    parameters.append(split);

    for (const descriptor of SETUP_DESCRIPTORS) {
      const control = descriptorToControl(descriptor);
      const label = document.createElement('label');
      label.textContent = descriptor.label;
      let input: HTMLInputElement | HTMLSelectElement;
      if (descriptor.id === 'P26') {
        input = document.createElement('input');
        input.type = 'number';
        input.min = '1';
        input.max = '999';
        input.value = String(draft.params.P26);
        label.textContent = `${descriptor.label} (1–14 source, 40–999 bpm)`;
      } else if (control.kind === 'select' || control.kind === 'number-or-select') {
        input = document.createElement('select');
        for (const option of control.options) {
          const node = document.createElement('option');
          node.value = String(option.value);
          node.textContent = option.label;
          input.append(node);
        }
        input.value = String(draft.params[descriptor.id as keyof Setup['params']]);
      } else {
        input = document.createElement('input');
        input.type = descriptor.id === 'P10' || descriptor.id === 'P11' || descriptor.id === 'P12' ||
          descriptor.id === 'P13' || descriptor.id === 'P14' ? 'range' : 'number';
        input.min = String(control.min ?? control.numericRanges[0]?.min ?? 0);
        input.max = String(control.max ?? control.numericRanges[0]?.max ?? 999);
        input.value = String(draft.params[descriptor.id as keyof Setup['params']]);
      }
      input.addEventListener('change', () => {
        if (!draft) return;
        const value = Number(input.value);
        try {
          draft = updateSetupParameter(draft, descriptor.id, value);
          save.disabled = !isDirty(base, draft);
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : 'Invalid parameter';
        }
      });
      label.append(document.createTextNode(' '), input);
      parameters.append(label, document.createElement('br'));
    }

    const addKind = document.createElement('select');
    addKind.append(optionNode('instrument', 'Instrument'), optionNode('list', 'MIDI/ARP list'));
    const addBank = document.createElement('select');
    addBank.append(optionNode('main', 'Main'), optionNode('aux', 'Aux'));
    const addNumber = document.createElement('input');
    addNumber.type = 'number';
    addNumber.value = '1';
    const add = document.createElement('button');
    add.textContent = 'Add item';
    add.addEventListener('click', async () => {
      if (!draft) return;
      const kind = addKind.value as 'instrument' | 'list';
      const item: SetupItem = { kind, bank: addBank.value as 'main' | 'aux', number: Number(addNumber.value) };
      const result = addSetupItem(draft, item, memory);
      if (result.errors.length) {
        status.textContent = result.errors.map(error => error.message).join('; ');
        return;
      }
      draft = result.setup;
      if (!await controller.saveSetup(draft)) {
        status.textContent = 'Save failed or write gate blocked the change.';
      } else {
        base = cloneSetup(draft);
        save.disabled = true;
        status.textContent = controller.snapshot.hasPendingChanges
          ? 'Item change staged. Press Write changes to apply it to the device.'
          : 'Item change saved.';
      }
    });
    const deleteNumber = document.createElement('input');
    deleteNumber.type = 'number';
    deleteNumber.value = '1';
    const deleteButton = document.createElement('button');
    deleteButton.textContent = 'Delete item';
    deleteButton.addEventListener('click', async () => {
      if (!draft) return;
      const number = Number(deleteNumber.value);
      const kind = number < 90 ? 'instrument' : 'list';
      const item: SetupItem = { kind, bank: addBank.value as 'main' | 'aux', number };
      const result = deleteSetupItem(draft, item, memory);
      if (result.errors.length) {
        status.textContent = result.errors.map(error => error.message).join('; ');
        return;
      }
      draft = result.setup;
      if (!await controller.saveSetup(draft)) {
        status.textContent = 'Save failed or write gate blocked the change.';
      } else {
        base = cloneSetup(draft);
        save.disabled = true;
        status.textContent = controller.snapshot.hasPendingChanges
          ? 'Item change staged. Press Write changes to apply it to the device.'
          : 'Item change saved.';
      }
    });
    slots.append(addKind, addBank, addNumber, add, deleteNumber, deleteButton);
  };

  numberSelect.addEventListener('change', () => {
    if (base && draft && isDirty(base, draft)) {
      status.textContent = 'Discard or save the current dirty Setup before changing selection.';
      numberSelect.value = String(base.number);
      return;
    }
    base = null;
    draft = null;
    render(controller.snapshot);
  });
  refresh.addEventListener('click', () => void controller.refreshRecord('setup', Number(numberSelect.value)));
  save.addEventListener('click', async () => {
    if (!draft) return;
    const errors = setupParameterErrors(draft);
    if (errors.length) {
      status.textContent = errors.join('; ');
      return;
    }
    if (await controller.saveSetup(draft)) {
      base = cloneSetup(draft);
      status.textContent = controller.snapshot.hasPendingChanges
        ? 'Parameters staged. Press Write changes to apply them to the device.'
        : 'Parameters saved.';
    } else {
      status.textContent = 'Save failed or write gate blocked the change.';
    }
  });

  section.append(numberSelect, refresh, status, slots, parameters, save);
  render(controller.snapshot);
  controller.onChange(render);
  return section;
}

function cloneSetup(setup: Setup): Setup {
  return { ...setup, items: [...setup.items] as Setup['items'], params: { ...setup.params } };
}

function isDirty(base: Setup | null, draft: Setup | null): boolean {
  if (!base || !draft) return false;
  if (base.items.some((item, index) => JSON.stringify(item) !== JSON.stringify(draft.items[index]))) return true;
  return Object.keys(base.params).some(key =>
    base.params[key as keyof Setup['params']] !== draft.params[key as keyof Setup['params']]);
}

function optionNode(value: string, text: string): HTMLOptionElement {
  const node = document.createElement('option');
  node.value = value;
  node.textContent = text;
  return node;
}
