import {
  decodeDeviceMemory,
  decodeInstrument,
  decodeList,
  decodeMaster,
  decodeSetup,
  encodeDeviceMemory,
} from './codec';
import { memoryRecordRange, type MemoryRecordKind } from './codec/memory';
import type { ArpNoteList, Bank, DeviceMemory, Instrument, Setup, StoredList } from './model/models';
import { validateDeviceMemory, validateList } from './model/models';
import { buildWrite, decodeBulkDump, EOX, HEADER_SIZE, MANUFACTURER_ID, MSG_WRITE,
  PRODUCT_ID, REGION_START, SOX, unpackNibbles } from './sysex';
import { encodeBulkDump } from './sysex/dump';
import { NVRAM_SIZE, nvrsumMatches } from './sysex/checksum';
import { encodeBackupJson } from './backup-formats';

export type TransferCategory = 'master' | 'setup' | 'instrument' | 'midi-list' | 'arp-list';

export interface TransferRecord {
  readonly id: string;
  readonly category: TransferCategory;
  readonly bank?: Bank;
  readonly number: number;
  readonly bytes: Uint8Array;
  readonly declaredCount?: number;
}

export type ParsedTransfer =
  | { readonly kind: 'full-memory'; readonly image: Uint8Array }
  | { readonly kind: 'records'; readonly records: readonly TransferRecord[] };

export interface MidiNoteEvent {
  readonly note: number;
  readonly velocity: number;
}

export interface TransferDestination {
  readonly number: number;
  readonly bank?: Bank;
}

export class TransferFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransferFormatError';
  }
}

function categoryFor(kind: MemoryRecordKind, bytes: Uint8Array): TransferCategory {
  if (kind === 'master') return 'master';
  if (kind === 'setup') return 'setup';
  if (kind === 'instrument') return 'instrument';
  return bytes[1] === 99 ? 'arp-list' : 'midi-list';
}

function recordId(category: TransferCategory, bank: Bank | undefined, number: number): string {
  return `${category}:${bank ?? ''}:${number}`;
}

function physicalRecordId(record: Pick<TransferRecord, 'category' | 'bank' | 'number'>): string {
  const family = record.category === 'midi-list' || record.category === 'arp-list' ? 'list' : record.category;
  return `${family}:${record.bank ?? ''}:${record.number}`;
}

function recordRangeFor(record: Pick<TransferRecord, 'category' | 'bank' | 'number'>) {
  if (record.category === 'master') return memoryRecordRange('master');
  if (record.category === 'setup') return memoryRecordRange('setup', record.number);
  if (!record.bank) throw new TransferFormatError('A bank is required for banked records.');
  return memoryRecordRange(record.category === 'instrument' ? 'instrument' : 'list', record.number, record.bank);
}

export function sanitizeExportName(name: string, fallback: string): string {
  const basename = name.trim().replace(/[\\/]+/g, '-').replace(/\.[a-zA-Z0-9]{1,8}$/, '');
  const cleaned = basename.replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 64);
  return cleaned || fallback;
}

export function exportRecordSysex(
  image: Uint8Array,
  records: readonly Pick<TransferRecord, 'category' | 'bank' | 'number'>[],
  name: string,
  mp2 = 0,
): { readonly name: string; readonly mime: string; readonly data: Uint8Array } {
  if (records.length === 0) throw new TransferFormatError('Choose at least one record to export.');
  if (image.length !== NVRAM_SIZE || !nvrsumMatches(image)) {
    throw new TransferFormatError('Read a complete, checksum-valid memory image before exporting records.');
  }
  for (const record of records) {
    if (record.category === 'midi-list' || record.category === 'arp-list') {
      const range = recordRangeFor(record);
      if ((image[range.offset + 1] === 99) !== (record.category === 'arp-list')) {
        throw new TransferFormatError(`The selected slot is not a ${record.category === 'arp-list' ? 'Arpeggiator Note List' : 'MIDI List'}.`);
      }
    }
  }
  const messages = records.map((record) => {
    const range = recordRangeFor(record);
    return buildWrite(REGION_START + range.offset, image.subarray(range.offset, range.offset + range.length), mp2);
  });
  const length = messages.reduce((total, message) => total + message.length, 0);
  const data = new Uint8Array(length);
  let offset = 0;
  for (const message of messages) {
    data.set(message, offset);
    offset += message.length;
  }
  const fallback = records.length === 1
    ? `${records[0].category}-${records[0].number}`
    : 'midiboard-records';
  return { name: `${sanitizeExportName(name, fallback)}.syx`, mime: 'application/octet-stream', data };
}

