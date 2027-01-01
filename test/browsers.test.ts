import { describe, expect, it } from 'vitest';
import type { ArpNoteList, Bank, DeviceMemory, Instrument, MidiList, Setup, SetupItem } from '../src/model/models';
import {
  buildInstrumentsBrowserRows, buildListsBrowserRows, buildSetupsBrowserRows,
  formatSetupItemSlot, formatSetupSplitRange, formatSetupTempoSource,
  INSTRUMENTS_BROWSER_COLUMNS, INSTRUMENTS_BROWSER_WIDTHS,
  LISTS_BROWSER_COLUMNS, LISTS_BROWSER_WIDTHS,
  SETUPS_BROWSER_COLUMNS, SETUPS_BROWSER_WIDTHS,
} from '../src/ui/browsers';

type SetupParams = Setup['params'];
const setupParams = (overrides: Partial<SetupParams> = {}): SetupParams => ({
  P1: 48, P2: 72, P10: 0, P11: 0, P12: 0, P13: 0, P14: 0,
  P20: 7, P21: 1, P22: 0, P23: 0, P24: 0, P25: 0, P26: 120, P27: 7, P28: 0, P29: 60, P30: 1,
  ...overrides,
});
const SETUP_ITEMS: Setup['items'] = [null, null, null, null, null, null, null, null];
const slot = (bank: Bank, number: number, kind: SetupItem['kind'] = 'instrument'): SetupItem =>
  ({ kind, bank, number });
const setups = (items: readonly (SetupItem | null)[], number = 1,
  params: Partial<SetupParams> = {}): Setup => ({ number, items: [...items] as unknown as Setup['items'], params: setupParams(params) });

const instrumentParams = (overrides: Record<string, number> = {}): Instrument['params'] =>
  Object.fromEntries(
    [
      ...Array.from({ length: 48 }, (_, i) => [`P${i + 1}`, 0]),
      ...Object.entries(overrides),
    ],
  ) as Instrument['params'];
const instruments = (specs: readonly [Bank, number, Record<string, number>?][]): Instrument[] =>
  specs.map(([bank, number, overrides]) => ({ bank, number, params: instrumentParams(overrides) }));

const midiListParams = (overrides: Record<string, number> = {}): MidiList['params'] =>
  Object.fromEntries(
    [
      ...Array.from({ length: 30 }, (_, i) => [`P${i + 1}`, 0]),
      ...Object.entries(overrides),
    ],
  ) as MidiList['params'];
const arpListParams = (overrides: Record<string, number> = {}): ArpNoteList['params'] => {
  const params: Record<string, number> = { ...overrides };
  for (let i = 1; i <= 19; i++) params[`P${i}`] ??= 0;
  for (let i = 20; i <= 27; i++) { params[`P${i}.high`] ??= 0; params[`P${i}.low`] ??= 0; }
  return params as ArpNoteList['params'];
};
const midiLists = (specs: readonly [Bank, number, Record<string, number>?][]): MidiList[] =>
  specs.map(([bank, number, overrides]) => ({ bank, number, kind: 'midi', params: midiListParams(overrides) }));
const arpLists = (specs: readonly [Bank, number, Record<string, number>?][]): ArpNoteList[] =>
  specs.map(([bank, number, overrides]) => ({ bank, number, kind: 'arp', params: arpListParams(overrides) }));

const memory = (primary: readonly Setup[] | readonly Instrument[] | readonly (MidiList | ArpNoteList)[] = []): DeviceMemory => ({
  master: { params: { MP1: 0, MP2: 16 } },
  setups: primary.filter((x): x is Setup => 'items' in x),
  instruments: primary.filter((x): x is Instrument => 'bank' in x && !('kind' in x)),
  lists: primary.filter((x): x is MidiList | ArpNoteList => 'kind' in x),
  binBanks: [],
});

describe('formatSetupItemSlot', () => {
  it('formats a banked reference as M/A plus number, and null as an em dash', () => {
    expect(formatSetupItemSlot(slot('main', 1))).toBe('M 1');
    expect(formatSetupItemSlot(slot('main', 60))).toBe('M 60');
    expect(formatSetupItemSlot(slot('main', 99))).toBe('M 99');
    expect(formatSetupItemSlot(slot('aux', 1))).toBe('A 1');
    expect(formatSetupItemSlot(slot('aux', 60))).toBe('A 60');
    expect(formatSetupItemSlot(slot('aux', 99))).toBe('A 99');
    expect(formatSetupItemSlot(slot('main', 90, 'list'))).toBe('M 90');
    expect(formatSetupItemSlot(null)).toBe('—');
  });
});

