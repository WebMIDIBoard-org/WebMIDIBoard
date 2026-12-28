import { validateDeviceMemory } from '../model/models';
import type {
  ArpNoteList,
  DeviceMemory,
  Instrument,
  MidiList,
  Setup,
  SetupSlots,
  StoredList,
} from '../model/models';
import { CHECKSUM_COVERED, CHECKSUM_OFFSET, NVRAM_SIZE, computeNvrsumRange, nvrsumMatches } from '../sysex/checksum';
import {
  INSTRUMENT_RECORD_LENGTH,
  LIST_RECORD_LENGTH,
  decodeInstrument,
  decodeList,
  encodeArpNoteList,
  encodeInstrument,
  encodeList,
  encodeMidiList,
} from './instrument-lists';
import { INSTRUMENT_DESCRIPTORS } from '../schema/instrument-b';
import { LIST_DESCRIPTORS } from '../schema/master-list';
import { SETUP_DESCRIPTORS } from '../schema/setup';
import {
  MASTER_RECORD_LENGTH,
  SETUP_RECORD_LENGTH,
  decodeMaster,
  decodeSetup,
  encodeMaster,
  encodeSetup,
} from './setup-master';

const BIN_BANK_COUNT = 3;
const BIN_BANK_LENGTH = 10;
const SETUP_COUNT = 99;
const LISTS_PER_BANK = 10;
const INSTRUMENTS_PER_BANK = 89;

const BIN_BANKS_OFFSET = 0;
const MASTER_OFFSET = BIN_BANKS_OFFSET + BIN_BANK_COUNT * BIN_BANK_LENGTH;
const SETUPS_OFFSET = MASTER_OFFSET + MASTER_RECORD_LENGTH;
const MAIN_LISTS_OFFSET = SETUPS_OFFSET + SETUP_COUNT * SETUP_RECORD_LENGTH;
const AUX_LISTS_OFFSET = MAIN_LISTS_OFFSET + LISTS_PER_BANK * LIST_RECORD_LENGTH;
const MAIN_INSTRUMENTS_OFFSET = AUX_LISTS_OFFSET + LISTS_PER_BANK * LIST_RECORD_LENGTH;
const AUX_INSTRUMENTS_OFFSET = MAIN_INSTRUMENTS_OFFSET + INSTRUMENTS_PER_BANK * INSTRUMENT_RECORD_LENGTH;

export type MemoryRecordKind = 'master' | 'setup' | 'list' | 'instrument';

export interface MemoryRecordRange {
  readonly offset: number;
  readonly length: number;
  readonly kind: MemoryRecordKind;
  readonly bank?: 'main' | 'aux';
  readonly number: number;
}

/** Return the byte range for one stored record in the 8192-byte image. */
export function memoryRecordRange(
  kind: MemoryRecordKind,
  number = 1,
  bank: 'main' | 'aux' = 'main',
): MemoryRecordRange {
  if (!Number.isInteger(number)) throw new RangeError('Record number must be an integer');
  if (kind === 'master') {
    if (number !== 1) throw new RangeError('Master record number must be 1');
    return { kind, number, offset: MASTER_OFFSET, length: MASTER_RECORD_LENGTH };
  }
  if (kind === 'setup') {
    if (number < 1 || number > SETUP_COUNT) throw new RangeError('Setup number must be 1–99');
    return { kind, number, offset: SETUPS_OFFSET + (number - 1) * SETUP_RECORD_LENGTH, length: SETUP_RECORD_LENGTH };
  }
  if (kind === 'list') {
    if (bank !== 'main' && bank !== 'aux') throw new RangeError('Invalid list bank');
    if (number < 90 || number > 99) throw new RangeError('List number must be 90–99');
    return {
      kind,
      bank,
      number,
      offset: bankOffset(bank, MAIN_LISTS_OFFSET, AUX_LISTS_OFFSET) + (number - 90) * LIST_RECORD_LENGTH,
      length: LIST_RECORD_LENGTH,
    };
  }
  if (kind === 'instrument') {
    if (bank !== 'main' && bank !== 'aux') throw new RangeError('Invalid Instrument bank');
    if (number < 1 || number > INSTRUMENTS_PER_BANK) throw new RangeError('Instrument number must be 1–89');
    return {
      kind,
      bank,
      number,
      offset: bankOffset(bank, MAIN_INSTRUMENTS_OFFSET, AUX_INSTRUMENTS_OFFSET) +
        (number - 1) * INSTRUMENT_RECORD_LENGTH,
      length: INSTRUMENT_RECORD_LENGTH,
    };
  }
  throw new RangeError(`Unknown record kind: ${String(kind)}`);
}

function requireImageLength(image: Uint8Array): void {
  if (image.length !== NVRAM_SIZE)
    throw new RangeError(`Device memory must be exactly ${NVRAM_SIZE} bytes`);
}

