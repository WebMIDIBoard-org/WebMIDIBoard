// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeDeviceMemory } from '../src/codec/memory';
import type { ArpNoteList, StoredList } from '../src/model/models';
import {
  ARP_NOTE_MAX,
  ARP_NOTE_MIN,
  arpListDraftIsDirty,
  arpListDraftKey,
  arpListParameterErrors,
  arpListPickerBounds,
  arpListRecallPreview,
  arpNoteEntries,
  arpNoteName,
  arpVelocityForNote,
  arpVelocityPairHex,
  buildArpListPickerOptions,
  createArpListEditorPage,
  isArpList,
  isEditableArpNote,
  isPlayableArpNote,
  prepareArpListSave,
  updateArpListParameter,
} from '../src/ui/arp-list-editor';
import { CaptureController, MOCK_UNIT_ID, MockBoardTransport } from '../src/ui/diagnostics/capture';
import { CHECKSUM_COVERED, CHECKSUM_OFFSET, computeNvrsumRange, NVRAM_SIZE } from '../src/sysex';

/** Main list 90 record offset (aux lists follow ten 30-byte records later). */
const MAIN_90 = 1814;

function validImage(): Uint8Array {
  const image = new Uint8Array(NVRAM_SIZE);
  image.set(Array.from({ length: 30 }, (_, index) => index), 0);
  image.set([99, MOCK_UNIT_ID], 30);
  for (let index = 0; index < 99; index++) image[32 + index * 18 + 17] = 1;
  image[32] = 1;
  image[44] = 0x80;
  // Main list 90 is an arpeggiator note list: P2 = 99, P1 = 3, three playable notes.
  image[MAIN_90 + 0] = 3;   // P1 note count
  image[MAIN_90 + 1] = 99;  // P2 arpeggiator marker
  image[MAIN_90 + 2] = 21;  // P3 A0 (playable)
  image[MAIN_90 + 3] = 45;  // P4 A2 (playable)
  image[MAIN_90 + 4] = 69;  // P5 A4 (playable)
  // P6–P18 stay 00H (unused)
  image[MAIN_90 + 18] = 0x2a; // P19 most recent velocity
  image[MAIN_90 + 19] = 0x23; // P20 pair: P3 velocity 02 (high), P4 velocity 03 (low)
  image[MAIN_90 + 20] = 0x41; // P21 pair: P5 velocity 04 (high), P6 velocity 01 (low)
  image[MAIN_90 + 27] = 0x12; // reserved bytes must survive a save
  image[MAIN_90 + 28] = 0x34;
  image[MAIN_90 + 29] = 0x56;
  for (const offset of [2414, 5262]) {
    for (let index = 0; index < 89; index++) image[offset + index * 32 + 4] = 1;
  }
  image.set([0x4b, 0x4d, 0x53, 0x49], 8110);
  image[8116] = 0xa5;
  const checksum = computeNvrsumRange(image, 0, CHECKSUM_COVERED);
  image[CHECKSUM_OFFSET] = checksum & 0xff;
  image[CHECKSUM_OFFSET + 1] = checksum >> 8;
  return image;
}

function boardWithImage(allowWrites: boolean): MockBoardTransport {
  const board = new MockBoardTransport({ allowWrites });
  (board as unknown as { region: Uint8Array }).region = validImage();
  return board;
}

function mainArp90(image: Uint8Array): ArpNoteList {
  return decodeDeviceMemory(image).lists.find(
    list => list.bank === 'main' && list.number === 90,
  ) as ArpNoteList;
}

