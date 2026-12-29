import { decodeDeviceMemory, encodeDeviceMemory } from '../codec/memory';
import type { ArpNoteList, Bank, StoredList } from '../model/models';
import { validateList } from '../model/models';
import { findDescriptor } from '../schema/descriptor';
import { ARP_DESCRIPTORS } from '../schema/master-list';
import { formatHexByte } from './midi-list-editor';
import { validateControlValue } from './forms';

// The device's arpeggiator restores each stored note byte by subtracting the
// MIDI bias of 21 and only accepts internal keys 0–87
// (`MB_ARPPEG.A:ARRESTR` — `SB #21`, `BMI`/`CMP #88` skips), and capture writes
// scan-sequence key + 21 into the slot. So a stored note that the engine will
// ever play is 21–108; unused slots are 00H (docs/memory-layout.md §2.4.24).
export const ARP_NOTE_UNUSED = 0;
export const ARP_NOTE_MIN = 21;
export const ARP_NOTE_MAX = 108;

export interface ArpListPickerOption {
  readonly value: number;
  readonly label: string;
}

export interface ArpListPickerBounds {
  readonly bank: Bank;
  readonly min: number;
  readonly max: number;
}

export interface ArpRecallNote {
  readonly index: number;
  readonly note: number;
  readonly name: string;
  readonly velocity: number;
}

export interface ArpListRecallPreview {
  readonly declaredCount: number;
  readonly playableNotes: readonly ArpRecallNote[];
  readonly text: string;
}

export function arpListPickerBounds(bank: Bank): ArpListPickerBounds {
  if (bank !== 'main' && bank !== 'aux') throw new RangeError('Invalid arpeggiator list bank');
  return { bank, min: 90, max: 99 };
}

export function buildArpListPickerOptions(bank: Bank): readonly ArpListPickerOption[] {
  const bounds = arpListPickerBounds(bank);
  return Array.from({ length: bounds.max - bounds.min + 1 }, (_, index) => {
    const number = bounds.min + index;
    return { value: number, label: `${bank === 'main' ? 'Main' : 'Aux'} ${number}` };
  });
}

export function arpListDraftKey(bank: Bank, number: number): string {
  arpListPickerBounds(bank);
  if (!Number.isInteger(number) || number < 90 || number > 99) {
    throw new RangeError('Arpeggiator list number must be from 90 to 99');
  }
  return `${bank}:${number}`;
}

export function cloneArpList(list: ArpNoteList): ArpNoteList {
  return { ...list, params: { ...list.params } };
}

export function arpListDraftIsDirty(base: ArpNoteList | null, draft: ArpNoteList | null): boolean {
  if (!base || !draft) return false;
  return Object.keys(base.params).some(id =>
    base.params[id as keyof ArpNoteList['params']] !== draft.params[id as keyof ArpNoteList['params']]);
}

/** A stored slot is an arp note list exactly when its P2 marker is 99. */
export function isArpList(list: StoredList): boolean {
  return list.kind === 'arp';
}

/**
 * True when the arpeggiator engine will play this stored note byte. The
 * engine skips values 0–20 (including the 00H unused sentinel) and 109–255.
 */
export function isPlayableArpNote(value: number): boolean {
  return Number.isInteger(value) && value >= ARP_NOTE_MIN && value <= ARP_NOTE_MAX;
}

/**
 * True when an entry is well-formed on edit: the 00H unused sentinel or a
 * playable note. Other values never round-trip through the engine.
 */
export function isEditableArpNote(value: number): boolean {
  return value === ARP_NOTE_UNUSED || isPlayableArpNote(value);
}

