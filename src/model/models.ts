import { contains } from '../schema/descriptor';
import type { Descriptor } from '../schema/descriptor';
import { SETUP_DESCRIPTORS } from '../schema/setup';
import { INSTRUMENT_DESCRIPTORS } from '../schema/instrument-b';
import { ARP_DESCRIPTORS, LIST_DESCRIPTORS, MASTER_DESCRIPTORS } from '../schema/master-list';

export type Bank = 'main' | 'aux';
export interface BankedReference { readonly bank: Bank; readonly number: number }
export type SetupItem = BankedReference & { readonly kind: 'instrument' | 'list' };
export type SetupSlots = readonly [
  SetupItem | null, SetupItem | null, SetupItem | null, SetupItem | null,
  SetupItem | null, SetupItem | null, SetupItem | null, SetupItem | null,
];

type N1to9 = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
type N1to19 = N1to9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19;
type N1to29 = N1to19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29;
type N1to39 = N1to29 | 30 | 31 | 32 | 33 | 34 | 35 | 36 | 37 | 38 | 39;
type N1to48 = N1to39 | 40 | 41 | 42 | 43 | 44 | 45 | 46 | 47 | 48;
export type Parameters<Id extends string> = Readonly<Record<Id, number>>;
export type SetupParameter = 'P1' | 'P2' | 'P10' | 'P11' | 'P12' | 'P13' | 'P14' |
  'P20' | 'P21' | 'P22' | 'P23' | 'P24' | 'P25' | 'P26' | 'P27' | 'P28' | 'P29' | 'P30';
export interface Setup {
  readonly number: number;
  readonly items: SetupSlots;
  readonly params: Parameters<SetupParameter>;
}
export interface Instrument extends BankedReference { readonly params: Parameters<`P${N1to48}`> }
export interface Master { readonly params: Parameters<'MP1' | 'MP2'> }
export interface MidiList extends BankedReference {
  readonly kind: 'midi';
  readonly params: Parameters<`P${N1to29 | 30}`>;
}
export interface ArpNoteList extends BankedReference {
  readonly kind: 'arp';
  readonly params: Parameters<`P${N1to19}` | `P${20 | 21 | 22 | 23 | 24 | 25 | 26 | 27}.${'high' | 'low'}`>;
}
export type StoredList = MidiList | ArpNoteList;
export interface BinBank { readonly number: number; readonly setups: readonly number[] }
export interface DeviceMemory {
  readonly master: Master;
  readonly setups: readonly Setup[];
  readonly instruments: readonly Instrument[];
  readonly lists: readonly StoredList[];
  readonly binBanks: readonly BinBank[];
}

export interface FieldError {
  readonly path: string;
  readonly code: 'range' | 'missing' | 'unknown' | 'shape' | 'readOnly';
  readonly message: string;
}

/** Validate panel values without constructing or writing a device record. */
export function validateParameters(
  params: Readonly<Record<string, number>>, descriptors: readonly Descriptor[], prefix = 'params',
): FieldError[] {
  const errors: FieldError[] = [];
  const ids = new Set(descriptors.map(d => d.id));
  for (const id of Object.keys(params)) {
    if (!ids.has(id)) errors.push({ path: prefix + '.' + id, code: 'unknown', message: 'Unknown parameter' });
  }
  for (const d of descriptors) {
    const value = params[d.id];
    if (value === undefined) errors.push({ path: prefix + '.' + d.id, code: 'missing', message: 'Required parameter' });
    else if (!contains(d.transform.range, value)) errors.push({
      path: prefix + '.' + d.id, code: 'range', message: d.label + ' is outside its allowed range',
    });
  }
  return errors;
}

function numberError(path: string, value: number, min: number, max: number): FieldError[] {
  return Number.isInteger(value) && value >= min && value <= max ? [] :
    [{ path, code: 'range', message: 'Expected an integer from ' + min + ' to ' + max }];
}

