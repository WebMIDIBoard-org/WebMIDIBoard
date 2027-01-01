// An arp list as an ordered array of {note, velocity}. Editing compacts the slots,
// which keeps P1 equal to the number of stored notes.
import type { ArpNoteList } from '../../model/models';
import { arpNoteEntries, arpVelocityForNote } from '../arp-list-editor';

export interface ArpSlot { readonly note: number; readonly velocity: number }

export function readArpSlots(list: ArpNoteList): ArpSlot[] {
  return arpNoteEntries(list)
    .map((note, i) => ({ note, velocity: arpVelocityForNote(list, i) }))
    .filter(slot => slot.note !== 0);
}

export function writeArpSlots(list: ArpNoteList, slots: readonly ArpSlot[]): ArpNoteList {
  if (slots.length > 16) throw new RangeError('A note list holds at most 16 notes');
  const params: Record<string, number> = { ...list.params, P1: slots.length };
  for (let i = 0; i < 16; i++) {
    params[`P${i + 3}`] = slots[i]?.note ?? 0;
    params[`P${20 + (i >> 1)}.${i % 2 ? 'low' : 'high'}`] = slots[i]?.velocity ?? 0;
  }
  return { ...list, params: params as ArpNoteList['params'] };
}

/** Click on the roll: remove the same note, replace another note in that column, or append. */
export function toggleArpNote(slots: readonly ArpSlot[], pitch: number, time: number): ArpSlot[] {
  if (pitch < 21 || pitch > 108) return [...slots];
  if (slots[time]?.note === pitch) return slots.filter((_, i) => i !== time);
  if (time < slots.length) return slots.map((s, i) => i === time ? { ...s, note: pitch } : s);
  if (slots.length >= 16) return [...slots];
  return [...slots, { note: pitch, velocity: 9 }];
}

/** Insert a note at a sequence position, shifting later notes one slot to the right. */
export function insertArpNote(slots: readonly ArpSlot[], pitch: number, time: number): ArpSlot[] {
  if (pitch < 21 || pitch > 108 || !Number.isInteger(time) || time < 0 || slots.length >= 16) return [...slots];
  const index = Math.min(time, slots.length);
  return [...slots.slice(0, index), { note: pitch, velocity: 9 }, ...slots.slice(index)];
}
