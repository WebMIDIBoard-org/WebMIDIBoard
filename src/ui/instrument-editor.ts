import { decodeDeviceMemory, encodeDeviceMemory } from '../codec/memory';
import type { Bank, DeviceMemory, Instrument } from '../model/models';
import { validateInstrument } from '../model/models';
import { findDescriptor } from '../schema/descriptor';
import { INSTRUMENT_DESCRIPTORS } from '../schema/instrument-b';
import { descriptorToControl, validateControlValue } from './forms';
import { DraftRegistry } from './drafts';

export interface InstrumentPickerOption {
  readonly value: number;
  readonly label: string;
}

export interface InstrumentPickerBounds {
  readonly bank: Bank;
  readonly min: number;
  readonly max: number;
}

export const INSTRUMENT_GROUPS = [
  { id: 'core', label: 'Core', ids: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10', 'P11', 'P13', 'P15', 'P45', 'P46', 'P47', 'P48'] },
  { id: 'controller', label: 'Controller', ids: ['P12', 'P14', 'P16', 'P17', 'P18', 'P19', 'P20', 'P43', 'P44'] },
  { id: 'button', label: 'Buttons and pedals', ids: ['P21', 'P22', 'P23', 'P24', 'P25', 'P26', 'P27', 'P28', 'P29', 'P30', 'P31', 'P32', 'P33', 'P34', 'P35', 'P36', 'P37', 'P38', 'P39', 'P40', 'P41', 'P42'] },
] as const;

export function instrumentPickerBounds(bank: Bank): InstrumentPickerBounds {
  if (bank !== 'main' && bank !== 'aux') throw new RangeError('Invalid Instrument bank');
  return { bank, min: 1, max: 89 };
}

export function buildInstrumentPickerOptions(bank: Bank): readonly InstrumentPickerOption[] {
  const bounds = instrumentPickerBounds(bank);
  return Array.from({ length: bounds.max - bounds.min + 1 }, (_, index) => {
    const number = bounds.min + index;
    return { value: number, label: `${bank === 'main' ? 'Main' : 'Aux'} ${number}` };
  });
}

export function instrumentDraftKey(bank: Bank, number: number): string {
  instrumentPickerBounds(bank);
  if (!Number.isInteger(number) || number < 1 || number > 89) throw new RangeError('Instrument number must be from 1 to 89');
  return `${bank}:${number}`;
}

export function cloneInstrument(instrument: Instrument): Instrument {
  return { ...instrument, params: { ...instrument.params } };
}

export function instrumentDraftIsDirty(base: Instrument | null, draft: Instrument | null): boolean {
  if (!base || !draft) return false;
  return Object.keys(base.params).some(id =>
    base.params[id as keyof Instrument['params']] !== draft.params[id as keyof Instrument['params']]);
}

export function instrumentDescriptorCoverage(): readonly string[] {
  return INSTRUMENT_DESCRIPTORS.map(descriptor => descriptor.id);
}

export function updateInstrumentParameter(instrument: Instrument, id: string, value: number): Instrument {
  const descriptor = findDescriptor(INSTRUMENT_DESCRIPTORS, id);
  const validation = validateControlValue(descriptor, value);
  if (!validation.valid) throw new RangeError(validation.message ?? `${descriptor.label} is invalid`);
  return { ...instrument, params: { ...instrument.params, [id]: value } } as Instrument;
}

export function instrumentParameterErrors(instrument: Instrument): readonly string[] {
  return validateInstrument(instrument).map(error => error.message);
}

export function prepareInstrumentSave(original: Uint8Array, instrument: Instrument): Uint8Array {
  const memory = decodeDeviceMemory(original);
  const instruments = memory.instruments.map(candidate =>
    candidate.bank === instrument.bank && candidate.number === instrument.number ? instrument : candidate);
  return encodeDeviceMemory({ ...memory, instruments }, original);
}

export function affectedInstrumentSetups(memory: DeviceMemory, bank: Bank, number: number): readonly number[] {
  return memory.setups.filter(setup => setup.items.some(item =>
    item?.kind === 'instrument' && item.bank === bank && item.number === number))
    .map(setup => setup.number);
}

export function firstUnreferencedInstrument(memory: DeviceMemory, bank: Bank, except: number): number | null {
  for (let number = 1; number <= 89; number++) {
    if (number !== except && affectedInstrumentSetups(memory, bank, number).length === 0) return number;
  }
  return null;
}

export interface InstrumentEditorController {
  readonly snapshot: import('./diagnostics/capture/controller').CaptureSnapshot;
  onChange(callback: (snapshot: import('./diagnostics/capture/controller').CaptureSnapshot) => void): () => void;
  readAll(): Promise<void>;
  refreshRecord(kind: 'instrument', number: number, bank: Bank): Promise<void>;
  saveInstrument(instrument: Instrument): Promise<boolean>;
}

export function createInstrumentEditorPage(controller: InstrumentEditorController): HTMLElement {
  const section = document.createElement('section');
  section.className = 'capture';
  section.insertAdjacentHTML('afterbegin',
    '<h2>Instrument Editor</h2><p>Save drafts to a new number to keep existing Setups unchanged.</p>');

  const bankSelect = document.createElement('select');
  bankSelect.setAttribute('aria-label', 'Instrument bank');
  bankSelect.append(optionNode('main', 'Main'), optionNode('aux', 'Aux'));
  const numberSelect = document.createElement('select');
  numberSelect.setAttribute('aria-label', 'Instrument number');
  const refresh = document.createElement('button');
  refresh.textContent = 'Refresh';
  const discard = document.createElement('button');
  discard.textContent = 'Discard draft';
  const saveAsNew = document.createElement('button');
  saveAsNew.textContent = 'Save as new number';
  const saveOver = document.createElement('button');
  saveOver.textContent = 'Overwrite this number';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const groups = document.createElement('div');

  const registry = new DraftRegistry<Instrument>();
  let base: Instrument | null = null;
  let draft: Instrument | null = null;
  let workspaceId = controller.snapshot.workspaceId;

  const renderPicker = (): void => {
    numberSelect.replaceChildren();
    for (const option of buildInstrumentPickerOptions(bankSelect.value as Bank)) {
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
    const key = instrumentDraftKey(bank, number);
    const deviceInstrument = memory?.instruments.find(instrument =>
      instrument.bank === bank && instrument.number === number) ?? null;
    let registered = registry.get(key);
    if (!registered && deviceInstrument) {
      registry.register(key, `${bank === 'main' ? 'Main' : 'Aux'} ${number}`, deviceInstrument);
      registered = registry.get(key);
    } else if (registered && deviceInstrument && !registry.isDirty(key)) {
      // A clean draft follows refreshed device data. A dirty draft keeps the
      // baseline it was created from, so Discard restores the matching image.
      registry.register(key, `${bank === 'main' ? 'Main' : 'Aux'} ${number}`, deviceInstrument);
      registered = registry.get(key);
    }
    if (registered) draft = cloneInstrument(registered.current);
    base = registered ? cloneInstrument(registered.original) : null;

    refresh.disabled = snapshot.busy || snapshot.workspaceMode === 'offline' ||
      snapshot.transportState !== 'ready';
    discard.disabled = !draft || !instrumentDraftIsDirty(base, draft);
    saveAsNew.disabled = snapshot.busy || !draft || instrumentParameterErrors(draft).length > 0;
    saveOver.disabled = snapshot.busy || !draft || !instrumentDraftIsDirty(base, draft) ||
      instrumentParameterErrors(draft).length > 0;
    status.textContent = snapshot.error ?? snapshot.sessionStatus;
    groups.replaceChildren();
    if (!memory || !draft) {
      groups.textContent = 'No Instrument image loaded.';
      return;
    }

    for (const group of INSTRUMENT_GROUPS) {
      const fieldset = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.textContent = group.label;
      fieldset.append(legend);
      for (const id of group.ids) {
        const descriptor = findDescriptor(INSTRUMENT_DESCRIPTORS, id);
        const control = descriptorToControl(descriptor);
        const label = document.createElement('label');
        label.textContent = descriptor.label;
        const input = control.kind === 'select' || control.kind === 'number-or-select'
          ? document.createElement('select')
          : document.createElement('input');
        if (input instanceof HTMLSelectElement) {
          for (const option of control.options) input.append(optionNode(String(option.value), option.label));
        } else {
          input.type = 'number';
          input.min = String(control.min ?? control.numericRanges[0]?.min ?? 0);
          input.max = String(control.max ?? control.numericRanges[0]?.max ?? 128);
        }
        input.setAttribute('aria-label', descriptor.label);
        input.value = String(draft.params[id as keyof Instrument['params']]);
        input.addEventListener('change', () => {
          if (!draft) return;
          try {
            draft = updateInstrumentParameter(draft, id, Number(input.value));
            registry.update(key, draft);
            discard.disabled = false;
            const errors = instrumentParameterErrors(draft);
            status.textContent = errors.length
              ? `Draft updated. ${errors.join('; ')}`
              : `${descriptor.label} updated in draft.`;
          } catch (error) {
            status.textContent = error instanceof Error ? error.message : 'Invalid parameter';
          }
        });
        label.append(document.createTextNode(' '), input);
        fieldset.append(label, document.createElement('br'));
      }
      groups.append(fieldset);
    }
  };

  bankSelect.addEventListener('change', () => {
    if (draft && instrumentDraftIsDirty(base, draft)) {
      status.textContent = 'Discard the dirty Instrument draft before changing selection.';
      bankSelect.value = base?.bank ?? 'main';
      return;
    }
    renderPicker();
    numberSelect.value = '1';
    base = null;
    draft = null;
    render(controller.snapshot);
  });
  numberSelect.addEventListener('change', () => {
    if (draft && instrumentDraftIsDirty(base, draft)) {
      status.textContent = 'Discard the dirty Instrument draft before changing selection.';
      if (base) numberSelect.value = String(base.number);
      return;
    }
    base = null;
    draft = null;
    render(controller.snapshot);
  });
  discard.addEventListener('click', () => {
    if (!draft) return;
    const key = instrumentDraftKey(bankSelect.value as Bank, Number(numberSelect.value));
    registry.discard(key);
    base = null;
    draft = null;
    render(controller.snapshot);
  });
  saveAsNew.addEventListener('click', async () => {
    if (!draft || !controller.snapshot.raw) return;
    const memory = decodeDeviceMemory(controller.snapshot.raw);
    const target = firstUnreferencedInstrument(memory, draft.bank, draft.number);
    if (target === null) {
      status.textContent = 'No unreferenced Instrument number is available in this bank.';
      return;
    }
    const saved = { ...draft, number: target };
    if (await controller.saveInstrument(saved)) {
      base = cloneInstrument(saved); draft = cloneInstrument(saved); numberSelect.value = String(target);
      registry.register(instrumentDraftKey(saved.bank, target), `${saved.bank} ${target}`, saved);
      status.textContent = controller.snapshot.hasPendingChanges
        ? `Staged as ${saved.bank === 'main' ? 'Main' : 'Aux'} ${target}. Press Write changes to apply it to the device.`
        : `Saved as ${saved.bank === 'main' ? 'Main' : 'Aux'} ${target}.`;
      render(controller.snapshot);
    } else status.textContent = controller.snapshot.error ?? 'Instrument save failed or was blocked.';
  });
  saveOver.addEventListener('click', async () => {
    if (!draft || !controller.snapshot.raw) return;
    const memory = decodeDeviceMemory(controller.snapshot.raw);
    const affected = affectedInstrumentSetups(memory, draft.bank, draft.number);
    if (affected.length && !window.confirm(`Overwrite this Instrument? Setups ${affected.join(', ')} will change.`)) return;
    if (await controller.saveInstrument(draft)) {
      const key = instrumentDraftKey(draft.bank, draft.number);
      registry.commit(key, draft);
      base = cloneInstrument(draft);
      status.textContent = controller.snapshot.hasPendingChanges
        ? `Instrument staged${affected.length ? `. Affected Setups: ${affected.join(', ')}` : ''}. Press Write changes to apply it to the device.`
        : affected.length ? `Saved. Affected Setups: ${affected.join(', ')}.` : 'Instrument saved.';
    } else status.textContent = controller.snapshot.error ?? 'Instrument save failed or was blocked.';
  });
  refresh.addEventListener('click', () => void controller.refreshRecord(
    'instrument',
    Number(numberSelect.value),
    bankSelect.value as Bank,
  ));

  renderPicker();
  numberSelect.value = '1';
  controller.onChange(render);
  section.append(bankSelect, numberSelect, refresh, discard, saveAsNew, saveOver, status, groups);
  return section;
}

function optionNode(value: string, text: string): HTMLOptionElement {
  const node = document.createElement('option');
  node.value = value;
  node.textContent = text;
  return node;
}
