import { decodeDeviceMemory, encodeDeviceMemory } from '../codec/memory';
import type { Bank, MidiList } from '../model/models';
import { validateList } from '../model/models';
import { findDescriptor } from '../schema/descriptor';
import { LIST_DESCRIPTORS } from '../schema/master-list';
import { validateControlValue } from './forms';

export interface MidiListPickerOption {
  readonly value: number;
  readonly label: string;
}

export interface MidiListPickerBounds {
  readonly bank: Bank;
  readonly min: number;
  readonly max: number;
}

export interface Channel1StatusHelper {
  readonly byte: number;
  readonly hex: string;
  readonly label: string;
}

export interface MidiListRecallPreview {
  readonly byteCount: number;
  readonly modifier: number;
  readonly rawBytes: readonly number[];
  readonly transmittedBytes: readonly number[];
  readonly hexStream: string;
}

export const CHANNEL_1_STATUS_BYTES: readonly Channel1StatusHelper[] = [
  { byte: 0x80, hex: '80H', label: 'Note Off' },
  { byte: 0x90, hex: '90H', label: 'Note On' },
  { byte: 0xa0, hex: 'A0H', label: 'Key Pressure' },
  { byte: 0xb0, hex: 'B0H', label: 'Control Change' },
  { byte: 0xc0, hex: 'C0H', label: 'Program Change' },
  { byte: 0xd0, hex: 'D0H', label: 'Channel Pressure' },
  { byte: 0xe0, hex: 'E0H', label: 'Pitch Bend' },
] as const;

const CHANNEL_1_STATUS_BY_BYTE = new Map<number, Channel1StatusHelper>(
  CHANNEL_1_STATUS_BYTES.map(entry => [entry.byte, entry]),
);

export function midiListPickerBounds(bank: Bank): MidiListPickerBounds {
  if (bank !== 'main' && bank !== 'aux') throw new RangeError('Invalid MIDI list bank');
  return { bank, min: 90, max: 99 };
}

export function buildMidiListPickerOptions(bank: Bank): readonly MidiListPickerOption[] {
  const bounds = midiListPickerBounds(bank);
  return Array.from({ length: bounds.max - bounds.min + 1 }, (_, index) => {
    const number = bounds.min + index;
    return { value: number, label: `${bank === 'main' ? 'Main' : 'Aux'} ${number}` };
  });
}

export function midiListDraftKey(bank: Bank, number: number): string {
  midiListPickerBounds(bank);
  if (!Number.isInteger(number) || number < 90 || number > 99) {
    throw new RangeError('MIDI list number must be from 90 to 99');
  }
  return `${bank}:${number}`;
}

export function cloneMidiList(list: MidiList): MidiList {
  return { ...list, params: { ...list.params } };
}

export function midiListDraftIsDirty(base: MidiList | null, draft: MidiList | null): boolean {
  if (!base || !draft) return false;
  return Object.keys(base.params).some(id =>
    base.params[id as keyof MidiList['params']] !== draft.params[id as keyof MidiList['params']]);
}

export function isChannel1StatusByte(byte: number): boolean {
  return Number.isInteger(byte) && byte >= 0x80 && byte <= 0xe0 && (byte & 0x0f) === 0;
}

export function channel1StatusLabel(byte: number): string | null {
  return CHANNEL_1_STATUS_BY_BYTE.get(byte)?.label ?? null;
}

export function formatHexByte(byte: number): string {
  if (!Number.isInteger(byte) || byte < 0 || byte > 255) {
    throw new RangeError('MIDI list byte must be an integer from 0 to 255');
  }
  return `${byte.toString(16).toUpperCase().padStart(2, '0')}H`;
}

export function parseHexByte(text: string): number {
  const trimmed = text.trim().toUpperCase();
  const normalized = trimmed.startsWith('0X')
    ? trimmed.slice(2)
    : trimmed.endsWith('H')
      ? trimmed.slice(0, -1)
      : trimmed;
  if (!/^[0-9A-F]{1,2}$/.test(normalized)) {
    throw new RangeError('Enter a hex byte from 00H to FFH');
  }
  return Number.parseInt(normalized, 16);
}

export function applyChannelModifier(byte: number, modifier: number): number {
  if (!Number.isInteger(byte) || byte < 0 || byte > 255) {
    throw new RangeError('MIDI list byte must be an integer from 0 to 255');
  }
  if (!Number.isInteger(modifier) || modifier < 0 || modifier > 16) {
    throw new RangeError('Channel modifier must be from 0 to 16');
  }
  if (modifier === 0 || !isChannel1StatusByte(byte)) return byte;
  return byte | (modifier - 1);
}

export function updateMidiListParameter(list: MidiList, id: string, value: number): MidiList {
  const descriptor = findDescriptor(LIST_DESCRIPTORS, id);
  const validation = validateControlValue(descriptor, value);
  if (!validation.valid) throw new RangeError(validation.message ?? `${descriptor.label} is invalid`);
  if (id === 'P2' && value === 99) {
    throw new RangeError('99 identifies an arp note list');
  }
  return { ...list, params: { ...list.params, [id]: value } } as MidiList;
}

export function midiListParameterErrors(list: MidiList): readonly string[] {
  return validateList(list).map(error => error.message);
}

export function midiListRecallPreview(list: MidiList): MidiListRecallPreview {
  const errors = midiListParameterErrors(list);
  if (errors.length > 0) throw new RangeError(errors.join('; '));
  const byteCount = list.params.P1;
  const modifier = list.params.P2;
  const rawBytes: number[] = [];
  const transmittedBytes: number[] = [];
  for (let index = 0; index < byteCount; index++) {
    const paramId = `P${index + 3}` as keyof MidiList['params'];
    const byte = list.params[paramId];
    rawBytes.push(byte);
    transmittedBytes.push(applyChannelModifier(byte, modifier));
  }
  return {
    byteCount,
    modifier,
    rawBytes,
    transmittedBytes,
    hexStream: transmittedBytes.map(formatHexByte).join(' '),
  };
}

export function prepareMidiListSave(original: Uint8Array, list: MidiList): Uint8Array {
  const errors = midiListParameterErrors(list);
  if (errors.length > 0) throw new RangeError(errors.join('; '));
  const memory = decodeDeviceMemory(original);
  const target = memory.lists.find(candidate =>
    candidate.bank === list.bank && candidate.number === list.number);
  if (!target) throw new RangeError('The target MIDI list number is unavailable.');
  if (target.kind === 'arp') {
    throw new RangeError('Selected slot is an Arpeggiator Note List (P2 = 99) and cannot be saved as a MIDI list.');
  }
  const lists = memory.lists.map(candidate =>
    candidate.bank === list.bank && candidate.number === list.number ? list : candidate);
  return encodeDeviceMemory({ ...memory, lists }, original);
}