describe('formatSetupSplitRange', () => {
  it('renders a named note range for each region', () => {
    expect(formatSetupSplitRange(48, 72, 'Lower')).toBe('A0–C3');
    expect(formatSetupSplitRange(48, 72, 'Middle')).toBe('C#3–B4');
    expect(formatSetupSplitRange(48, 72, 'Upper')).toBe('C5–C8');
  });

  it('includes A0 in the lower region and renders an empty upper range', () => {
    expect(formatSetupSplitRange(21, 60, 'Lower')).toBe('A0–A0');
    expect(formatSetupSplitRange(21, 60, 'Middle')).toBe('A#0–B3');
    expect(formatSetupSplitRange(60, 108, 'Middle')).toBe('C#4–B7');
    expect(formatSetupSplitRange(60, 109, 'Upper')).toBe('Empty');
  });

  it('renders every region as Invalid when the split points cross', () => {
    for (const region of ['Lower', 'Middle', 'Upper'] as const) {
      expect(formatSetupSplitRange(60, 48, region)).toBe('Invalid');
    }
  });
});

describe('formatSetupTempoSource', () => {
  it('labels fixed rates in BPM', () => {
    expect(formatSetupTempoSource(120)).toBe('Fixed 120 BPM');
    expect(formatSetupTempoSource(40)).toBe('Fixed 40 BPM');
  });

  it('labels named sources', () => {
    expect(formatSetupTempoSource(1)).toBe('Slider A');
    expect(formatSetupTempoSource(3)).toBe('Control pedal 1');
  });
});

describe('buildSetupsBrowserRows', () => {
  it('sorts setups sequentially by number', () => {
    const rows = buildSetupsBrowserRows(memory(Array.from({ length: 99 }, (_, i) =>
      setups(SETUP_ITEMS, 99 - i))));
    expect(rows.map(r => r[0])).toEqual(Array.from({ length: 99 }, (_, i) => String(i + 1)));
  });

  it('formats all eight item slots', () => {
    const row = buildSetupsBrowserRows(memory([setups([
      slot('main', 1), slot('main', 60), slot('main', 99), slot('aux', 1),
      slot('aux', 60), slot('aux', 99), null, null,
    ])])).at(0)!;
    expect(row.slice(1, 9)).toEqual(['M 1', 'M 60', 'M 99', 'A 1', 'A 60', 'A 99', '—', '—']);
  });

  it('formats the split ranges, play order, tempo source and note duration', () => {
    const row = buildSetupsBrowserRows(memory([setups(SETUP_ITEMS, 1, {
      P1: 48, P2: 72, P23: 4, P26: 120, P27: 7,
    })])).at(0)!;
    expect(row.slice(9, 15)).toEqual(['A0–C3', 'C#3–B4', 'C5–C8', 'Up-down with repeated ends', 'Fixed 120 BPM', '1 beat']);
  });

  it('uses named labels for a named tempo source and falls back to the value for an unlabelled one', () => {
    const row = buildSetupsBrowserRows(memory([setups(SETUP_ITEMS, 1, { P23: 0, P26: 1, P27: 1 })])).at(0)!;
    expect(row.slice(12, 15)).toEqual(['As played', 'Slider A', '1/12 beat']);
  });
});

