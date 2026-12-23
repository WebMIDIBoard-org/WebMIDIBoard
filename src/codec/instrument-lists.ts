import { readValue, writeValue } from '../schema/descriptor';
import { INSTRUMENT_DESCRIPTORS } from '../schema/instrument-b';
import { ARP_DESCRIPTORS, LIST_DESCRIPTORS } from '../schema/master-list';
import type { ArpNoteList, Instrument, MidiList, StoredList } from '../model/models';
import { validateInstrument, validateList } from '../model/models';

export const INSTRUMENT_RECORD_LENGTH = 32;
export const LIST_RECORD_LENGTH = 30;

function requireLength(record: Uint8Array, length: number, label: string): void {
  if (record.length !== length)
    throw new RangeError(`${label} record must be exactly ${length} bytes`);
}

function requireReference(ref: { bank: unknown; number: unknown }, kind: 'instrument' | 'list'): void {
  if (ref.bank !== 'main' && ref.bank !== 'aux')
    throw new RangeError(`Invalid ${kind} bank`);
  if (!Number.isInteger(ref.number) ||
      (kind === 'instrument' ? (ref.number as number) < 1 || (ref.number as number) > 89
                             : (ref.number as number) < 90 || (ref.number as number) > 99))
    throw new RangeError(`Invalid ${kind} number`);
}

export function decodeInstrument(record: Uint8Array, bank: 'main' | 'aux' = 'main', number = 1): Instrument {
  requireLength(record, INSTRUMENT_RECORD_LENGTH, 'Instrument');
  requireReference({ bank, number }, 'instrument');
  const params: Record<string, number> = {};
  for (const descriptor of INSTRUMENT_DESCRIPTORS)
    params[descriptor.id] = readValue(record, descriptor);
  return { bank, number, params: params as Instrument['params'] };
}

export function encodeInstrument(instrument: Instrument, original?: Uint8Array): Uint8Array;
export function encodeInstrument(original: Uint8Array, instrument: Instrument): Uint8Array;
export function encodeInstrument(
  instrumentOrOriginal: Instrument | Uint8Array,
  originalOrInstrument?: Uint8Array | Instrument,
): Uint8Array {
  const instrument = instrumentOrOriginal instanceof Uint8Array
    ? originalOrInstrument as Instrument
    : instrumentOrOriginal;
  const original = instrumentOrOriginal instanceof Uint8Array
    ? instrumentOrOriginal
    : originalOrInstrument as Uint8Array | undefined;
  if (!instrument || typeof instrument !== 'object')
    throw new RangeError('An Instrument model is required');
  const errors = validateInstrument(instrument);
  if (errors.length)
    throw new RangeError(errors.map(error => `${error.path}: ${error.message}`).join('; '));
  const record = original
    ? new Uint8Array(original)
    : new Uint8Array(INSTRUMENT_RECORD_LENGTH);
  requireLength(record, INSTRUMENT_RECORD_LENGTH, 'Instrument');
  for (const descriptor of INSTRUMENT_DESCRIPTORS)
    writeValue(record, descriptor, instrument.params[descriptor.id as keyof typeof instrument.params]);
  return record;
}

export function decodeMidiList(record: Uint8Array, bank: 'main' | 'aux' = 'main', number = 90): MidiList {
  requireLength(record, LIST_RECORD_LENGTH, 'MIDI list');
  requireReference({ bank, number }, 'list');
  if (record[1] === 99)
    throw new RangeError('Use decodeArpNoteList for a 99-marked arpeggiator list');
  const params: Record<string, number> = {};
  for (const descriptor of LIST_DESCRIPTORS)
    params[descriptor.id] = readValue(record, descriptor);
  if (params.P1 > 28)
    throw new RangeError('Invalid MIDI list byte count');
  return { bank, number, kind: 'midi', params: params as MidiList['params'] };
}

export function decodeArpNoteList(record: Uint8Array, bank: 'main' | 'aux' = 'main', number = 90): ArpNoteList {
  requireLength(record, LIST_RECORD_LENGTH, 'arpeggiator note list');
  requireReference({ bank, number }, 'list');
  if (record[1] !== 99)
    throw new RangeError('Invalid immutable arpeggiator marker');
  const params: Record<string, number> = {};
  for (const descriptor of ARP_DESCRIPTORS)
    params[descriptor.id] = readValue(record, descriptor);
  return { bank, number, kind: 'arp', params: params as ArpNoteList['params'] };
}