const ARP_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function arpNoteName(midi: number): string {
  if (!Number.isInteger(midi) || midi < 0 || midi > 127) {
    throw new RangeError('Arp note must be an integer MIDI number from 0 to 127');
  }
  return `${ARP_NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

/**
 * The 16 stored note bytes P3–P18, in slot order.
 */
export function arpNoteEntries(list: ArpNoteList): readonly number[] {
  return Array.from({ length: 16 }, (_, index) =>
    list.params[`P${index + 3}` as keyof ArpNoteList['params']]);
}

/**
 * The 4-bit velocity the engine uses for latched note `noteIndex` (0-origin):
 * even-numbered notes pack into the high nibble of their pair byte, odd into
 * the low (`MB_ARPPEG.A:ARCAPR4`, docs §2.4.24).
 */
export function arpVelocityForNote(list: ArpNoteList, noteIndex: number): number {
  if (!Number.isInteger(noteIndex) || noteIndex < 0 || noteIndex > 15) {
    throw new RangeError('Arp note index must be from 0 to 15');
  }
  const pair = Math.floor(noteIndex / 2) + 20;
  const key = `P${pair}${noteIndex % 2 === 0 ? '.high' : '.low'}` as keyof ArpNoteList['params'];
  return list.params[key];
}

/** The two packed velocity nibbles of `pair` (0 = P20 … 7 = P27) as one hex byte. */
export function arpVelocityPairHex(list: ArpNoteList, pair: number): string {
  if (!Number.isInteger(pair) || pair < 0 || pair > 7) {
    throw new RangeError('Arp velocity pair must be from 0 to 7');
  }
  const high = list.params[`P${pair + 20}.high` as keyof ArpNoteList['params']];
  const low = list.params[`P${pair + 20}.low` as keyof ArpNoteList['params']];
  return formatHexByte((high << 4) | low);
}

/**
 * Update one arp-list parameter immutably. Values are checked against the
 * descriptor ranges, then against the documented arpeggiator limits:
 * note slots accept 00H (unused) or 21–108, and the 99 marker never moves.
 */
export function updateArpListParameter(list: ArpNoteList, id: string, value: number): ArpNoteList {
  const descriptor = findDescriptor(ARP_DESCRIPTORS, id);
  if (id === 'P2' && value !== 99) {
    throw new RangeError('The arpeggiator marker (P2) must remain 99');
  }
  const validation = validateControlValue(descriptor, value);
  if (!validation.valid) throw new RangeError(validation.message ?? `${descriptor.label} is invalid`);
  if (/^P([3-9]|1[0-8])$/.test(id) && !isEditableArpNote(value)) {
    throw new RangeError(
      `${descriptor.label} must be 00H (unused) or 21–108; the engine skips any other stored values on restore`,
    );
  }
  return { ...list, params: { ...list.params, [id]: value } } as ArpNoteList;
}

/**
 * Field and cross-field errors for an arp list. Besides the descriptor ranges
 * this enforces the documented capture invariant: P1 equals the number of
 * non-zero note entries (`MB_ARPPEG.A:ARCAPTR` writes one entry per active
 * note and its count).
 */
export function arpListParameterErrors(list: ArpNoteList): readonly string[] {
  const messages = validateList(list).map(error => error.message);
  const declared = list.params.P1;
  if (Number.isInteger(declared) && declared >= 0 && declared <= 16) {
    const nonZero = arpNoteEntries(list).filter(note => note !== 0).length;
    if (declared !== nonZero) {
      messages.push(
        `Note count (P1) is ${declared} but ${nonZero} of the 16 note entries are non-zero; capture keeps these equal`,
      );
    }
  }
  return messages;
}

/**
 * What the arpeggiator will play on restore: the engine re-scans all 16 stored
 * note bytes and activates every 21–108 entry, so the preview lists playable
 * notes with their packed velocities regardless of the declared count.
 */
export function arpListRecallPreview(list: ArpNoteList): ArpListRecallPreview {
  const errors = arpListParameterErrors(list);
  if (errors.length > 0) throw new RangeError(errors.join('; '));
  const playableNotes: ArpRecallNote[] = [];
  const entries = arpNoteEntries(list);
  entries.forEach((note, index) => {
    if (!isPlayableArpNote(note)) return;
    playableNotes.push({ index, note, name: arpNoteName(note), velocity: arpVelocityForNote(list, index) });
  });
  const text = playableNotes.length === 0
    ? 'Recall preview: (no playable notes — the engine plays none of the stored entries)'
    : `Recall preview (${playableNotes.length} playable note${playableNotes.length === 1 ? "" : "s"}): ` +
      playableNotes.map(entry =>
        `${entry.name} (vel ${formatHexByte(entry.velocity)})`).join(' ');
  return { declaredCount: list.params.P1, playableNotes, text };
}

export function prepareArpListSave(original: Uint8Array, list: ArpNoteList): Uint8Array {
  const errors = arpListParameterErrors(list);
  if (errors.length > 0) throw new RangeError(errors.join('; '));
  const memory = decodeDeviceMemory(original);
  const target = memory.lists.find(candidate =>
    candidate.bank === list.bank && candidate.number === list.number);
  if (!target) throw new RangeError('The target arpeggiator list number is unavailable.');
  if (!isArpList(target)) {
    throw new RangeError('Selected slot is a plain MIDI list and cannot be saved as an Arpeggiator Note List.');
  }
  const lists = memory.lists.map(candidate =>
    candidate.bank === list.bank && candidate.number === list.number ? list : candidate);
  return encodeDeviceMemory({ ...memory, lists }, original);
}
