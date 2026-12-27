import { describe, expect, it } from 'vitest';
import { decodeArpNoteList, decodeDeviceMemory, encodeArpNoteList, encodeDeviceMemory } from '../src/codec';
import { memoryRecordRange } from '../src/codec/memory';
import {
  emptyInstrumentDestinations,
  emptySetupDestinations,
  exportArpMidi,
  exportFullMemory,
  exportRecordSysex,
  mergeArpMidiNotes,
  mergeImportedRecords,
  parseArpMidi,
  parseSysexTransfer,
  recordNeedsValidation,
  recommendedDestination,
  sanitizeExportName,
  truncateImportedRecord,
} from '../src/import-export';
import type { ArpNoteList } from '../src/model/models';
import { CHECKSUM_COVERED, CHECKSUM_OFFSET, computeNvrsumRange } from '../src/sysex/checksum';

function imageVector(): Uint8Array {
  const image = new Uint8Array(8192);
  image.set(Array.from({ length: 30 }, (_, index) => index), 0);
  image.set([99, 64], 30);
  for (let index = 0; index < 99; index++) image[32 + index * 18 + 17] = 1;
  image[32] = 1;
  image[44] = 0x80;
  for (const offset of [2414, 5262]) {
    for (let index = 0; index < 89; index++) image[offset + index * 32 + 4] = 1;
  }
  image.set([0x4b, 0x4d, 0x53, 0x49], 8110);
  image[8116] = 0xa5;
  image[CHECKSUM_OFFSET] = 0x03;
  image[CHECKSUM_OFFSET + 1] = 0x47;
  return checksum(image);
}

function checksum(image: Uint8Array): Uint8Array {
  const result = Uint8Array.from(image);
  const value = computeNvrsumRange(result, 0, CHECKSUM_COVERED);
  result[CHECKSUM_OFFSET] = value & 0xff;
  result[CHECKSUM_OFFSET + 1] = value >> 8;
  return result;
}