export function decodeList(record: Uint8Array, bank: 'main' | 'aux' = 'main', number = 90): StoredList {
  requireLength(record, LIST_RECORD_LENGTH, 'list');
  return record[1] === 99
    ? decodeArpNoteList(record, bank, number)
    : decodeMidiList(record, bank, number);
}

export function encodeMidiList(list: MidiList, original?: Uint8Array): Uint8Array;
export function encodeMidiList(original: Uint8Array, list: MidiList): Uint8Array;
export function encodeMidiList(
  listOrOriginal: MidiList | Uint8Array,
  originalOrList?: Uint8Array | MidiList,
): Uint8Array {
  const list = listOrOriginal instanceof Uint8Array
    ? originalOrList as MidiList
    : listOrOriginal;
  const original = listOrOriginal instanceof Uint8Array
    ? listOrOriginal
    : originalOrList as Uint8Array | undefined;
  if (!list || typeof list !== 'object')
    throw new RangeError('A MIDI list model is required');
  if (list.kind !== 'midi')
    throw new RangeError('A MIDI list model is required');
  const errors = validateList(list);
  if (errors.length)
    throw new RangeError(errors.map(error => `${error.path}: ${error.message}`).join('; '));
  const record = original
    ? new Uint8Array(original)
    : new Uint8Array(LIST_RECORD_LENGTH);
  requireLength(record, LIST_RECORD_LENGTH, 'MIDI list');
  if (record[1] === 99)
    throw new RangeError('Cannot encode a MIDI list over an arpeggiator marker');
  for (const descriptor of LIST_DESCRIPTORS)
    writeValue(record, descriptor, list.params[descriptor.id as keyof typeof list.params]);
  return record;
}

export function encodeArpNoteList(list: ArpNoteList, original?: Uint8Array): Uint8Array;
export function encodeArpNoteList(original: Uint8Array, list: ArpNoteList): Uint8Array;
export function encodeArpNoteList(
  listOrOriginal: ArpNoteList | Uint8Array,
  originalOrList?: Uint8Array | ArpNoteList,
): Uint8Array {
  const list = listOrOriginal instanceof Uint8Array
    ? originalOrList as ArpNoteList
    : listOrOriginal;
  const original = listOrOriginal instanceof Uint8Array
    ? listOrOriginal
    : originalOrList as Uint8Array | undefined;
  if (!list || typeof list !== 'object')
    throw new RangeError('An arpeggiator note list model is required');
  if (list.kind !== 'arp')
    throw new RangeError('An arpeggiator note list model is required');
  const errors = validateList(list);
  if (errors.length)
    throw new RangeError(errors.map(error => `${error.path}: ${error.message}`).join('; '));
  if (list.params.P2 !== 99)
    throw new RangeError('Invalid immutable arpeggiator marker');
  const record = original
    ? new Uint8Array(original)
    : new Uint8Array(LIST_RECORD_LENGTH);
  requireLength(record, LIST_RECORD_LENGTH, 'arpeggiator note list');
  if (!original)
    record[1] = 99;
  if (record[1] !== 99)
    throw new RangeError('Invalid immutable arpeggiator marker');
  for (const descriptor of ARP_DESCRIPTORS) {
    if (descriptor.readOnly)
      continue;
    writeValue(record, descriptor, list.params[descriptor.id as keyof typeof list.params]);
  }
  return record;
}

export function encodeList(list: StoredList, original?: Uint8Array): Uint8Array {
  return list.kind === 'arp'
    ? encodeArpNoteList(list, original)
    : encodeMidiList(list, original);
}

export const decodeInstrumentRecord = decodeInstrument;
export const encodeInstrumentRecord = encodeInstrument;
export const decodeMidiListRecord = decodeMidiList;
export const encodeMidiListRecord = encodeMidiList;
export const decodeArpNoteListRecord = decodeArpNoteList;
export const encodeArpNoteListRecord = encodeArpNoteList;
export const decodeListRecord = decodeList;
export const encodeListRecord = encodeList;
