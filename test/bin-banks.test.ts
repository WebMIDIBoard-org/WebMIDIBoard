// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { decodeDeviceMemory, encodeDeviceMemory } from '../src/codec/memory';
import type { BinBank } from '../src/model/models';
import type { MidiTransportState } from '../src/transport';
import { TransportStateError } from '../src/transport';
import {
  BIN_BANKS,
  BINS_PER_BANK,
  SETUP_NUMBER_MAX,
  SETUP_NUMBER_MIN,
  binEditorStatusText,
  binViewFromRaw,
  selectChannel,
} from '../src/ui/bin-banks';
import { CaptureController, MOCK_UNIT_ID, MockBoardTransport } from '../src/ui/diagnostics/capture';
import type { CaptureSnapshot } from '../src/ui/diagnostics/capture/controller';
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

function imageWithMp1(mp1: number): Uint8Array {
  const image = Uint8Array.from(validImage());
  image[30] = mp1;
  return withChecksum(image);
}

function imageWithBin(offset: number, setup: number): Uint8Array {
  const image = Uint8Array.from(validImage());
  image[offset] = setup - 1;
  return withChecksum(image);
}

function boardWithImage(allowWrites: boolean): MockBoardTransport {
  const board = new MockBoardTransport({ allowWrites });
  (board as unknown as { region: Uint8Array }).region = validImage();
  return board;
}

describe('selectChannel', () => {
  it('maps MP1 1–16 to the same channel and 99 (all channels) to channel 1', () => {
    for (const channel of [1, 8, 16]) expect(selectChannel(channel)).toBe(channel);
    expect(selectChannel(99)).toBe(1);
  });

  it('disables selects for MP1 0 and undocumented values', () => {
    expect(selectChannel(0)).toBeNull();
    for (const mp1 of [17, 50, 127]) expect(selectChannel(mp1)).toBeNull();
  });

  it('rejects non-integer MP1 values', () => {
    expect(() => selectChannel(1.5)).toThrow(RangeError);
    expect(() => selectChannel(Number.NaN)).toThrow(RangeError);
  });
});

describe('binEditorStatusText', () => {
  const baseInput = {
    busy: false,
    offline: false,
    ready: true,
    hasBins: true,
    mp1: 99,
    error: null,
    unsaved: false,
    lastSent: null,
  };

  it('locks first with the busy reason', () => {
    const text = binEditorStatusText({ ...baseInput, busy: true, ready: false });
    expect(text).toContain('busy');
    expect(text).not.toContain('Connect');
  });

  it('asks for a connection when the unit is not ready', () => {
    expect(binEditorStatusText({ ...baseInput, ready: false })).toContain('Connect to the unit');
  });

  it('describes offline editing without asking for a device connection', () => {
    const text = binEditorStatusText({ ...baseInput, offline: true, ready: false });
    expect(text).toContain('offline image');
    expect(text).toContain('Select on unit is disabled');
    expect(text).not.toContain('Connect to the unit');
  });

  it('asks for a read without a decodable snapshot', () => {
    const text = binEditorStatusText({ ...baseInput, hasBins: false, mp1: null });
    expect(text).toContain('No memory snapshot yet');
  });

  it('locks selects with an MP1 = 0 reason while edits and saves stay available', () => {
    const text = binEditorStatusText({ ...baseInput, mp1: 0 });
    expect(text).toContain('MP1 is disabled (0)');
    expect(text).toContain('Select on unit is locked');
    expect(text).toContain('can still be edited and saved');
  });

  it('names the send channel for documented MP1 values', () => {
    expect(binEditorStatusText(baseInput)).toContain('channel 1');
    expect(binEditorStatusText({ ...baseInput, mp1: 5 })).toContain('channel 5');
  });

  it('flags an undocumented MP1 as a reason for disabled selects', () => {
    const text = binEditorStatusText({ ...baseInput, mp1: 50 });
    expect(text).toContain('undocumented');
    expect(text).toContain('Select on unit is disabled');
  });

  it('appends the unsaved note and the last select confirmation', () => {
    const text = binEditorStatusText({
      ...baseInput,
      unsaved: true,
      lastSent: 'Sent channel 1, program 12 (C0 0B) to select Setup 12.',
    });
    expect(text).toContain('Unsaved bin edits');
    expect(text).toContain('Sent channel 1, program 12 (C0 0B)');
  });

  it('surfaces the last operation failure and how to recover the edits', () => {
    const text = binEditorStatusText({ ...baseInput, error: 'The unit rejected the write.' });
    expect(text).toContain('Last operation failed');
    expect(text).toContain('The unit rejected the write.');
    expect(text).toContain('Refresh to discard');
  });
});