describe('record import and export', () => {
  it('exports selected Setup and assigned Instrument records as librarian SysEx messages', () => {
    const original = imageVector();
    const memory = decodeDeviceMemory(original);
    const setup = memory.setups.find(candidate => candidate.number === 1)!;
    const withItem = {
      ...setup,
      items: [{ kind: 'instrument' as const, bank: 'main' as const, number: 1 }, ...setup.items.slice(1)] as unknown as typeof setup.items,
    };
    const image = encodeDeviceMemory({
      ...memory,
      setups: memory.setups.map(candidate => candidate.number === 1 ? withItem : candidate),
    }, original);
    const records = [
      { category: 'setup' as const, number: 1 },
      { category: 'instrument' as const, bank: 'main' as const, number: 1 },
    ];
    const file = exportRecordSysex(image, records, 'My setup / instrument', 0);
    const parsed = parseSysexTransfer(file.data);

    expect(file.name).toBe('My-setup-instrument.syx');
    expect(parsed.kind).toBe('records');
    if (parsed.kind !== 'records') throw new Error('Expected record SysEx');
    expect(parsed.records.map(record => record.category)).toEqual(['setup', 'instrument']);
  });

  it('maps Setup and Instrument references to the selected destinations', () => {
    const original = imageVector();
    const memory = decodeDeviceMemory(original);
    const setup = {
      ...memory.setups[0],
      items: [{ kind: 'instrument' as const, bank: 'main' as const, number: 1 }, ...memory.setups[0].items.slice(1)] as unknown as typeof memory.setups[0]['items'],
    };
    const source = encodeDeviceMemory({
      ...memory,
      setups: memory.setups.map(candidate => candidate.number === 1 ? setup : candidate),
    }, original);
    const file = exportRecordSysex(source, [
      { category: 'setup', number: 1 },
      { category: 'instrument', bank: 'main', number: 1 },
    ], 'pair');
    const parsed = parseSysexTransfer(file.data);
    if (parsed.kind !== 'records') throw new Error('Expected record SysEx');
    const destinations = new Map([
      [parsed.records[0].id, { number: 2 }],
      [parsed.records[1].id, { number: 2, bank: 'main' as const }],
    ]);

    const merged = decodeDeviceMemory(mergeImportedRecords(original, parsed.records, destinations));
    const importedSetup = merged.setups.find(candidate => candidate.number === 2)!;
    expect(importedSetup.items[0]).toEqual({ kind: 'instrument', bank: 'main', number: 2 });
    expect(merged.instruments.find(candidate => candidate.bank === 'main' && candidate.number === 2)?.params)
      .toEqual(memory.instruments[0].params);
  });

  it('recommends empty Setups and unreferenced Instruments in the same bank', () => {
    const memory = decodeDeviceMemory(imageVector());
    expect(emptySetupDestinations(memory)).toContain(2);
    expect(emptyInstrumentDestinations(memory, 'main')).toContain(2);
    const setup = { id: 'setup::1', category: 'setup' as const, number: 1, bytes: new Uint8Array(18) };
    const instrument = { id: 'instrument:main:1', category: 'instrument' as const, bank: 'main' as const, number: 1, bytes: new Uint8Array(32) };
    expect(recommendedDestination(memory, setup).number).toBe(2);
    expect(recommendedDestination(memory, instrument).number).toBe(2);
    expect(recommendedDestination(memory, setup, new Set(['setup::2'])).number).toBe(3);
  });

  it('flags oversized MIDI lists and truncates to the first 28 bytes', () => {
    const image = imageVector();
    const range = memoryRecordRange('list', 90, 'main');
    image[range.offset] = 29;
    const file = exportRecordSysex(checksum(image), [
      { category: 'midi-list', bank: 'main', number: 90 },
    ], 'long-list');
    const parsed = parseSysexTransfer(file.data);
    if (parsed.kind !== 'records') throw new Error('Expected record SysEx');
    expect(recordNeedsValidation(parsed.records[0])).toBe(true);
    const trimmed = truncateImportedRecord(parsed.records[0]);
    expect(trimmed.bytes[0]).toBe(28);
    expect(trimmed.bytes.subarray(2, 30)).toHaveLength(28);
  });

  it('flags oversized Arpeggiator records and normalizes the first stored notes', () => {
    const image = imageVector();
    const range = memoryRecordRange('list', 90, 'main');
    image[range.offset] = 17;
    image[range.offset + 1] = 99;
    image[range.offset + 2] = 60;
    image[range.offset + 3] = 64;
    const file = exportRecordSysex(checksum(image), [
      { category: 'arp-list', bank: 'main', number: 90 },
    ], 'long-arp');
    const parsed = parseSysexTransfer(file.data);
    if (parsed.kind !== 'records') throw new Error('Expected record SysEx');
    expect(recordNeedsValidation(parsed.records[0])).toBe(true);
    const trimmed = truncateImportedRecord(parsed.records[0]);
    expect(trimmed.bytes[0]).toBe(2);
    expect(Array.from(trimmed.bytes.subarray(2, 18)).filter(note => note !== 0)).toEqual([60, 64]);
  });

  it('round-trips an Arpeggiator Note List through a Standard MIDI File', () => {
    const image = imageVector();
    const memory = decodeDeviceMemory(image);
    const current = memory.lists.find(list => list.bank === 'main' && list.number === 90)!;
    const asArpBytes = Uint8Array.from(image);
    const range = memoryRecordRange('list', 90, 'main');
    asArpBytes[range.offset + 1] = 99;
    const provisional = decodeArpNoteList(asArpBytes.subarray(range.offset, range.offset + range.length), 'main', 90);
    const arp: ArpNoteList = {
      ...provisional,
      params: {
        ...provisional.params,
        P1: 2,
        P2: 99,
        P3: 60,
        P4: 64,
        'P20.high': 12,
        'P20.low': 8,
      },
    };
    const encoded = encodeArpNoteList(arp);
    asArpBytes.set(encoded, range.offset);
    const corrected = checksum(asArpBytes);
    expect(current).toBeDefined();
    const file = exportArpMidi(arp, 'arp take');
    expect(file.name).toBe('arp-take.mid');
    expect(parseArpMidi(file.data)).toEqual([
      { note: 60, velocity: 102 },
      { note: 64, velocity: 68 },
    ]);

    const imported = decodeDeviceMemory(mergeArpMidiNotes(corrected, 'main', 90, [
      { note: 60, velocity: 102 },
      { note: 64, velocity: 68 },
    ]));
    expect(imported.lists.find(list => list.bank === 'main' && list.number === 90)?.kind).toBe('arp');
    expect(corrected.length).toBe(8192);
  });

  it('exports and re-imports full memory backups and sanitizes filenames', () => {
    const image = imageVector();
    const sysex = exportFullMemory(image, 'syx', '../full backup', 0);
    const parsed = parseSysexTransfer(sysex.data as Uint8Array);
    expect(sysex.name).toBe('full-backup.syx');
    expect(parsed.kind).toBe('full-memory');
    if (parsed.kind === 'full-memory') expect(parsed.image).toEqual(image);
    expect(sanitizeExportName('  ../../unsafe name!.json ', 'fallback')).toBe('unsafe-name');
  });
});
