// The two pop-outs that use the piano roll: #arp-dialog (preview) and #note-dialog (entry).
import type { ArpNoteList, DeviceMemory, Setup } from '../../model/models';
import { arpNoteEntries, isPlayableArpNote } from '../arp-list-editor';
import { openModal } from '../components/dialog';
import { setChoices } from '../components/dom';
import { noteName } from '../components/labels';
import { readArpSlots } from '../pages/arp-slots';
import { arpeggiate } from './arp-engine';
import { createPianoRoll } from './piano-roll';
import type { PianoRoll } from './piano-roll';

const CHORDS: readonly { label: string; notes: readonly number[] }[] = [
  { label: 'C major 7', notes: [48, 52, 55, 59] },
  { label: 'A minor (played E, A, C)', notes: [52, 57, 60] },
  { label: 'Octaves', notes: [36, 48, 60] },
];

let previewRoll: PianoRoll | null = null;
let previewSetup: Setup | null = null;
let sources: readonly { label: string; notes: readonly number[] }[] = CHORDS;

function drawPreview(): void {
  if (!previewSetup || !previewRoll) return;
  const source = document.querySelector<HTMLSelectElement>('#arp-source')!;
  const { P23, P24, P25, P29, P30 } = previewSetup.params;
  const chosen = sources[Number(source.value)] ?? sources[0];
  previewRoll.setNotes(arpeggiate(chosen.notes, { order: P23, glissando: P24, shift: P25, limit: P29, option: P30 }));
  document.querySelector('#arp-summary')!.textContent =
    `Latched notes: ${chosen.notes.map(noteName).join(', ')}. One column is one arpeggiator step (up to 64). ` +
    "Illustration only: the unit's timing, random orders and floating limits can differ.";
  previewRoll.centre();
}

export function openArpPreview(setup: Setup, memory: DeviceMemory): void {
  const dialog = document.querySelector<HTMLDialogElement>('#arp-dialog')!;
  const source = dialog.querySelector<HTMLSelectElement>('#arp-source')!;
  if (!previewRoll) {
    previewRoll = createPianoRoll({ label: 'Arpeggio preview', columns: 64 });
    dialog.querySelector('#arp-roll')!.replaceChildren(previewRoll.element);
    source.addEventListener('change', drawPreview);
  }
  const stored = memory.lists.flatMap(list => {
    if (list.kind !== 'arp') return [];
    const notes = arpNoteEntries(list).filter(isPlayableArpNote);
    return notes.length ? [{ label: `Note list ${list.bank === 'main' ? 'Main' : 'Aux'} ${list.number}`, notes }] : [];
  });
  sources = [...CHORDS, ...stored];
  setChoices(source, sources.map((s, i) => ({ value: i, label: s.label })));
  previewSetup = setup;
  openModal(dialog);
  drawPreview();
}

export interface NoteDialog {
  open(): void;
  update(list: ArpNoteList): void;
}

export function createNoteDialog(
  onToggle: (pitch: number, time: number) => void,
  onRemoveLast: () => void,
  onVelocity: (time: number, level: number) => void,
): NoteDialog {
  const roll = createPianoRoll({ label: 'Note list entry', columns: 16, numbered: true, onToggle, onRemoveLast, onVelocity });
  const dialog = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('#note-dialog')!;
  let attached = false;
  return {
    open() {
      if (!attached) {
        dialog().querySelector('#note-roll')!.replaceChildren(roll.element);
        dialog().addEventListener('close', () => roll.finish());
        attached = true;
      }
      openModal(dialog());
      roll.centre();
    },
    update(list) {
      const notes = readArpSlots(list)
        .map((slot, time) => ({ pitch: slot.note, time, velocity: slot.velocity }))
        .filter(n => isPlayableArpNote(n.pitch));
      roll.setNotes(notes);
      const count = dialog()?.querySelector('#note-count');
      if (count) count.textContent = `${notes.length} of 16 notes. Columns are the order played.`;
    },
  };
}