export function exportFullMemory(
  image: Uint8Array,
  format: 'syx' | 'bin' | 'json',
  name: string,
  mp2 = 0,
): { readonly name: string; readonly mime: string; readonly data: Uint8Array | string } {
  decodeDeviceMemory(image);
  const base = sanitizeExportName(name, 'midiboard-memory');
  if (format === 'json') {
    return { name: `${base}.json`, mime: 'application/json', data: encodeBackupJson(image) };
  }
  if (format === 'bin') {
    return { name: `${base}.bin`, mime: 'application/octet-stream', data: Uint8Array.from(image) };
  }
  return { name: `${base}.syx`, mime: 'application/octet-stream', data: encodeBulkDump(image, mp2) };
}

function decodeWriteMessage(message: Uint8Array): { address: number; bytes: Uint8Array } {
  if (message.length < 14 || message[0] !== SOX || message[1] !== MANUFACTURER_ID ||
      message[2] > 0x7f || message[3] !== PRODUCT_ID || message[4] !== MSG_WRITE ||
      message[message.length - 1] !== EOX) {
    throw new TransferFormatError('Expected a complete MIDIBoard Write Memory SysEx message.');
  }
  let fields: Uint8Array;
  let bytes: Uint8Array;
  try {
    fields = unpackNibbles(message.subarray(HEADER_SIZE, HEADER_SIZE + 8));
    bytes = unpackNibbles(message.subarray(HEADER_SIZE + 8, message.length - 1));
  } catch (error) {
    throw new TransferFormatError(error instanceof Error ? error.message : 'Malformed SysEx nibble data.');
  }
  const address = (fields[0] << 8) | fields[1];
  const count = (fields[2] << 8) | fields[3];
  if (count === 0 || bytes.length !== count || message.length !== 14 + 2 * count) {
    throw new TransferFormatError('Write Memory count does not match the SysEx payload.');
  }
  return { address, bytes };
}

function splitSysexMessages(data: Uint8Array): Uint8Array[] {
  const messages: Uint8Array[] = [];
  let offset = 0;
  while (offset < data.length) {
    if (data[offset] !== SOX) throw new TransferFormatError(`Unexpected data at SysEx file offset ${offset}.`);
    let end = offset + 1;
    while (end < data.length && data[end] !== EOX) end++;
    if (end === data.length) throw new TransferFormatError('SysEx file ends before the message terminator.');
    messages.push(data.slice(offset, end + 1));
    offset = end + 1;
  }
  if (messages.length === 0) throw new TransferFormatError('The SysEx file is empty.');
  return messages;
}

function locateRecord(offset: number, length: number): {
  kind: MemoryRecordKind;
  bank?: Bank;
  number: number;
} {
  const candidates: Array<{ kind: MemoryRecordKind; bank?: Bank; number: number }> = [
    { kind: 'master', number: 1 },
    ...Array.from({ length: 99 }, (_, index) => ({ kind: 'setup' as const, number: index + 1 })),
    ...(['main', 'aux'] as const).flatMap(bank => [
      ...Array.from({ length: 10 }, (_, index) => ({ kind: 'list' as const, bank, number: index + 90 })),
      ...Array.from({ length: 89 }, (_, index) => ({ kind: 'instrument' as const, bank, number: index + 1 })),
    ]),
  ];
  const match = candidates.find((candidate) => {
    const range = candidate.kind === 'master'
      ? memoryRecordRange('master')
      : memoryRecordRange(candidate.kind, candidate.number, candidate.bank ?? 'main');
    return range.offset === offset && range.length === length;
  });
  if (!match) {
    throw new TransferFormatError('Only complete Master, Setup, Instrument, and list records can be imported.');
  }
  return match;
}