describe('Arp list editor', () => {
  // The write gate persists per device in localStorage, which this jsdom file
  // shares between tests; an uncertain write from an earlier test would
  // otherwise gate the next test's save. Start each test from a fresh gate.
  beforeEach(() => {
    localStorage.clear();
  });

  it('provides bounded banked picker options for lists 90 through 99', () => {
    expect(arpListPickerBounds('main')).toEqual({ bank: 'main', min: 90, max: 99 });
    expect(arpListPickerBounds('aux')).toEqual({ bank: 'aux', min: 90, max: 99 });
    expect(buildArpListPickerOptions('main')).toHaveLength(10);
    expect(buildArpListPickerOptions('aux')[0]).toEqual({ value: 90, label: 'Aux 90' });
    expect(buildArpListPickerOptions('aux')[9]).toEqual({ value: 99, label: 'Aux 99' });
    expect(arpListDraftKey('main', 90)).toBe('main:90');
    expect(() => arpListDraftKey('main', 89)).toThrow(RangeError);
    expect(() => arpListDraftKey('main', 100)).toThrow(RangeError);
  });

  it('enforces the documented note domain and the fixed 99 marker', () => {
    expect(ARP_NOTE_MIN).toBe(21);
    expect(ARP_NOTE_MAX).toBe(108);
    const image = validImage();
    const list = mainArp90(image);
    expect(isArpList(list)).toBe(true);
    const plainMidi = decodeDeviceMemory(image).lists.find(
      entry => entry.bank === 'aux' && entry.number === 90,
    ) as StoredList;
    expect(isArpList(plainMidi)).toBe(false);

    expect(isPlayableArpNote(0)).toBe(false);
    expect(isPlayableArpNote(20)).toBe(false);
    expect(isPlayableArpNote(21)).toBe(true);
    expect(isPlayableArpNote(108)).toBe(true);
    expect(isPlayableArpNote(109)).toBe(false);
    expect(isEditableArpNote(0)).toBe(true);
    expect(isEditableArpNote(20)).toBe(false);
    expect(isEditableArpNote(127)).toBe(false);

    // 00H and the playable range are accepted; the engine dead zone is rejected.
    expect(updateArpListParameter(list, 'P3', 0).params.P3).toBe(0);
    expect(() => updateArpListParameter(list, 'P3', 20)).toThrow(RangeError);
    expect(updateArpListParameter(list, 'P3', 21).params.P3).toBe(21);
    expect(updateArpListParameter(list, 'P3', 108).params.P3).toBe(108);
    expect(() => updateArpListParameter(list, 'P3', 109)).toThrow(RangeError);
    expect(() => updateArpListParameter(list, 'P3', 127)).toThrow(RangeError);

    // The 99 format marker never moves.
    expect(updateArpListParameter(list, 'P2', 99).params.P2).toBe(99);
    expect(() => updateArpListParameter(list, 'P2', 98)).toThrow(RangeError);

    expect(arpNoteName(21)).toBe('A0');
    expect(arpNoteName(60)).toBe('C4');
    expect(arpNoteName(108)).toBe('C8');
  });

  it('pairs per-note velocity nibbles even-high / odd-low', () => {
    const list = mainArp90(validImage());
    expect(arpNoteEntries(list)).toEqual([21, 45, 69, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    // P20 = 0x23 pairs P3 (even → high nibble 02) and P4 (odd → low nibble 03).
    expect(arpVelocityForNote(list, 0)).toBe(2);
    expect(arpVelocityForNote(list, 1)).toBe(3);
    expect(arpVelocityForNote(list, 2)).toBe(4);
    expect(arpVelocityForNote(list, 3)).toBe(1);
    expect(arpVelocityPairHex(list, 0)).toBe('23H');
    expect(arpVelocityPairHex(list, 1)).toBe('41H');
    expect(arpVelocityPairHex(list, 7)).toBe('00H');

    const bumped = updateArpListParameter(list, 'P20.high', 15);
    expect(arpVelocityForNote(bumped, 0)).toBe(15);
    expect(arpVelocityForNote(bumped, 1)).toBe(3);
    expect(arpVelocityPairHex(bumped, 0)).toBe('F3H');
    expect(() => updateArpListParameter(list, 'P20.high', 16)).toThrow(RangeError);
    expect(() => updateArpListParameter(list, 'P27.low', 256)).toThrow(RangeError);
    expect(() => arpVelocityForNote(list, 16)).toThrow(RangeError);
    expect(() => arpVelocityPairHex(list, 8)).toThrow(RangeError);
  });

  it('checks the capture count invariant and builds engine recall previews', () => {
    const list = mainArp90(validImage());
    expect(arpListParameterErrors(list)).toEqual([]);
    expect(arpListDraftIsDirty(list, list)).toBe(false);
    expect(arpListDraftIsDirty(list, updateArpListParameter(list, 'P3', 22))).toBe(true);

    const preview = arpListRecallPreview(list);
    expect(preview.declaredCount).toBe(3);
    expect(preview.playableNotes.map(entry => entry.name)).toEqual(['A0', 'A2', 'A4']);
    expect(preview.playableNotes.map(entry => entry.velocity)).toEqual([2, 3, 4]);
    expect(preview.text).toBe('Recall preview (3 playable notes): A0 (vel 02H) A2 (vel 03H) A4 (vel 04H)');

    // Unused 00H entries are skipped; a single playable note reads singular.
    let single = updateArpListParameter(list, 'P1', 1);
    single = updateArpListParameter(single, 'P4', 0);
    single = updateArpListParameter(single, 'P5', 0);
    expect(arpListParameterErrors(single)).toEqual([]);
    expect(arpListRecallPreview(single).text).toBe('Recall preview (1 playable note): A0 (vel 02H)');

    // Everything unused: the engine plays nothing.
    let allUnused = updateArpListParameter(single, 'P1', 0);
    allUnused = updateArpListParameter(allUnused, 'P3', 0);
    expect(arpListParameterErrors(allUnused)).toEqual([]);
    expect(arpListRecallPreview(allUnused).playableNotes).toEqual([]);
    expect(arpListRecallPreview(allUnused).text).toBe(
      'Recall preview: (no playable notes — the engine plays none of the stored entries)',
    );

    // A count mismatch blocks save preparation.
    const mismatched = updateArpListParameter(list, 'P1', 2);
    expect(arpListParameterErrors(mismatched).length).toBeGreaterThan(0);
    expect(() => arpListRecallPreview(mismatched)).toThrow(RangeError);
    expect(() => prepareArpListSave(validImage(), mismatched)).toThrow(RangeError);
  });

  it('rejects saves into plain MIDI slots and preserves the rest of the image', () => {
    const image = validImage();
    const list = mainArp90(image);
    const targetingMidiSlot = { ...list, bank: 'aux', number: 90 } as ArpNoteList;
    expect(() => prepareArpListSave(image, targetingMidiSlot)).toThrow(/plain MIDI list/);

    const edited = updateArpListParameter(list, 'P3', 22);
    const next = prepareArpListSave(image, edited);
    expect(next).not.toEqual(image);
    const saved = mainArp90(next);
    expect(saved.params.P3).toBe(22);
    expect(saved.params.P2).toBe(99);
    // Untouched bytes (including reserved) survive the encode round-trip.
    for (const delta of [5, 19, 27, 28, 29]) {
      expect(next[MAIN_90 + delta]).toBe(image[MAIN_90 + delta]);
    }
    expect(next[31]).toBe(MOCK_UNIT_ID);
  });

  it('saves through the gated, verified controller path and reports blocked writes', async () => {
    const controller = new CaptureController(boardWithImage(true), { isMock: true });
    await controller.connect();
    await controller.readAll();

    const arp90 = mainArp90(controller.snapshot.raw!);
    let edited = updateArpListParameter(arp90, 'P3', 22);
    edited = updateArpListParameter(edited, 'P20.high', 10);
    edited = updateArpListParameter(edited, 'P19', 0x7f);

    expect(await controller.saveArpList(edited)).toBe(true);
    const updated = mainArp90(controller.snapshot.raw!);
    expect(updated.params.P3).toBe(22);
    expect(arpVelocityForNote(updated, 0)).toBe(10);
    expect(updated.params.P19).toBe(0x7f);
    expect(controller.snapshot.raw![MAIN_90 + 27]).toBe(0x12);

    // A P1 that disagrees with the stored note count is rejected before
    // anything is written, through the same validation the UI uses.
    const beforeMismatch = controller.snapshot.raw!;
    const mismatched = { ...updated, params: { ...updated.params, P1: 1 } };
    expect(await controller.saveArpList(mismatched)).toBe(false);
    expect(controller.snapshot.raw).toEqual(beforeMismatch);
    expect(controller.snapshot.error).toBeTruthy();

    // Saving an arp list over a plain MIDI slot fails and leaves the snapshot unchanged.
    const beforeArpAttempt = controller.snapshot.raw!;
    const targetingMidiSlot = { ...updated, bank: 'aux', number: 90 } as ArpNoteList;
    expect(await controller.saveArpList(targetingMidiSlot)).toBe(false);
    expect(controller.snapshot.raw).toEqual(beforeArpAttempt);
    expect(controller.snapshot.error).toBeTruthy();
    controller.close();

    // A failed write leaves the local snapshot unchanged.
    const failingController = new CaptureController(boardWithImage(false), { isMock: true });
    await failingController.connect();
    await failingController.readAll();
    const failedBaseline = failingController.snapshot.raw!;
    expect(await failingController.saveArpList(edited)).toBe(false);
    expect(failingController.snapshot.raw).toEqual(failedBaseline);
    expect(failingController.snapshot.error).toBeTruthy();
    failingController.close();
  });

  it('locks the form during an in-flight save and keeps the saved draft on screen', async () => {
    const controller = new CaptureController(boardWithImage(true), { isMock: true });
    await controller.connect();
    await controller.readAll();

    const page = createArpListEditorPage(controller);
    controller.refresh();

    const note1 = page.querySelector('input[aria-label="Arp note 1"]') as HTMLInputElement;
    note1.value = '16H';
    note1.dispatchEvent(new Event('change'));

    const save = Array.from(page.querySelectorAll('button'))
      .find((button) => button.textContent === 'Save arp list')!;
    save.click();

    // Straight after the click the write is in flight: note inputs, both
    // selects, Discard and Save are all disabled.
    const bank = page.querySelector('select[aria-label="Arpeggiator list bank"]') as HTMLSelectElement;
    const number = page.querySelector('select[aria-label="Arpeggiator list number"]') as HTMLSelectElement;
    const discard = Array.from(page.querySelectorAll('button'))
      .find((button) => button.textContent === 'Discard draft')!;
    expect(save.disabled).toBe(true);
    expect(discard.disabled).toBe(true);
    expect(bank.disabled).toBe(true);
    expect(number.disabled).toBe(true);
    for (const input of page.querySelectorAll('input')) {
      expect((input as HTMLInputElement).disabled).toBe(true);
    }

    const status = page.querySelector('p[role="status"]') as HTMLParagraphElement;
    await vi.waitFor(() => {
      expect(status.textContent).toBe('Arp list saved.');
    });

    // Device and UI agree on the byte that was written, and every control is
    // enabled again except Save and Discard.
    expect(mainArp90(controller.snapshot.raw!).params.P3).toBe(0x16);
    expect((page.querySelector('input[aria-label="Arp note 1"]') as HTMLInputElement).value).toBe('16H');
    expect(save.disabled).toBe(true);
    expect(discard.disabled).toBe(true);
    expect(bank.disabled).toBe(false);
    expect(number.disabled).toBe(false);
    for (const input of page.querySelectorAll('input')) {
      expect((input as HTMLInputElement).disabled).toBe(false);
    }
    controller.close();
  }, 20000);

  it('creates an Arpeggiator Note List in an offline MIDI-list slot', async () => {
    const board = new MockBoardTransport();
    const controller = new CaptureController(board);
    expect(controller.createNewEditorImage()).toBe(true);
    const page = createArpListEditorPage(controller);
    controller.refresh();

    const create = Array.from(page.querySelectorAll('button'))
      .find(button => button.textContent === 'Create empty Arpeggiator Note List in this slot')!;
    expect(create.hidden).toBe(false);
    create.click();

    await vi.waitFor(() => {
      expect(decodeDeviceMemory(controller.snapshot.raw!).lists[0]?.kind).toBe('arp');
      expect(page.querySelector('input[aria-label="Arp note 1"]')).not.toBeNull();
    });
    expect(board.sent).toEqual([]);
    controller.close();
  });
});
