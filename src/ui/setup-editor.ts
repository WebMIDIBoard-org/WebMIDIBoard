import { decodeDeviceMemory, encodeDeviceMemory } from '../codec/memory';
import type { DeviceMemory, Setup, SetupItem } from '../model/models';
import { SETUP_DESCRIPTORS } from '../schema/setup';
import { findDescriptor } from '../schema/descriptor';
import { validateSetupAdd, validateSetupDelete, validateSetupRelations } from '../validation/cross-field';
import { validateControlValue } from './forms';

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
    { region: 'Lower', first: 21, last: Math.min(p1, p2 - 1) },
    { region: 'Middle', first: p1 + 1, last: p2 - 1 },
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

export function firstUnreferencedSetup(memory: DeviceMemory, except: number): number | null {
  const referenced = new Set(memory.binBanks.flatMap(bank => bank.setups));
  for (let number = 1; number <= 99; number++) {
    if (number !== except && !referenced.has(number)) return number;
  }
  return null;
}

export function tempoDisplay(value: number): string {
  return value >= 40 ? `${value} bpm` : `${value} - tempo source`;
}