function validateRecord(record: TransferRecord): void {
  try {
    if (record.category === 'master') {
      decodeMaster(record.bytes);
      return;
    }
    if (record.category === 'setup') {
      decodeSetup(record.bytes, record.number);
      return;
    }
    if (!record.bank) throw new TransferFormatError('A bank is required for banked records.');
    if (record.category === 'instrument') {
      decodeInstrument(record.bytes, record.bank, record.number);
      return;
    }
    const bytes = Uint8Array.from(record.bytes);
    if (record.category === 'midi-list') bytes[0] = Math.min(bytes[0], 28);
    else bytes[0] = Math.min(bytes[0], 16);
    const list = decodeList(bytes, record.bank, record.number);
    const errors = validateList(list);
    if (errors.length) throw new TransferFormatError(errors.map(error => error.message).join('; '));
    if (record.category === 'arp-list') {
      const notes = bytes.subarray(2, 18);
      if (Array.from(notes).some(note => note !== 0 && (note < 21 || note > 108))) {
        throw new TransferFormatError('Arpeggiator notes must be 00H (unused) or MIDI note values 21–108.');
      }
      if ((record.declaredCount ?? 0) <= 16 &&
          bytes[0] !== Array.from(notes).filter(note => note !== 0).length) {
        throw new TransferFormatError('Arpeggiator note count does not match the stored note entries.');
      }
    }
  } catch (error) {
    if (error instanceof TransferFormatError) throw error;
    throw new TransferFormatError(error instanceof Error ? error.message : 'Invalid record data.');
  }
}

export function parseSysexTransfer(data: Uint8Array): ParsedTransfer {
  const messages = splitSysexMessages(data);
  if (messages.length === 1) {
    const dump = decodeBulkDump(messages[0]);
    if (dump.class === 'v3' || dump.class === 'v2x') {
      if (dump.class === 'v2x') throw new TransferFormatError('MIDIBoard v2.x full-memory dumps are not supported.');
      if (!dump.checksumOk) throw new TransferFormatError('Full-memory SysEx checksum mismatch.');
      return { kind: 'full-memory', image: dump.data };
    }
  }
  const records: TransferRecord[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    const { address, bytes } = decodeWriteMessage(message);
    if (address < REGION_START || address + bytes.length > REGION_START + 8192) {
      throw new TransferFormatError('Write Memory record is outside the MIDIBoard Setup-memory region.');
    }
    const location = locateRecord(address - REGION_START, bytes.length);
    const category = categoryFor(location.kind, bytes);
    const record: TransferRecord = {
      id: recordId(category, location.bank, location.number),
      category,
      bank: location.bank,
      number: location.number,
      bytes,
      ...(category === 'midi-list' || category === 'arp-list' ? { declaredCount: bytes[0] } : {}),
    };
    validateRecord(record);
    const physicalId = physicalRecordId(record);
    if (seen.has(physicalId)) throw new TransferFormatError(`Duplicate ${category} ${location.bank ?? ''} ${location.number} in the file.`);
    seen.add(physicalId);
    records.push(record);
  }
  return { kind: 'records', records };
}

export function recordNeedsValidation(record: TransferRecord): boolean {
  const limit = record.category === 'midi-list' ? 28 : record.category === 'arp-list' ? 16 : Infinity;
  return (record.declaredCount ?? 0) > limit;
}

export function normalizeImportedRecord(record: TransferRecord, values: readonly number[]): TransferRecord {
  if (record.category !== 'midi-list' && record.category !== 'arp-list') {
    throw new TransferFormatError('Only MIDI and Arpeggiator lists can be edited during import.');
  }
  const limit = record.category === 'midi-list' ? 28 : 16;
  if (values.length > limit) throw new TransferFormatError(`Use no more than ${limit} entries.`);
  const bytes = Uint8Array.from(record.bytes);
  if (record.category === 'midi-list') {
    if (values.some(value => !Number.isInteger(value) || value < 0 || value > 0xff)) {
      throw new TransferFormatError('MIDI list entries must be bytes from 00H to FFH.');
    }
    bytes[0] = values.length;
    bytes.fill(0, 2, 30);
    bytes.set(values, 2);
  } else {
    if (values.some(value => !Number.isInteger(value) || (value !== 0 && (value < 21 || value > 108)))) {
      throw new TransferFormatError('Arpeggiator notes must be 0 (unused) or MIDI note numbers 21–108.');
    }
    bytes[0] = values.filter(value => value !== 0).length;
    bytes.fill(0, 2, 18);
    bytes.set(values, 2);
  }
  const normalized: TransferRecord = {
    ...record,
    bytes,
    declaredCount: bytes[0],
  };
  validateRecord(normalized);
  return normalized;
}

