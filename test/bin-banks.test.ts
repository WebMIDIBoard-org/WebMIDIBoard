// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { decodeDeviceMemory, encodeDeviceMemory } from '../src/codec/memory';
import {
  BIN_BANKS,
  BINS_PER_BANK,
  SETUP_NUMBER_MAX,
  SETUP_NUMBER_MIN,
  binEditorStatusText,
  binUnsavedText,
} from '../src/ui/bin-banks';
import { CaptureController, MOCK_UNIT_ID, MockBoardTransport } from '../src/ui/diagnostics/capture';
import { CHECKSUM_COVERED, CHECKSUM_OFFSET, computeNvrsumRange, NVRAM_SIZE } from '../src/sysex';

/** A decodable 8192-byte image: bins stored 0..29 (Setup 1..30), MP1 = 99. */
function validImage(): Uint8Array {
  const image = new Uint8Array(NVRAM_SIZE);
  image.set(Array.from({ length: 30 }, (_, index) => index), 0);
  image.set([99, MOCK_UNIT_ID], 30);
  for (let index = 0; index < 99; index++) image[32 + index * 18 + 17] = 1;
  image[32] = 1;
  image[44] = 0x80;
  for (const offset of [2414, 5262]) {
    for (let index = 0; index < 89; index++) image[offset + index * 32 + 4] = 1;
  }
  image.set([0x4b, 0x4d, 0x53, 0x49], 8110);
  image[8116] = 0xa5;
  return withChecksum(image);
}

function withChecksum(image: Uint8Array): Uint8Array {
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

describe('binEditorStatusText', () => {
  const baseInput = { busy: false, offline: false, ready: true, unsaved: false };

  it('locks first with the busy reason', () => {
    const text = binEditorStatusText({ ...baseInput, busy: true, ready: false });
    expect(text).toContain('busy');
    expect(text).not.toContain('Connect');
  });

  it('asks for a connection when the unit is not ready', () => {
    expect(binEditorStatusText({ ...baseInput, ready: false })).toContain('Connect to the unit');
  });

  it('describes offline editing without asking for a device connection', () => {
    const text = binEditorStatusText({ ...baseInput, offline: true, ready: false, unsaved: true });
    expect(text).toContain('offline image');
    expect(text).toContain('Unsaved bin edits');
    expect(text).not.toContain('Connect to the unit');
  });

  it('is silent when there is nothing to report', () => {
    expect(binEditorStatusText(baseInput)).toBe('');
  });
});

describe('bin byte offsets', () => {
  it('maps all 30 bins to (bank−1)×10 + bin−1 with the stored byte Setup − 1', () => {
    const image = validImage();
    const memory = decodeDeviceMemory(image);
    expect(memory.binBanks).toHaveLength(3);
    for (const bank of memory.binBanks) {
      expect(bank.setups).toHaveLength(10);
      for (let bin = 0; bin < 10; bin += 1) {
        const offset = (bank.number - 1) * 10 + bin;
        expect(bank.setups[bin]).toBe(image[offset]! + 1);
      }
    }
  });

  it('re-encodes every bin at its own offset in a round trip', () => {
    const image = validImage();
    const memory = decodeDeviceMemory(image);
    const setups = Array.from({ length: 30 }, (_, index) => 99 - index);
    const next = encodeDeviceMemory(
      {
        ...memory,
        binBanks: [1, 2, 3].map((number) => ({
          number,
          setups: setups.slice((number - 1) * 10, number * 10),
        })),
      },
      image,
    );
    for (let offset = 0; offset < 30; offset += 1) {
      expect(next[offset]).toBe(setups[offset]! - 1);
    }
  });
});

describe('saveBinBanks', () => {
  it('changes only the edited bin bytes and the checksum', async () => {
    const board = boardWithImage(true);
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();
    const before = Uint8Array.from((board as unknown as { region: Uint8Array }).region);
    const memory = decodeDeviceMemory(controller.snapshot.raw!);
    const bins = memory.binBanks.map((bank) => ({ number: bank.number, setups: [...bank.setups] }));
    bins[0]!.setups[1] = 42; // bank 1, bin 2 → offset 1
    bins[1]!.setups[4] = 7; // bank 2, bin 5 → offset 14
    bins[2]!.setups[9] = 99; // bank 3, bin 10 → offset 29
    expect(await controller.saveBinBanks(bins)).toBe(true);
    const after = (board as unknown as { region: Uint8Array }).region;
    const changed = Array.from({ length: NVRAM_SIZE }, (_, offset) => offset).filter(
      (offset) => before[offset] !== after[offset],
    );
    expect(changed.filter((offset) => offset < 30)).toEqual([1, 14, 29]);
    expect(changed.filter((offset) => offset >= 30)).toEqual(
      [CHECKSUM_OFFSET, CHECKSUM_OFFSET + 1].filter((offset) => before[offset] !== after[offset]),
    );
    expect(after[1]).toBe(42 - 1);
    expect(after[14]).toBe(7 - 1);
    expect(after[29]).toBe(99 - 1);
    const saved = decodeDeviceMemory(controller.snapshot.raw!);
    expect(saved.binBanks[0]!.setups[1]).toBe(42);
    expect(saved.binBanks[1]!.setups[4]).toBe(7);
    expect(saved.binBanks[2]!.setups[9]).toBe(99);
    expect(saved.binBanks[0]!.setups[0]).toBe(1); // untouched bin keeps Setup 1
    controller.close();
  });

  it('refuses to save without an active image', async () => {
    const board = boardWithImage(true);
    const controller = new CaptureController(board, { isMock: true });
    const bins = decodeDeviceMemory(validImage()).binBanks.map((bank) => ({
      number: bank.number,
      setups: [...bank.setups],
    }));
    expect(await controller.saveBinBanks(bins)).toBe(false);
    expect(controller.snapshot.error)
      .toBe('Open a saved image or create a memory image before editing.');
    controller.close();
  });

  it('keeps the last good snapshot when the write is refused', async () => {
    const board = boardWithImage(false);
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();
    const baseline = Uint8Array.from(controller.snapshot.raw!);
    const bins = decodeDeviceMemory(baseline).binBanks.map((bank) => ({
      number: bank.number,
      setups: [...bank.setups],
    }));
    bins[0]!.setups[0] = 99;
    expect(await controller.saveBinBanks(bins)).toBe(false);
    expect(controller.snapshot.error).toBeTruthy();
    expect(controller.snapshot.raw).toEqual(baseline);
    controller.close();
  });
});

describe('binUnsavedText', () => {
  it('is empty with no changes', () => {
    expect(binUnsavedText([0, 0, 0])).toBe('');
  });
  it('counts changes and names the banks', () => {
    expect(binUnsavedText([1, 0, 0])).toBe('1 unsaved change in Bank 1.');
    expect(binUnsavedText([1, 0, 2])).toBe('3 unsaved changes in Bank 1, Bank 3.');
  });
});