describe('buildInstrumentsBrowserRows', () => {
  it('sorts by bank with main before aux, then by number', () => {
    const rows = buildInstrumentsBrowserRows(memory(instruments([
      ['aux', 5], ['main', 5], ['main', 1], ['aux', 1], ['main', 89], ['aux', 89],
    ])));
    expect(rows.map(r => [r[0], r[1]])).toEqual([
      ['1', 'Main'], ['5', 'Main'], ['89', 'Main'], ['1', 'Aux'], ['5', 'Aux'], ['89', 'Aux'],
    ]);
  });

  it('covers the full 1..89 range in each bank in order', () => {
    const rows = buildInstrumentsBrowserRows(memory(instruments([
      ...Array.from({ length: 89 }, (_, i) => ['main', 89 - i] as [Bank, number]),
      ...Array.from({ length: 89 }, (_, i) => ['aux', i + 1] as [Bank, number]),
    ])));
    expect(rows).toHaveLength(178);
    expect(rows.map(r => r[0]).slice(0, 89)).toEqual(Array.from({ length: 89 }, (_, i) => String(i + 1)));
    expect(rows.map(r => r[1]).slice(0, 89)).toEqual(Array.from({ length: 89 }, () => 'Main'));
    expect(rows.filter(r => r[1] === 'Aux')).toHaveLength(89);
    expect(rows.map(r => r[0]).slice(89)).toEqual(Array.from({ length: 89 }, (_, i) => String(i + 1)));
  });

  it('emits exactly the requested 30 columns per row', () => {
    const rows = buildInstrumentsBrowserRows(memory(instruments([['main', 1]])));
    expect(INSTRUMENTS_BROWSER_COLUMNS).toHaveLength(30);
    expect(rows[0]).toHaveLength(30);
  });

  it('formats channel, program, transpose and region labels', () => {
    const row = buildInstrumentsBrowserRows(memory(instruments([[
      'main', 1, { P1: 2, P2: 0, P3: 0, P7: 1, P8: 0, P9: 1, P10: 0, P45: 1, P11: 0,
    }]]))).at(0)!;
    expect(row.slice(2, 11)).toEqual(['2', 'None', '0', 'On', 'Off', 'On', 'Fixed velocity', 'Linear', 'Off']);
  });

  it('formats a positive transpose with a plus sign and program number 0 as None', () => {
    const row = buildInstrumentsBrowserRows(memory(instruments([[
      'main', 1, { P2: 5, P3: 5, P13: 0, P15: 0,
    }]]))).at(0)!;
    expect(row[3]).toBe('5');
    expect(row[4]).toBe('+5');
    const negative = buildInstrumentsBrowserRows(memory(instruments([['main', 1, { P3: -3 }]]))).at(0)!;
    expect(negative[4]).toBe('-3');
  });

  it('formats continuous destinations, including special values', () => {
    const row = buildInstrumentsBrowserRows(memory(instruments([[
      'main', 1, { P12: 123, P13: 0, P15: 0, P17: 2, P18: 12, P19: 124, P20: 125,
    }]]))).at(0)!;
    expect(row[11]).toBe('Channel pressure');
    expect(row[12]).toBe('Off');
    expect(row[13]).toBe('Off');
    expect(row[14]).toBe('MIDI CC 1 · Modulation');
    expect(row[15]).toBe('MIDI CC 11 · Expression');
    expect(row[16]).toBe('Pitch bend up');
    expect(row[17]).toBe('Pitch bend down');
  });

  it('shows dual wheel destinations only in dual mode', () => {
    const dual = buildInstrumentsBrowserRows(memory(instruments([[
      'main', 1, { P13: 3, P14: 2, P43: 122, P15: 3, P16: 12, P44: 124,
    }]]))).at(0)!;
    expect(dual[12]).toBe('MIDI CC 1 · Modulation / Pitch bend');
    expect(dual[13]).toBe('MIDI CC 11 · Expression / Pitch bend up');
    const single = buildInstrumentsBrowserRows(memory(instruments([[
      'main', 1, { P13: 2, P14: 2, P43: 122, P15: 12, P16: 12, P44: 124,
    }]]))).at(0)!;
    expect(single[12]).toBe('MIDI CC 1 · Modulation');
    expect(single[13]).toBe('MIDI CC 11 · Expression');
  });

  it('formats discrete button and pedal destinations and fixed momentary right and left pedals', () => {
    const row = buildInstrumentsBrowserRows(memory(instruments([[
      'main', 1, { P21: 0, P22: 0, P25: 1, P26: 65, P29: 0, P30: 128, P33: 0, P34: 7, P37: 65, P40: 66,
    }]]))).at(0)!;
    expect(row[18]).toBe('Momentary');
    expect(row[19]).toBe('Off');
    expect(row[20]).toBe('Toggle');
    expect(row[21]).toBe('MIDI CC 64 · Sustain');
    expect(row[22]).toBe('Momentary');
    expect(row[23]).toBe('Sequencer Stop');
    expect(row[24]).toBe('Momentary');
    expect(row[25]).toBe('MIDI CC 6 · Portamento time');
    expect(row[26]).toBe('Momentary');
    expect(row[27]).toBe('MIDI CC 64 · Sustain');
    expect(row[28]).toBe('Momentary');
    expect(row[29]).toBe('MIDI CC 65 · Portamento');
  });
});

