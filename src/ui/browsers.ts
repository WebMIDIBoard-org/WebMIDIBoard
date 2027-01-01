// Pure row builders and value formatters for the read-only memory browsers
// (Setups, Instruments, Lists). No DOM: each function takes decoded DeviceMemory
// and returns plain typed rows for a table.
import type { DeviceMemory, Instrument, Setup, SetupItem, StoredList } from '../model/models';
import { findDescriptor } from '../schema/descriptor';
import { destinationLabel } from '../schema/destination';
import { SETUP_DESCRIPTORS } from '../schema/setup';
import { INSTRUMENT_LABELS, noteName } from './components/labels';
import { splitPreview } from './setup-editor';

export interface BrowserTableData {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

/** Minimum column widths; the sizes are defined in components.css. */
export type BrowserColumnWidth = 'xs' | 's' | 'm' | 'l' | 'xl' | '2xl' | '3xl';

export const SETUPS_BROWSER_COLUMNS: readonly string[] = [
  'Num',
  'Inst 1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  'Lower Split',
  'Middle Split',
  'Upper Split',
  'Arp Play Order',
  'Arp Tempo Source',
  'Arp Note Duration',
];

export const INSTRUMENTS_BROWSER_COLUMNS: readonly string[] = [
  'Num',
  'Bank',
  'Channel',
  'Program',
  'Transpose',
  'Lower Active',
  'Middle Active',
  'Upper Active',
  'Velocity Option',
  'Velocity Map',
  'Poly Pressure',
  'Mono Pressure Dest',
  'Left Wheel Dest',
  'Right Wheel Dest',
  'Slider A Dest',
  'Slider B Dest',
  'Control Pedal 1 Dest',
  'Control Pedal 2 Dest',
  'Button 1 Mode',
  'Button 1 Dest',
  'Button 2 Mode',
  'Button 2 Dest',
  'Button 3 Mode',
  'Button 3 Dest',
  'Button 4 Mode',
  'Button 4 Dest',
  'Right Pedal Mode',
  'Right Pedal Dest',
  'Left Pedal Mode',
  'Left Pedal Dest',
];

export const LISTS_BROWSER_COLUMNS: readonly string[] = [
  'Num',
  'Bank',
  'Type',
  'Byte Count',
  'Channel Modifier',
  'Note List Length',
];

export const SETUPS_BROWSER_WIDTHS: readonly BrowserColumnWidth[] = [
  'xs', 's', 's', 's', 's', 's', 's', 's', 's', 'l', 'l', 'l', '3xl', '2xl', 'xl',
];

export const INSTRUMENTS_BROWSER_WIDTHS: readonly BrowserColumnWidth[] = [
  'xs', 'xs', 'm', 'm', 'l', 'l', 'l', 'l', '3xl', '2xl', 'l',
  '3xl', '3xl', '3xl', '3xl', '3xl', '3xl', '3xl',
  'xl', '3xl', 'xl', '3xl', 'xl', '3xl', 'xl', '3xl', 'xl', '3xl', 'xl', '3xl',
];

export const LISTS_BROWSER_WIDTHS: readonly BrowserColumnWidth[] = ['xs', 'xs', 'l', 'l', 'xl', 'xl'];

export function formatSetupItemSlot(item: SetupItem | null): string {
  if (!item) return '—';
  return `${item.bank === 'main' ? 'M' : 'A'} ${item.number}`;
}

export function formatSetupSplitRange(
  p1: number,
  p2: number,
  region: 'Lower' | 'Middle' | 'Upper',
): string {
  const preview = splitPreview(p1, p2);
  if (preview.length === 0) return 'Invalid';
  const entry = preview.find(r => r.region === region);
  if (!entry || entry.last < entry.first) return 'Empty';
  return `${noteName(entry.first)}–${noteName(entry.last)}`;
}

export function formatSetupTempoSource(p26: number): string {
  if (p26 >= 40) return `Fixed ${p26} BPM`;
  return findDescriptor(SETUP_DESCRIPTORS, 'P26').labels?.[p26] ?? String(p26);
}

function setupLabel(id: string, value: number): string {
  return findDescriptor(SETUP_DESCRIPTORS, id).labels?.[value] ?? String(value);
}

export function buildSetupsBrowserRows(memory: DeviceMemory): readonly (readonly string[])[] {
  const sorted = [...memory.setups].sort((a, b) => a.number - b.number);
  return sorted.map((setup: Setup) => [
    String(setup.number),
    ...setup.items.map(formatSetupItemSlot),
    formatSetupSplitRange(setup.params.P1, setup.params.P2, 'Lower'),
    formatSetupSplitRange(setup.params.P1, setup.params.P2, 'Middle'),
    formatSetupSplitRange(setup.params.P1, setup.params.P2, 'Upper'),
    setupLabel('P23', setup.params.P23),
    formatSetupTempoSource(setup.params.P26),
    setupLabel('P27', setup.params.P27),
  ]);
}

function compareBanked<T extends { bank: 'main' | 'aux'; number: number }>(a: T, b: T): number {
  if (a.bank !== b.bank) return a.bank === 'main' ? -1 : 1;
  return a.number - b.number;
}

function formatWheelDestination(mode: number, primary: number, secondary: number): string {
  const primaryLabel = destinationLabel(primary, 'continuous');
  if (mode !== 3) return primaryLabel;
  return `${primaryLabel} / ${destinationLabel(secondary, 'continuous')}`;
}

export function buildInstrumentsBrowserRows(memory: DeviceMemory): readonly (readonly string[])[] {
  const sorted = [...memory.instruments].sort(compareBanked);
  return sorted.map((inst: Instrument) => {
    const p = inst.params;
    return [
      String(inst.number),
      inst.bank === 'main' ? 'Main' : 'Aux',
      String(p.P1),
      p.P2 === 0 ? 'None' : String(p.P2),
      p.P3 > 0 ? `+${p.P3}` : String(p.P3),
      INSTRUMENT_LABELS.P7[p.P7] ?? String(p.P7),
      INSTRUMENT_LABELS.P8[p.P8] ?? String(p.P8),
      INSTRUMENT_LABELS.P9[p.P9] ?? String(p.P9),
      INSTRUMENT_LABELS.P10[p.P10] ?? String(p.P10),
      INSTRUMENT_LABELS.P45[p.P45] ?? String(p.P45),
      INSTRUMENT_LABELS.P11[p.P11] ?? String(p.P11),
      destinationLabel(p.P12, 'continuous'),
      formatWheelDestination(p.P13, p.P14, p.P43),
      formatWheelDestination(p.P15, p.P16, p.P44),
      destinationLabel(p.P17, 'continuous'),
      destinationLabel(p.P18, 'continuous'),
      destinationLabel(p.P19, 'continuous'),
      destinationLabel(p.P20, 'continuous'),
      INSTRUMENT_LABELS.P21[p.P21] ?? String(p.P21),
      destinationLabel(p.P22, 'discrete'),
      INSTRUMENT_LABELS.P25[p.P25] ?? String(p.P25),
      destinationLabel(p.P26, 'discrete'),
      INSTRUMENT_LABELS.P29[p.P29] ?? String(p.P29),
      destinationLabel(p.P30, 'discrete'),
      INSTRUMENT_LABELS.P33[p.P33] ?? String(p.P33),
      destinationLabel(p.P34, 'discrete'),
      'Momentary',
      destinationLabel(p.P37, 'discrete'),
      'Momentary',
      destinationLabel(p.P40, 'discrete'),
    ];
  });
}

export function buildListsBrowserRows(memory: DeviceMemory): readonly (readonly string[])[] {
  const sorted = [...memory.lists].sort(compareBanked);
  return sorted.map((list: StoredList) => [
    String(list.number),
    list.bank === 'main' ? 'Main' : 'Aux',
    list.kind === 'arp' ? 'Arp Note List' : 'MIDI List',
    list.kind === 'midi' ? String(list.params.P1) : '—',
    list.kind === 'midi' ? (list.params.P2 === 0 ? 'None' : `Channel ${list.params.P2}`) : '—',
    list.kind === 'arp' ? String(list.params.P1) : '—',
  ]);
}