describe('binViewFromRaw', () => {
  it('returns a null view without a raw image', () => {
    expect(binViewFromRaw(null)).toEqual({ bins: null, mp1: null });
  });

  it('decodes the 30 bins 1-origin and the MP1 from a valid image', () => {
    const view = binViewFromRaw(validImage());
    expect(view.mp1).toBe(99);
    const bins = view.bins;
    expect(bins).toHaveLength(3);
    expect(bins?.map((bank) => bank.number)).toEqual([1, 2, 3]);
    expect(bins?.flatMap((bank) => [...bank.setups])).toEqual(
      Array.from({ length: BIN_BANKS * BINS_PER_BANK }, (_, index) => index + 1),
    );
  });

  it('returns a null view when the image cannot be decoded', () => {
    const corrupt = Uint8Array.from(validImage());
    corrupt[5] = 154; // stored 154 would name Setup 155, outside 1–99
    expect(binViewFromRaw(corrupt)).toEqual({ bins: null, mp1: null });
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

/**
 * A `BinEditorController` double: the bin editor only reads five snapshot
 * fields, so the fake holds those and lets tests steer them directly.
 */
class FakeBinController {
  private state: {
    workspaceId: number;
    workspaceMode: 'device' | 'offline';
    transportState: MidiTransportState;
    busy: boolean;
    raw: Uint8Array | null;
    rawCurrent: boolean;
    error: string | null;
  };
  private listeners = new Set<(snapshot: CaptureSnapshot) => void>();
  readonly sent: Uint8Array[] = [];
  readonly saves: BinBank[][] = [];
  saveSucceeds = true;

  constructor(transportState: MidiTransportState, raw: Uint8Array | null = null) {
    this.state = {
      workspaceId: 0,
      workspaceMode: 'device',
      transportState,
      busy: false,
      raw,
      rawCurrent: raw !== null,
      error: null,
    };
  }

  get snapshot(): CaptureSnapshot {
    return this.state as unknown as CaptureSnapshot;
  }

  private notify(): void {
    for (const callback of this.listeners) callback(this.snapshot);
  }

  setTransportState(state: MidiTransportState): void {
    this.state.transportState = state;
    this.notify();
  }

  setBusy(busy: boolean): void {
    this.state.busy = busy;
    this.notify();
  }

  setError(error: string | null): void {
    this.state.error = error;
    this.notify();
  }

  setRaw(raw: Uint8Array | null): void {
    this.state.raw = raw;
    this.state.rawCurrent = raw !== null;
    this.notify();
  }

  setRawCurrent(rawCurrent: boolean): void {
    this.state.rawCurrent = rawCurrent;
    this.notify();
  }

  emit(): void {
    this.notify();
  }

  onChange(callback: (snapshot: CaptureSnapshot) => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  sendProgramChange(message: Uint8Array): void {
    if (this.state.busy) throw new TransportStateError(this.state.transportState, 'send');
    if (this.state.transportState !== 'ready') {
      throw new TransportStateError(this.state.transportState, 'send');
    }
    this.sent.push(message);
  }

  async saveBinBanks(binBanks: readonly BinBank[]): Promise<boolean> {
    this.saves.push(binBanks.map((bank) => ({ number: bank.number, setups: [...bank.setups] })));
    if (!this.saveSucceeds) {
      this.state.error = 'The unit rejected the write.';
      this.notify();
      return false;
    }
    if (this.state.raw !== null) {
      const next = encodeDeviceMemory(
        { ...decodeDeviceMemory(this.state.raw), binBanks: this.saves[this.saves.length - 1]! },
        this.state.raw,
      );
      this.state.raw = next;
      this.state.rawCurrent = true;
    }
    this.state.error = null;
    this.notify();
    return true;
  }
}

function pickersOf(section: HTMLElement): HTMLSelectElement[] {
  return Array.from(section.querySelectorAll<HTMLSelectElement>('select'));
}

function buttonsWithText(section: HTMLElement, text: string): HTMLButtonElement[] {
  return Array.from(section.querySelectorAll<HTMLButtonElement>('button')).filter(
    (button) => button.textContent === text,
  );
}

function statusOf(section: HTMLElement): Element {
  const status = section.querySelector('#bin-bank-status');
  if (status === null) throw new Error('missing status line');
  return status;
}