export function truncateImportedRecord(record: TransferRecord): TransferRecord {
  if (record.category === 'midi-list') {
    return normalizeImportedRecord(record, Array.from(record.bytes.subarray(2, 30)));
  }
  if (record.category === 'arp-list') {
    const notes = Array.from(record.bytes.subarray(2, 18)).filter(note => note !== 0).slice(0, 16);
    return normalizeImportedRecord(record, notes);
  }
  return record;
}

export function emptySetupDestinations(memory: DeviceMemory): number[] {
  return memory.setups.filter(setup => setup.items.every(item => item === null)).map(setup => setup.number);
}

export function emptyInstrumentDestinations(memory: DeviceMemory, bank: Bank): number[] {
  const referenced = new Set<number>();
  for (const setup of memory.setups) {
    for (const item of setup.items) {
      if (item?.kind === 'instrument' && item.bank === bank) referenced.add(item.number);
    }
  }
  return memory.instruments.filter(instrument => instrument.bank === bank && !referenced.has(instrument.number))
    .map(instrument => instrument.number);
}

export function recommendedDestination(
  memory: DeviceMemory,
  record: TransferRecord,
  reserved: ReadonlySet<string> = new Set(),
): TransferDestination {
  if (record.category === 'setup') {
    const number = emptySetupDestinations(memory).find(candidate => !reserved.has(`setup::${candidate}`));
    return { number: number ?? record.number };
  }
  if (record.category === 'instrument' && record.bank) {
    const number = emptyInstrumentDestinations(memory, record.bank)
      .find(candidate => !reserved.has(`instrument:${record.bank}:${candidate}`));
    return { number: number ?? record.number, bank: record.bank };
  }
  return { number: record.number, bank: record.bank };
}

function destinationKey(category: TransferCategory, destination: TransferDestination): string {
  const family = category === 'midi-list' || category === 'arp-list' ? 'list' : category;
  return `${family}:${destination.bank ?? ''}:${destination.number}`;
}

export function mergeImportedRecords(
  image: Uint8Array,
  records: readonly TransferRecord[],
  destinations: ReadonlyMap<string, TransferDestination>,
): Uint8Array {
  if (records.length === 0) throw new TransferFormatError('The import contains no records.');
  const memory = decodeDeviceMemory(image);
  const usedTargets = new Set<string>();
  const instrumentDestinations = new Map<string, TransferDestination>();
  for (const record of records) {
    const destination = destinations.get(record.id) ?? { number: record.number, bank: record.bank };
    const targetKey = destinationKey(record.category, destination);
    if (usedTargets.has(targetKey)) throw new TransferFormatError('Two imported records cannot use the same destination.');
    usedTargets.add(targetKey);
    if (record.category === 'instrument' && record.bank) {
      instrumentDestinations.set(`${record.bank}:${record.number}`, destination);
    }
  }
  const setups = [...memory.setups];
  const instruments = [...memory.instruments];
  const lists = [...memory.lists];
  let master = memory.master;
  for (const record of records) {
    const destination = destinations.get(record.id) ?? { number: record.number, bank: record.bank };
    validateRecord(record);
    if (record.category === 'master') {
      master = decodeMaster(record.bytes);
    } else if (record.category === 'setup') {
      let setup: Setup = decodeSetup(record.bytes, record.number);
      setup = {
        ...setup,
        number: destination.number,
        items: setup.items.map((item) => {
          if (!item || item.kind !== 'instrument') return item;
          const mapped = instrumentDestinations.get(`${item.bank}:${item.number}`);
          return mapped ? { ...item, bank: mapped.bank ?? item.bank, number: mapped.number } : item;
        }) as unknown as Setup['items'],
      };
      const index = setups.findIndex(candidate => candidate.number === destination.number);
      if (index < 0) throw new TransferFormatError(`Setup destination ${destination.number} is not available.`);
      setups[index] = setup;
    } else if (record.category === 'instrument') {
      const bank = destination.bank;
      if (!bank) throw new TransferFormatError('Choose a bank for the Instrument destination.');
      const instrument: Instrument = { ...decodeInstrument(record.bytes, record.bank, record.number), bank, number: destination.number };
      const index = instruments.findIndex(candidate => candidate.bank === bank && candidate.number === destination.number);
      if (index < 0) throw new TransferFormatError(`Instrument destination ${bank} ${destination.number} is not available.`);
      instruments[index] = instrument;
    } else {
      const bank = destination.bank;
      if (!bank) throw new TransferFormatError('Choose a bank for the list destination.');
      let list: StoredList = decodeList(record.bytes, record.bank, record.number);
      list = { ...list, bank, number: destination.number };
      const index = lists.findIndex(candidate => candidate.bank === bank && candidate.number === destination.number);
      if (index < 0) throw new TransferFormatError(`List destination ${bank} ${destination.number} is not available.`);
      lists[index] = list;
    }
  }
  const merged: DeviceMemory = { ...memory, master, setups, instruments, lists };
  const errors = validateDeviceMemory(merged);
  if (errors.length) {
    throw new TransferFormatError(`The mapped records are not valid together: ${errors.slice(0, 4).map(error => error.message).join('; ')}`);
  }
  return encodeDeviceMemory(merged, image);
}

