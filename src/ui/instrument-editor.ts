import { decodeDeviceMemory, encodeDeviceMemory } from '../codec/memory';
import type { Bank, DeviceMemory, Instrument } from '../model/models';
import { validateInstrument } from '../model/models';
import { findDescriptor } from '../schema/descriptor';
import { INSTRUMENT_DESCRIPTORS } from '../schema/instrument-b';
import { validateControlValue } from './forms';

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
