// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeDeviceMemory } from '../src/codec/memory';
import type { MidiList } from '../src/model/models';
import {
  CHANNEL_1_STATUS_BYTES,
  applyChannelModifier,
  buildMidiListPickerOptions,
  channel1StatusLabel,
  formatHexByte,
  isChannel1StatusByte,
  midiListDraftIsDirty,
  midiListDraftKey,
  midiListParameterErrors,
  midiListPickerBounds,
  midiListRecallPreview,
  createMidiListEditorPage,
  parseHexByte,
  prepareMidiListSave,
  updateMidiListParameter,
} from '../src/ui/midi-list-editor';
import { CaptureController, MOCK_UNIT_ID, MockBoardTransport } from '../src/ui/diagnostics/capture';
import { CHECKSUM_COVERED, CHECKSUM_OFFSET, computeNvrsumRange, NVRAM_SIZE } from '../src/sysex';

function validImage(withArpAtAux90 = false): Uint8Array {
  const image = new Uint8Array(NVRAM_SIZE);
  image.set(Array.from({ length: 30 }, (_, index) => index), 0);
  image.set([99, MOCK_UNIT_ID], 30);
  for (let index = 0; index < 99; index++) image[32 + index * 18 + 17] = 1;
  image[32] = 1;
  image[44] = 0x80;
  if (withArpAtAux90) {
    // Aux lists start at offset 2114 (main lists 1814 + 10 * 30).
    image[2114 + 1] = 99;
  }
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

function boardWithImage(allowWrites: boolean, withArpAtAux90 = false): MockBoardTransport {
  const board = new MockBoardTransport({ allowWrites });
  (board as unknown as { region: Uint8Array }).region = validImage(withArpAtAux90);
  return board;
}

describe('MIDI list editor', () => {
  // The write gate persists per device in localStorage, which this jsdom file
  // shares between tests; an uncertain write from an earlier test would
  // otherwise gate the next test's save. Start each test from a fresh gate.
  beforeEach(() => {
    localStorage.clear();
  });

  it('provides bounded banked picker options for lists 90 through 99', () => {
    expect(midiListPickerBounds('main')).toEqual({ bank: 'main', min: 90, max: 99 });
    expect(midiListPickerBounds('aux')).toEqual({ bank: 'aux', min: 90, max: 99 });
    expect(buildMidiListPickerOptions('main')).toHaveLength(10);
    expect(buildMidiListPickerOptions('aux')[0]).toEqual({ value: 90, label: 'Aux 90' });
    expect(buildMidiListPickerOptions('aux')[9]).toEqual({ value: 99, label: 'Aux 99' });
    expect(midiListDraftKey('main', 90)).toBe('main:90');
    expect(() => midiListDraftKey('main', 89)).toThrow(RangeError);
    expect(() => midiListDraftKey('main', 100)).toThrow(RangeError);
  });

  it('recognizes channel-1 status bytes and parses/formats hex bytes', () => {
    expect(CHANNEL_1_STATUS_BYTES.map(entry => entry.byte)).toEqual([
      0x80, 0x90, 0xa0, 0xb0, 0xc0, 0xd0, 0xe0,
    ]);
    for (const entry of CHANNEL_1_STATUS_BYTES) {
      expect(isChannel1StatusByte(entry.byte)).toBe(true);
      expect(channel1StatusLabel(entry.byte)).toBe(entry.label);
    }
    expect(isChannel1StatusByte(0x91)).toBe(false);
    expect(isChannel1StatusByte(0xf0)).toBe(false);
    expect(isChannel1StatusByte(0x7f)).toBe(false);
    expect(channel1StatusLabel(0xf0)).toBeNull();

    expect(formatHexByte(0x09)).toBe('09H');
    expect(formatHexByte(0xb0)).toBe('B0H');
    expect(parseHexByte('b0')).toBe(0xb0);
    expect(parseHexByte('B0H')).toBe(0xb0);
    expect(parseHexByte('0x7f')).toBe(0x7f);
    expect(() => parseHexByte('GG')).toThrow(RangeError);
    expect(() => parseHexByte('100')).toThrow(RangeError);
  });

  it('applies channel-modifier rules and enforces modifier boundaries', () => {
    expect(applyChannelModifier(0x90, 0)).toBe(0x90);
    expect(applyChannelModifier(0x90, 1)).toBe(0x90);
    expect(applyChannelModifier(0x90, 16)).toBe(0x9f);
    expect(applyChannelModifier(0xe0, 5)).toBe(0xe4);

    // Non-channel-1 status, data bytes, and SysEx 0xF0 remain unchanged.
    expect(applyChannelModifier(0x91, 5)).toBe(0x91);
    expect(applyChannelModifier(0x7f, 5)).toBe(0x7f);
    expect(applyChannelModifier(0xf0, 5)).toBe(0xf0);
    expect(applyChannelModifier(0xf7, 5)).toBe(0xf7);

    expect(() => applyChannelModifier(0x90, -1)).toThrow(RangeError);
    expect(() => applyChannelModifier(0x90, 17)).toThrow(RangeError);
    expect(() => applyChannelModifier(0x90, 99)).toThrow(RangeError);

    const memory = decodeDeviceMemory(validImage());
    const list = memory.lists.find(l => l.bank === 'main' && l.number === 90) as MidiList;
    expect(updateMidiListParameter(list, 'P2', 0).params.P2).toBe(0);
    expect(updateMidiListParameter(list, 'P2', 16).params.P2).toBe(16);
    expect(() => updateMidiListParameter(list, 'P2', -1)).toThrow(RangeError);
    expect(() => updateMidiListParameter(list, 'P2', 17)).toThrow(RangeError);
    expect(() => updateMidiListParameter(list, 'P2', 99)).toThrow(RangeError);
    expect(() => updateMidiListParameter(list, 'P1', 29)).toThrow(RangeError);
    expect(() => updateMidiListParameter(list, 'P3', 256)).toThrow(RangeError);
  });

  it('builds recall-stream previews up to P1 bytes with modifier applied', () => {
    const memory = decodeDeviceMemory(validImage());
    let list = memory.lists.find(l => l.bank === 'main' && l.number === 90) as MidiList;
    expect(midiListRecallPreview(list)).toEqual({
      byteCount: 0,
      modifier: 0,
      rawBytes: [],
      transmittedBytes: [],
      hexStream: '',
    });

    list = updateMidiListParameter(list, 'P1', 5);
    list = updateMidiListParameter(list, 'P2', 4);
    list = updateMidiListParameter(list, 'P3', 0xb0);
    list = updateMidiListParameter(list, 'P4', 0x07);
    list = updateMidiListParameter(list, 'P5', 0x64);
    list = updateMidiListParameter(list, 'P6', 0xf0);
    list = updateMidiListParameter(list, 'P7', 0xc2);
    list = updateMidiListParameter(list, 'P8', 0x90); // beyond P1=5, must not be transmitted

    expect(midiListDraftIsDirty(memory.lists[0] as MidiList, list)).toBe(true);
    expect(midiListParameterErrors(list)).toEqual([]);
    expect(midiListRecallPreview(list)).toEqual({
      byteCount: 5,
      modifier: 4,
      rawBytes: [0xb0, 0x07, 0x64, 0xf0, 0xc2],
      transmittedBytes: [0xb3, 0x07, 0x64, 0xf0, 0xc2],
      hexStream: 'B3H 07H 64H F0H C2H',
    });
  });

  it('rejects invalid saves and verifies gated saves vs failed writes', async () => {
    const arpImage = validImage(true);
    const memory = decodeDeviceMemory(arpImage);
    const main90 = memory.lists.find(l => l.bank === 'main' && l.number === 90) as MidiList;
    const invalidP2 = { ...main90, params: { ...main90.params, P2: 99 } };
    expect(() => prepareMidiListSave(arpImage, invalidP2)).toThrow(RangeError);
    const targetingArpSlot: MidiList = { ...main90, bank: 'aux', number: 90 };
    expect(() => prepareMidiListSave(arpImage, targetingArpSlot)).toThrow(RangeError);

    const board = boardWithImage(true, true);
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();

    let edited = updateMidiListParameter(main90, 'P1', 3);
    edited = updateMidiListParameter(edited, 'P2', 2);
    edited = updateMidiListParameter(edited, 'P3', 0xb0);
    edited = updateMidiListParameter(edited, 'P4', 0x01);
    edited = updateMidiListParameter(edited, 'P5', 0x40);

    expect(await controller.saveMidiList(edited)).toBe(true);
    const updated = decodeDeviceMemory(controller.snapshot.raw!).lists.find(
      l => l.bank === 'main' && l.number === 90,
    ) as MidiList;
    expect(updated.params.P1).toBe(3);
    expect(updated.params.P2).toBe(2);
    expect(updated.params.P3).toBe(0xb0);

    // Rejects saving over an arp slot (Aux 90) without changing snapshot.raw.
    const beforeArpAttempt = controller.snapshot.raw!;
    expect(await controller.saveMidiList(targetingArpSlot)).toBe(false);
    expect(controller.snapshot.raw).toEqual(beforeArpAttempt);
    expect(controller.snapshot.error).toBeTruthy();
    controller.close();

    // Failed write leaves local snapshot unchanged.
    const failingController = new CaptureController(boardWithImage(false), { isMock: true });
    await failingController.connect();
    await failingController.readAll();
    const failedBaseline = failingController.snapshot.raw!;
    expect(await failingController.saveMidiList(edited)).toBe(false);
    expect(failingController.snapshot.raw).toEqual(failedBaseline);
    expect(failingController.snapshot.error).toBeTruthy();
    failingController.close();
  });

  it('locks the form during an in-flight save and keeps the saved draft on screen', async () => {
    const controller = new CaptureController(boardWithImage(true), { isMock: true });
    await controller.connect();
    await controller.readAll();

    const page = createMidiListEditorPage(controller);
    controller.refresh();

    const byte1 = page.querySelector('input[aria-label="Message byte 1"]') as HTMLInputElement;
    byte1.value = '11H';
    byte1.dispatchEvent(new Event('change'));

    const save = Array.from(page.querySelectorAll('button'))
      .find((button) => button.textContent === 'Save MIDI list')!;
    save.click();

    // Straight after the click the write is in flight: every byte input, the
    // parameter inputs, both selects, and Discard, Save and the status helper
    // buttons are all disabled.
    const bank = page.querySelector('select[aria-label="MIDI list bank"]') as HTMLSelectElement;
    const number = page.querySelector('select[aria-label="MIDI list number"]') as HTMLSelectElement;
    const discard = Array.from(page.querySelectorAll('button'))
      .find((button) => button.textContent === 'Discard draft')!;
    expect(save.disabled).toBe(true);
    expect(discard.disabled).toBe(true);
    expect(bank.disabled).toBe(true);
    expect(number.disabled).toBe(true);
    for (const input of page.querySelectorAll('input')) {
      expect((input as HTMLInputElement).disabled).toBe(true);
    }
    for (const button of page.querySelectorAll('button')) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }

    const status = page.querySelector('p[role="status"]') as HTMLParagraphElement;
    await vi.waitFor(() => {
      expect(status.textContent).toBe('MIDI list saved.');
    });

    // Device and UI agree on the byte that was written, and every control is
    // enabled again except Save and Discard.
    const memory = decodeDeviceMemory(controller.snapshot.raw!);
    const saved = memory.lists.find(l => l.bank === 'main' && l.number === 90) as MidiList;
    expect(saved.params.P3).toBe(0x11);
    expect((page.querySelector('input[aria-label="Message byte 1"]') as HTMLInputElement).value).toBe('11H');
    expect(save.disabled).toBe(true);
    expect(discard.disabled).toBe(true);
    expect(bank.disabled).toBe(false);
    expect(number.disabled).toBe(false);
    for (const input of page.querySelectorAll('input')) {
      expect((input as HTMLInputElement).disabled).toBe(false);
    }
    for (const button of page.querySelectorAll('button')) {
      const element = button as HTMLButtonElement;
      const isActionControl = element.textContent === 'Save MIDI list' ||
        element.textContent === 'Discard draft' ||
        element.textContent === 'Refresh';
      expect(element.disabled).toBe(isActionControl && element.textContent !== 'Refresh');
    }
    controller.close();
  }, 20000);
});