function writeVariableLength(value: number): number[] {
  let buffer = value & 0x7f;
  const bytes: number[] = [];
  while ((value >>= 7) > 0) {
    buffer <<= 8;
    buffer |= ((value & 0x7f) | 0x80);
  }
  for (;;) {
    bytes.push(buffer & 0xff);
    if (buffer & 0x80) buffer >>= 8;
    else break;
  }
  return bytes;
}

function readVariableLength(bytes: Uint8Array, cursor: { value: number }, end: number): number {
  let value = 0;
  for (let count = 0; count < 4; count++) {
    if (cursor.value >= end) throw new TransferFormatError('MIDI file has a truncated variable-length value.');
    const byte = bytes[cursor.value++];
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) return value;
  }
  throw new TransferFormatError('MIDI file has an invalid variable-length value.');
}

function readU32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

export function parseArpMidi(data: Uint8Array): MidiNoteEvent[] {
  if (data.length < 14 || String.fromCharCode(...data.subarray(0, 4)) !== 'MThd') {
    throw new TransferFormatError('Expected a Standard MIDI File (.mid).');
  }
  const headerLength = readU32(data, 4);
  if (headerLength < 6 || 8 + headerLength > data.length) throw new TransferFormatError('MIDI file header is invalid.');
  const format = (data[8] << 8) | data[9];
  const trackCount = (data[10] << 8) | data[11];
  if (format > 1 || trackCount === 0 || (format === 0 && trackCount !== 1)) {
    throw new TransferFormatError('Use a type 0 or type 1 MIDI file with at least one track.');
  }
  if (((data[12] << 8) | data[13]) === 0) throw new TransferFormatError('MIDI file tick resolution cannot be zero.');
  let offset = 8 + headerLength;
  let order = 0;
  const timedNotes: Array<{ tick: number; order: number; event: MidiNoteEvent }> = [];
  for (let track = 0; track < trackCount; track++) {
    if (offset + 8 > data.length || String.fromCharCode(...data.subarray(offset, offset + 4)) !== 'MTrk') {
      throw new TransferFormatError('MIDI track header is missing or truncated.');
    }
    const length = readU32(data, offset + 4);
    const start = offset + 8;
    const end = start + length;
    if (end > data.length) throw new TransferFormatError('MIDI track is truncated.');
    offset = end;
    const cursor = { value: start };
    let runningStatus = 0;
    let tick = 0;
    while (cursor.value < end) {
      tick += readVariableLength(data, cursor, end);
      if (cursor.value >= end) throw new TransferFormatError('MIDI event is truncated.');
      let status = data[cursor.value];
      if (status < 0x80) {
        if (runningStatus < 0x80 || runningStatus >= 0xf0) throw new TransferFormatError('MIDI running status is invalid.');
        status = runningStatus;
      } else {
        cursor.value++;
        if (status < 0xf0) runningStatus = status;
      }
      if (status === 0xff) {
        if (cursor.value >= end) throw new TransferFormatError('MIDI meta event is truncated.');
        cursor.value++;
        const eventLength = readVariableLength(data, cursor, end);
        cursor.value += eventLength;
        if (cursor.value > end) throw new TransferFormatError('MIDI meta event exceeds its track.');
        continue;
      }
      if (status === 0xf0 || status === 0xf7) {
        const eventLength = readVariableLength(data, cursor, end);
        cursor.value += eventLength;
        if (cursor.value > end) throw new TransferFormatError('MIDI SysEx event exceeds its track.');
        continue;
      }
      if (status >= 0xf0) throw new TransferFormatError('Unsupported MIDI system event.');
      const command = status & 0xf0;
      const count = command === 0xc0 || command === 0xd0 ? 1 : 2;
      if (cursor.value + count > end) throw new TransferFormatError('MIDI channel event is truncated.');
      const first = data[cursor.value++];
      const velocity = count === 2 ? data[cursor.value++] : 0;
      if (first >= 0x80 || velocity >= 0x80) throw new TransferFormatError('MIDI channel data bytes must be below 128.');
      if (command === 0x90 && velocity > 0) {
        timedNotes.push({ tick, order: order++, event: { note: first, velocity } });
      }
    }
  }
  if (offset !== data.length) throw new TransferFormatError('MIDI file has trailing data after its tracks.');
  return timedNotes.sort((left, right) => left.tick - right.tick || left.order - right.order)
    .map(note => note.event);
}