function requireValidMemory(memory: DeviceMemory): void {
  const errors = validateDeviceMemory(memory);
  if (errors.length)
    throw new RangeError(errors.map(error => `${error.path}: ${error.message}`).join('; '));
}

function sameParams(
  left: Readonly<Record<string, number>>,
  right: Readonly<Record<string, number>>,
): boolean {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every(key => Object.is(left[key], right[key]));
}

function sameSetup(left: Setup, right: Setup): boolean {
  return left.number === right.number &&
    left.items.length === right.items.length &&
    left.items.every((item, index) => {
      const other = right.items[index];
      return item === null
        ? other === null
        : other !== null && item.kind === other.kind &&
          item.bank === other.bank && item.number === other.number;
    }) &&
    sameParams(left.params, right.params);
}

function sameInstrument(left: Instrument, right: Instrument): boolean {
  return left.bank === right.bank && left.number === right.number &&
    sameParams(left.params, right.params);
}

function sameList(left: StoredList, right: StoredList): boolean {
  return left.kind === right.kind && left.bank === right.bank &&
    left.number === right.number && sameParams(left.params, right.params);
}

function sameMaster(
  left: DeviceMemory['master'],
  right: DeviceMemory['master'],
): boolean {
  return sameParams(left.params, right.params);
}

function bankOffset(bank: 'main' | 'aux', mainOffset: number, auxOffset: number): number {
  return bank === 'main' ? mainOffset : auxOffset;
}

function listOffset(list: StoredList): number {
  return bankOffset(list.bank, MAIN_LISTS_OFFSET, AUX_LISTS_OFFSET) +
    (list.number - 90) * LIST_RECORD_LENGTH;
}

function instrumentOffset(instrument: Instrument): number {
  return bankOffset(instrument.bank, MAIN_INSTRUMENTS_OFFSET, AUX_INSTRUMENTS_OFFSET) +
    (instrument.number - 1) * INSTRUMENT_RECORD_LENGTH;
}

function recordAt(image: Uint8Array, offset: number, length: number): Uint8Array {
  return image.subarray(offset, offset + length);
}

function decodeLists(image: Uint8Array, bank: 'main' | 'aux', offset: number): StoredList[] {
  return Array.from({ length: LISTS_PER_BANK }, (_, index) =>
    decodeList(recordAt(image, offset + index * LIST_RECORD_LENGTH, LIST_RECORD_LENGTH), bank, index + 90));
}

function decodeInstruments(
  image: Uint8Array,
  bank: 'main' | 'aux',
  offset: number,
): Instrument[] {
  return Array.from({ length: INSTRUMENTS_PER_BANK }, (_, index) =>
    decodeInstrument(
      recordAt(image, offset + index * INSTRUMENT_RECORD_LENGTH, INSTRUMENT_RECORD_LENGTH),
      bank,
      index + 1,
    ));
}

/** Decode a complete, checksum-valid 8192-byte device-memory image. */
export function decodeDeviceMemory(image: Uint8Array): DeviceMemory {
  requireImageLength(image);
  if (!nvrsumMatches(image))
    throw new RangeError('Device memory NVRCSUM checksum mismatch');

  const binBanks = Array.from({ length: BIN_BANK_COUNT }, (_, index) => ({
    number: index + 1,
    setups: Array.from(
      image.subarray(
        BIN_BANKS_OFFSET + index * BIN_BANK_LENGTH,
        BIN_BANKS_OFFSET + (index + 1) * BIN_BANK_LENGTH,
      ),
      storedSetup => storedSetup + 1,
    ),
  }));
  const setups = Array.from({ length: SETUP_COUNT }, (_, index) =>
    decodeSetup(
      recordAt(image, SETUPS_OFFSET + index * SETUP_RECORD_LENGTH, SETUP_RECORD_LENGTH),
      index + 1,
    ));
  const memory: DeviceMemory = {
    master: decodeMaster(recordAt(image, MASTER_OFFSET, MASTER_RECORD_LENGTH)),
    setups,
    lists: [
      ...decodeLists(image, 'main', MAIN_LISTS_OFFSET),
      ...decodeLists(image, 'aux', AUX_LISTS_OFFSET),
    ],
    instruments: [
      ...decodeInstruments(image, 'main', MAIN_INSTRUMENTS_OFFSET),
      ...decodeInstruments(image, 'aux', AUX_INSTRUMENTS_OFFSET),
    ],
    binBanks,
  };
  requireValidMemory(memory);
  return memory;
}

/**
 * Encode an edited memory view over its original image, preserving untouched
 * bytes and regenerating the region checksum.
 */
