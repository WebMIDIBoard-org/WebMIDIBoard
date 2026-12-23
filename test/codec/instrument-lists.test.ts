import { describe, expect, it } from 'vitest';
import {
  decodeInstrument,
  decodeArpNoteList,
  decodeList,
  encodeInstrument,
  encodeList,
  INSTRUMENT_RECORD_LENGTH,
  LIST_RECORD_LENGTH,
} from '../../src/codec/instrument-lists';
import type { ArpNoteList, Instrument, MidiList } from '../../src/model/models';

function instrumentParams(): Instrument['params'] {
  const params: Record<string, number> = {};
  for (let i = 1; i <= 48; i++) params['P' + i] = 0;
  params.P1 = 15;
  params.P2 = 127;
  params.P3 = -99;
  params.P4 = 16;
  params.P10 = 4;
  params.P12 = 125;
  params.P45 = 1;
  params.P46 = 1;
  params.P47 = 127;
  return params as Instrument['params'];
}

function midiParams(): MidiList['params'] {
  const params: Record<string, number> = { P1: 28, P2: 16 };
  for (let i = 3; i <= 30; i++) params['P' + i] = i - 3;
  return params as MidiList['params'];
}

function arpParams(): ArpNoteList['params'] {
  const params: Record<string, number> = { P1: 16, P2: 99, P19: 255 };
  for (let i = 3; i <= 18; i++) params['P' + i] = i - 3;
  for (let i = 20; i <= 27; i++) {
    params['P' + i + '.high'] = 15;
    params['P' + i + '.low'] = i - 20;
  }
  return params as ArpNoteList['params'];
}

describe('Instrument record codec', () => {
  it('rejects malformed lengths', () => {
    expect(() => decodeInstrument(new Uint8Array(31))).toThrow(/exactly 32 bytes/);
    expect(() => encodeInstrument({ bank: 'main', number: 1, params: instrumentParams() }, new Uint8Array(33)))
      .toThrow(/exactly 32 bytes/);
  });

  it('round-trips an independent instrument vector', () => {
    const instrument: Instrument = { bank: 'aux', number: 89, params: instrumentParams() };
    const record = encodeInstrument(instrument);
    expect(record).toHaveLength(INSTRUMENT_RECORD_LENGTH);
    expect(record[0]).toBe(0xfe);
    expect(record[2]).toBe(0x9d);
    expect(record[4]).toBe(0x7f);
    expect(decodeInstrument(record, 'aux', 89)).toEqual(instrument);
  });

  it('preserves unrelated and reserved Instrument bits', () => {
    const original = new Uint8Array(32).fill(0xa5);
    const instrument: Instrument = { bank: 'main', number: 1, params: instrumentParams() };
    const record = encodeInstrument(instrument, original);
    expect(record).not.toBe(original);
    expect(record[0]).toBe(0xfe);
    expect(record[2]).toBe(0x9d);
    expect(record[3]).toBe(0xc0);
  });

  it('rejects paired P5/P6 combinations that share the mode-send enable', () => {
    const params = instrumentParams();
    expect(() => encodeInstrument({
      bank: 'main',
      number: 1,
      params: { ...params, P5: 2, P6: 0 },
    })).toThrow(/P5 and P6 must both be zero or both be nonzero/);
    expect(() => encodeInstrument({
      bank: 'main',
      number: 1,
      params: { ...params, P5: 0, P6: 2 },
    })).toThrow(/P5 and P6 must both be zero or both be nonzero/);
  });

  it('round-trips paired nonzero P5/P6 directions', () => {
    const instrument: Instrument = {
      bank: 'main',
      number: 1,
      params: { ...instrumentParams(), P5: 1, P6: 2 },
    };
    const record = encodeInstrument(instrument);
    expect(record[6]).toBe(0x80);
    expect(record[7] & 0x80).toBe(0);
    expect(record[8] & 0x80).toBe(0x80);
    expect(decodeInstrument(record)).toEqual(instrument);
  });

  it('round-trips every Instrument descriptor boundary', () => {
    for (const instrument of [
      { bank: 'main' as const, number: 1, params: instrumentParams() },
      { bank: 'aux' as const, number: 89, params: instrumentParams() },
    ]) {
      expect(decodeInstrument(encodeInstrument(instrument), instrument.bank, instrument.number)).toEqual(instrument);
    }
  });
});

describe('MIDI list record codec', () => {
  it('rejects malformed lengths and arp markers', () => {
    expect(() => decodeList(new Uint8Array(29))).toThrow(/exactly 30 bytes/);
    const arpMarker = new Uint8Array(30);
    arpMarker[1] = 99;
    expect(() => encodeList({ bank: 'main', number: 90, kind: 'midi', params: midiParams() }, arpMarker))
      .toThrow(/arpeggiator marker/);
  });

  it('round-trips an independent MIDI vector and destination bytes', () => {
    const list: MidiList = { bank: 'main', number: 99, kind: 'midi', params: midiParams() };
    const record = encodeList(list);
    expect(record).toHaveLength(LIST_RECORD_LENGTH);
    expect(record[0]).toBe(28);
    expect(record[1]).toBe(16);
    expect(record[2]).toBe(0);
    expect(record[29]).toBe(27);
    expect(decodeList(record, 'main', 99)).toEqual(list);
  });

  it('preserves unrelated MIDI list bytes', () => {
    const original = new Uint8Array(30).fill(0x55);
    const list: MidiList = { bank: 'aux', number: 90, kind: 'midi', params: midiParams() };
    const record = encodeList(list, original);
    expect(record[0]).toBe(28);
    expect(record[1]).toBe(16);
    expect(record[2]).toBe(0);
    expect(original[2]).toBe(0x55);
  });
});

describe('Arpeggiator note list record codec', () => {
  it('requires and preserves the immutable marker', () => {
    const list: ArpNoteList = { bank: 'main', number: 90, kind: 'arp', params: arpParams() };
    const record = encodeList(list);
    expect(record[1]).toBe(99);
    expect(record[18]).toBe(255);
    expect(record[19]).toBe(0xf0);
    expect(record[26]).toBe(0xf7);
    expect(decodeList(record, 'main', 90)).toEqual(list);

    const badMarker = new Uint8Array(30);
    badMarker[1] = 98;
    expect(() => encodeList(list, badMarker)).toThrow(/immutable arpeggiator marker/);
    expect(() => decodeArpNoteList(badMarker)).toThrow(/immutable arpeggiator marker/);
  });

  it('preserves unused arp tail bytes while editing notes and velocities', () => {
    const original = new Uint8Array(30).fill(0x55);
    original[1] = 99;
    original[27] = 0x11;
    original[28] = 0x22;
    original[29] = 0x33;
    const list: ArpNoteList = { bank: 'aux', number: 99, kind: 'arp', params: arpParams() };
    const record = encodeList(list, original);
    expect(record[27]).toBe(0x11);
    expect(record[28]).toBe(0x22);
    expect(record[29]).toBe(0x33);
  });
});