export function exportArpMidi(list: ArpNoteList, name: string): { readonly name: string; readonly mime: string; readonly data: Uint8Array } {
  const errors = validateList(list);
  const notes = Array.from({ length: 16 }, (_, index) => list.params[`P${index + 3}` as keyof ArpNoteList['params']]);
  const noteCount = notes.filter(note => note !== 0).length;
  if (errors.length || list.params.P1 !== noteCount ||
      notes.some(note => note !== 0 && (note < 21 || note > 108))) {
    throw new TransferFormatError('Arpeggiator list must pass validation before MIDI export.');
  }
  const velocities = Array.from({ length: 16 }, (_, index) => {
    const pair = Math.floor(index / 2) + 20;
    const key = `P${pair}.${index % 2 === 0 ? 'high' : 'low'}` as keyof ArpNoteList['params'];
    return list.params[key];
  });
  const track: number[] = [0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20];
  notes.forEach((note, index) => {
    if (note === 0) return;
    track.push(0x00, 0x90, note, Math.max(1, Math.round((velocities[index] / 15) * 127)));
    track.push(...writeVariableLength(120), 0x80, note, 0x00);
  });
  track.push(0x00, 0xff, 0x2f, 0x00);
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0];
  const trackHeader = [0x4d, 0x54, 0x72, 0x6b, (track.length >>> 24) & 0xff, (track.length >>> 16) & 0xff,
    (track.length >>> 8) & 0xff, track.length & 0xff];
  const data = Uint8Array.from([...header, ...trackHeader, ...track]);
  return { name: `${sanitizeExportName(name, `${list.bank}-arp-${list.number}`)}.mid`, mime: 'audio/midi', data };
}

export function mergeArpMidiNotes(
  image: Uint8Array,
  bank: Bank,
  number: number,
  events: readonly MidiNoteEvent[],
): Uint8Array {
  if (events.length > 16) throw new TransferFormatError('Arpeggiator MIDI imports can contain at most 16 notes.');
  const memory = decodeDeviceMemory(image);
  const current = memory.lists.find(list => list.bank === bank && list.number === number);
  if (!current || current.kind !== 'arp') {
    throw new TransferFormatError(`Choose an Arpeggiator Note List slot; ${bank} ${number} is not one.`);
  }
  const params: Record<string, number> = { ...current.params, P1: events.length, P2: 99 };
  for (let index = 0; index < 16; index++) {
    const event = events[index];
    params[`P${index + 3}`] = event?.note ?? 0;
    const pair = Math.floor(index / 2) + 20;
    const velocityKey = `P${pair}.${index % 2 === 0 ? 'high' : 'low'}`;
    params[velocityKey] = event ? Math.round((event.velocity / 127) * 15) : 0;
  }
  const list: ArpNoteList = { ...current, params: params as ArpNoteList['params'] };
  const errors = validateList(list);
  if (errors.length || events.some(event => event.note < 21 || event.note > 108 ||
      event.velocity < 0 || event.velocity > 127)) {
    throw new TransferFormatError(errors.map(error => error.message).join('; ') || 'MIDI notes or velocities are outside the arpeggiator range.');
  }
  return encodeDeviceMemory({
    ...memory,
    lists: memory.lists.map(candidate =>
      candidate.bank === bank && candidate.number === number ? list : candidate),
  }, image);
}