export function encodeDeviceMemory(memory: DeviceMemory, original: Uint8Array): Uint8Array {
  requireImageLength(original);
  const originalMemory = decodeDeviceMemory(original);
  requireValidMemory(memory);

  const output = new Uint8Array(original);
  if (!sameMaster(memory.master, originalMemory.master))
    output.set(encodeMaster(memory.master, recordAt(original, MASTER_OFFSET, MASTER_RECORD_LENGTH)), MASTER_OFFSET);

  for (const setup of memory.setups) {
    const offset = SETUPS_OFFSET + (setup.number - 1) * SETUP_RECORD_LENGTH;
    const originalRecord = recordAt(original, offset, SETUP_RECORD_LENGTH);
    if (!sameSetup(setup, decodeSetup(originalRecord, setup.number)))
      output.set(encodeSetup(setup, originalRecord), offset);
  }

  for (const list of memory.lists) {
    const offset = listOffset(list);
    const originalRecord = recordAt(original, offset, LIST_RECORD_LENGTH);
    const originalList = decodeList(originalRecord, list.bank, list.number);
    if (!sameList(list, originalList)) {
      output.set(
        list.kind === originalList.kind ? encodeList(list, originalRecord) : encodeList(list),
        offset,
      );
    }
  }

  for (const instrument of memory.instruments) {
    const offset = instrumentOffset(instrument);
    const originalRecord = recordAt(original, offset, INSTRUMENT_RECORD_LENGTH);
    if (!sameInstrument(
      instrument,
      decodeInstrument(originalRecord, instrument.bank, instrument.number),
    ))
      output.set(encodeInstrument(instrument, originalRecord), offset);
  }

  for (const bank of memory.binBanks) {
    const offset = BIN_BANKS_OFFSET + (bank.number - 1) * BIN_BANK_LENGTH;
    bank.setups.forEach((setup, index) => {
      output[offset + index] = setup - 1;
    });
  }

  const checksum = computeNvrsumRange(output, 0, CHECKSUM_COVERED);
  output[CHECKSUM_OFFSET] = checksum & 0xff;
  output[CHECKSUM_OFFSET + 1] = checksum >> 8;
  return output;
}

function defaultParameters(descriptors: readonly { id: string; transform: { range: { min: number } } }[]):
  Record<string, number> {
  return Object.fromEntries(descriptors.map(descriptor => [descriptor.id, descriptor.transform.range.min]));
}

/** Create a valid starter image for editing without a connected device. */
export function createNewDeviceMemoryImage(): Uint8Array {
  const image = new Uint8Array(NVRAM_SIZE);
  image.set(Array.from({ length: 30 }, (_, index) => index), BIN_BANKS_OFFSET);

  image.set(encodeMaster({ params: { MP1: 99, MP2: 0 } }), MASTER_OFFSET);

  const setupParams = {
    ...defaultParameters(SETUP_DESCRIPTORS),
    P1: 21,
    P2: 108,
    P25: 0,
    P26: 40,
    P29: 88,
  } as Setup['params'];
  const items: SetupSlots = [
    { kind: 'instrument', bank: 'main', number: 1 },
    null,
    null,
    null,
    null,
    null,
    null,
    null,
  ];
  for (let number = 1; number <= SETUP_COUNT; number++) {
    image.set(
      encodeSetup({ number, items, params: setupParams }),
      SETUPS_OFFSET + (number - 1) * SETUP_RECORD_LENGTH,
    );
  }

  const instrumentParams = {
    ...defaultParameters(INSTRUMENT_DESCRIPTORS),
    P7: 1,
    P8: 1,
    P9: 1,
    P47: 100,
  } as Instrument['params'];
  for (const bank of ['main', 'aux'] as const) {
    for (let number = 1; number <= INSTRUMENTS_PER_BANK; number++) {
      image.set(
        encodeInstrument({ bank, number, params: instrumentParams }),
        memoryRecordRange('instrument', number, bank).offset,
      );
    }

    const listParams = defaultParameters(LIST_DESCRIPTORS) as MidiList['params'];
    for (let number = 90; number <= 99; number++) {
      image.set(
        encodeList({ bank, number, kind: 'midi', params: listParams }),
        listOffset({ bank, number, kind: 'midi', params: listParams }),
      );
    }
  }

  image.set([0x4b, 0x4d, 0x53, 0x49], 8110);
  const checksum = computeNvrsumRange(image, 0, CHECKSUM_COVERED);
  image[CHECKSUM_OFFSET] = checksum & 0xff;
  image[CHECKSUM_OFFSET + 1] = checksum >> 8;
  decodeDeviceMemory(image);
  return image;
}

/** Replace a list slot's format, clearing unused bytes and preserving the rest of the image. */
export function replaceDeviceMemoryList(image: Uint8Array, list: StoredList): Uint8Array {
  decodeDeviceMemory(image);
  const range = memoryRecordRange('list', list.number, list.bank);
  const output = Uint8Array.from(image);
  const record = list.kind === 'arp'
    ? encodeArpNoteList(list as ArpNoteList)
    : encodeMidiList(list as MidiList);
  output.set(record, range.offset);
  const checksum = computeNvrsumRange(output, 0, CHECKSUM_COVERED);
  output[CHECKSUM_OFFSET] = checksum & 0xff;
  output[CHECKSUM_OFFSET + 1] = checksum >> 8;
  decodeDeviceMemory(output);
  return output;
}