describe('buildListsBrowserRows', () => {
  it('sorts by bank with main before aux, then by number', () => {
    const rows = buildListsBrowserRows(memory(
      [
        ...midiLists([['aux', 91], ['main', 93], ['aux', 90], ['main', 90]]),
        ...arpLists([['aux', 99], ['main', 99]]),
      ],
    ));
    expect(rows.map(r => [r[0], r[1]])).toEqual([
      ['90', 'Main'], ['93', 'Main'], ['99', 'Main'], ['90', 'Aux'], ['91', 'Aux'], ['99', 'Aux'],
    ]);
  });

  it('covers the full 90..99 range in each bank in order', () => {
    const rows = buildListsBrowserRows(memory(
      Array.from({ length: 10 }, (_, i) => ['main', 99 - i] as [Bank, number])
        .concat(Array.from({ length: 10 }, (_, i) => ['aux', i + 90] as [Bank, number]))
        .map(([bank, number]) => midiLists([[bank, number]])[0]),
    ));
    expect(rows).toHaveLength(20);
    expect(rows.filter(r => r[1] === 'Main')).toHaveLength(10);
    expect(rows.filter(r => r[1] === 'Aux')).toHaveLength(10);
    expect(rows.map(r => r[0]).slice(0, 10)).toEqual(Array.from({ length: 10 }, (_, i) => String(90 + i)));
    expect(rows.map(r => r[0]).slice(10)).toEqual(Array.from({ length: 10 }, (_, i) => String(90 + i)));
  });

  it('formats a MIDI list row: byte count, channel modifier, no note length', () => {
    const rows = buildListsBrowserRows(memory(
      midiLists([['main', 90, { P1: 4, P2: 0 }], ['main', 91, { P1: 12, P2: 2 }]]),
    ));
    expect(rows[0]).toEqual(['90', 'Main', 'MIDI List', '4', 'None', '—']);
    expect(rows[1]).toEqual(['91', 'Main', 'MIDI List', '12', 'Channel 2', '—']);
  });

  it('formats an arp note list row: no byte count or channel, note length from P1', () => {
    const row = buildListsBrowserRows(memory(arpLists([['aux', 95, { P1: 8 }]]))).at(0)!;
    expect(row).toEqual(['95', 'Aux', 'Arp Note List', '—', '—', '8']);
  });
});

describe('browser column layouts', () => {
  it('uses the requested Setup and Instrument headings', () => {
    expect(SETUPS_BROWSER_COLUMNS).toEqual([
      'Num', 'Inst 1', '2', '3', '4', '5', '6', '7', '8',
      'Lower Split', 'Middle Split', 'Upper Split',
      'Arp Play Order', 'Arp Tempo Source', 'Arp Note Duration',
    ]);
    expect(INSTRUMENTS_BROWSER_COLUMNS).toEqual([
      'Num', 'Bank', 'Channel', 'Program', 'Transpose', 'Lower Active', 'Middle Active', 'Upper Active',
      'Velocity Option', 'Velocity Map', 'Poly Pressure', 'Mono Pressure Dest', 'Left Wheel Dest',
      'Right Wheel Dest', 'Slider A Dest', 'Slider B Dest', 'Control Pedal 1 Dest', 'Control Pedal 2 Dest',
      'Button 1 Mode', 'Button 1 Dest', 'Button 2 Mode', 'Button 2 Dest', 'Button 3 Mode', 'Button 3 Dest',
      'Button 4 Mode', 'Button 4 Dest', 'Right Pedal Mode', 'Right Pedal Dest', 'Left Pedal Mode', 'Left Pedal Dest',
    ]);
    expect(LISTS_BROWSER_COLUMNS).toEqual([
      'Num', 'Bank', 'Type', 'Byte Count', 'Channel Modifier', 'Note List Length',
    ]);
  });

  it('gives every column a width', () => {
    expect(SETUPS_BROWSER_WIDTHS).toHaveLength(SETUPS_BROWSER_COLUMNS.length);
    expect(INSTRUMENTS_BROWSER_WIDTHS).toHaveLength(INSTRUMENTS_BROWSER_COLUMNS.length);
    expect(LISTS_BROWSER_WIDTHS).toHaveLength(LISTS_BROWSER_COLUMNS.length);
    expect(LISTS_BROWSER_WIDTHS.slice(0, 3)).toEqual(['xs', 'xs', 'l']);
  });
});