export function validateReference(ref: BankedReference, kind: 'instrument' | 'list', path: string): FieldError[] {
  const errors = numberError(path + '.number', ref.number, kind === 'instrument' ? 1 : 90, kind === 'instrument' ? 89 : 99);
  if (ref.bank !== 'main' && ref.bank !== 'aux') errors.push({ path: path + '.bank', code: 'range', message: 'Expected main or aux' });
  return errors;
}

export function validateSetup(setup: Setup): FieldError[] {
  const errors = numberError('number', setup.number, 1, 99);
  if (setup.items.length !== 8) errors.push({ path: 'items', code: 'shape', message: 'Expected eight positional slots' });
  setup.items.forEach((item, i) => {
    if (item) errors.push(...validateReference(item, item.kind, 'items.' + i));
  });
  return [...errors, ...validateParameters(setup.params, SETUP_DESCRIPTORS)];
}

export function validateInstrument(instrument: Instrument): FieldError[] {
  const errors = [...validateReference(instrument, 'instrument', 'instrument'),
    ...validateParameters(instrument.params, INSTRUMENT_DESCRIPTORS)];
  const p5 = instrument.params.P5;
  const p6 = instrument.params.P6;
  if (p5 !== undefined && p6 !== undefined && (p5 === 0) !== (p6 === 0)) {
    errors.push({
      path: 'params.P5/P6',
      code: 'shape',
      message: 'P5 and P6 must both be zero or both be nonzero because they share the mode-send enable',
    });
  }
  return errors;
}

export function validateMaster(master: Master): FieldError[] {
  return validateParameters(master.params, MASTER_DESCRIPTORS);
}

export function validateList(list: StoredList): FieldError[] {
  const errors = validateReference(list, 'list', 'list');
  errors.push(...validateParameters(list.params, list.kind === 'arp' ? ARP_DESCRIPTORS : LIST_DESCRIPTORS));
  if (list.kind === 'midi' && list.params.P2 === 99)
    errors.push({ path: 'params.P2', code: 'shape', message: '99 identifies an arp note list' });
  return errors;
}

export function validateBinBank(bank: BinBank): FieldError[] {
  const errors = numberError('number', bank.number, 1, 3);
  if (bank.setups.length !== 10) errors.push({ path: 'setups', code: 'shape', message: 'Expected ten bins' });
  bank.setups.forEach((n, i) => errors.push(...numberError('setups.' + i, n, 1, 99)));
  return errors;
}

export function validateDeviceMemory(memory: DeviceMemory): FieldError[] {
  const errors = validateMaster(memory.master).map(e => ({ ...e, path: 'master.' + e.path }));
  const groups = [
    ['setups', memory.setups, 99, validateSetup],
    ['instruments', memory.instruments, 178, validateInstrument],
    ['lists', memory.lists, 20, validateList],
    ['binBanks', memory.binBanks, 3, validateBinBank],
  ] as const;
  for (const [name, records, count] of groups) {
    if (records.length !== count) errors.push({ path: name, code: 'shape', message: 'Expected ' + count + ' records' });
    const seen = new Set<string>();
    records.forEach((record, i) => {
      const key = ('bank' in record ? record.bank + ':' : '') + record.number;
      if (seen.has(key)) errors.push({ path: name + '.' + i, code: 'shape', message: 'Duplicate record address' });
      seen.add(key);
    });
  }
  memory.setups.forEach((r, i) => errors.push(...validateSetup(r).map(e => ({ ...e, path: 'setups.' + i + '.' + e.path }))));
  memory.instruments.forEach((r, i) => errors.push(...validateInstrument(r).map(e => ({ ...e, path: 'instruments.' + i + '.' + e.path }))));
  memory.lists.forEach((r, i) => errors.push(...validateList(r).map(e => ({ ...e, path: 'lists.' + i + '.' + e.path }))));
  memory.binBanks.forEach((r, i) => errors.push(...validateBinBank(r).map(e => ({ ...e, path: 'binBanks.' + i + '.' + e.path }))));
  return errors;
}
