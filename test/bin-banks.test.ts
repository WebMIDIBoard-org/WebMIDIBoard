// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { MockTransport, TransportStateError } from '../src/transport';
import type { MidiTransport, MidiTransportState } from '../src/transport';
import {
  BIN_BANKS,
  BIN_BANK_BYTES,
  BINS_PER_BANK,
  MP1_OFFSET,
  SETUP_NUMBER_MAX,
  SETUP_NUMBER_MIN,
  binBankCells,
  binBankStatusText,
  createBinBankPanel,
  mp1FromImage,
  recallChannel,
  setupNumberFromStored,
  type BinBankRecallSource,
} from '../src/ui/bin-banks';

/** An 8192-byte image with given bin bytes (offsets 0–29) and MP1 (offset 30). */
function image(bins: number[], mp1: number): Uint8Array {
  const raw = new Uint8Array(8192);
  bins.forEach((byte, index) => {
    raw[index] = byte;
  });
  raw[MP1_OFFSET] = mp1;
  return raw;
}

describe('bin-bank layout constants', () => {
  it('matches the unit: three banks of ten bins, MP1 after the bin block', () => {
    expect(BIN_BANKS).toBe(3);
    expect(BINS_PER_BANK).toBe(10);
    expect(BIN_BANK_BYTES).toBe(30);
    expect(MP1_OFFSET).toBe(30);
    expect(SETUP_NUMBER_MIN).toBe(1);
    expect(SETUP_NUMBER_MAX).toBe(99);
  });
});

describe('setupNumberFromStored', () => {
  it('adds 1 to the 0-origin byte (the firmware display/recall) within Setups 1–99', () => {
    expect(setupNumberFromStored(0)).toBe(1);
    expect(setupNumberFromStored(1)).toBe(2);
    expect(setupNumberFromStored(98)).toBe(99);
  });

  it('returns null when the byte would name Setup 100 or higher', () => {
    expect(setupNumberFromStored(99)).toBeNull();
    expect(setupNumberFromStored(128)).toBeNull();
    expect(setupNumberFromStored(255)).toBeNull();
  });

  it('rejects values that are not stored bytes', () => {
    expect(() => setupNumberFromStored(-1)).toThrow(RangeError);
    expect(() => setupNumberFromStored(256)).toThrow(RangeError);
    expect(() => setupNumberFromStored(1.5)).toThrow(RangeError);
    expect(() => setupNumberFromStored(Number.NaN)).toThrow(RangeError);
  });
});

describe('binBankCells', () => {
  it('yields 30 cells in bank-major order with 1-origin bank and bin numbers', () => {
    const cells = binBankCells(null);
    expect(cells).toHaveLength(BIN_BANKS * BINS_PER_BANK);
    expect(cells[0]).toMatchObject({ bank: 1, bin: 1 });
    expect(cells[9]).toMatchObject({ bank: 1, bin: 10 });
    expect(cells[10]).toMatchObject({ bank: 2, bin: 1 });
    expect(cells[19]).toMatchObject({ bank: 2, bin: 10 });
    expect(cells[20]).toMatchObject({ bank: 3, bin: 1 });
    expect(cells[29]).toMatchObject({ bank: 3, bin: 10 });
    for (const cell of cells) {
      expect(cell.stored).toBeNull();
      expect(cell.setup).toBeNull();
    }
  });

  it('maps stored bytes to Setup numbers, including the 1–99 boundary', () => {
    const cells = binBankCells(image([0, 1, 98, 99, 128, ...Array(24).fill(0)], 0));
    expect(cells[0].stored).toBe(0);
    expect(cells[0].setup).toBe(1);
    expect(cells[1].setup).toBe(2);
    expect(cells[2].setup).toBe(99);
    expect(cells[3].stored).toBe(99);
    expect(cells[3].setup).toBeNull();
    expect(cells[4].stored).toBe(128);
    expect(cells[4].setup).toBeNull();
  });

  it('places each bank’s bins at the documented stride of 10', () => {
    const cells = binBankCells(image(Array(30).fill(0).map((_, index) => index + 1), 0));
    // Distinct values prove the offsets: bank n bin 1 sits at (n−1)×10.
    expect(cells[0].stored).toBe(1); // bank 1 bin 1, offset 0
    expect(cells[10].stored).toBe(11); // bank 2 bin 1, offset 10
    expect(cells[20].stored).toBe(21); // bank 3 bin 1, offset 20
    expect(cells[29].stored).toBe(30); // bank 3 bin 10, offset 29
  });
});

describe('mp1FromImage', () => {
  it('reads the byte after the 30 bin bytes', () => {
    const raw = image([0], 99);
    expect(mp1FromImage(raw)).toBe(99);
    expect(mp1FromImage(image([0], 16))).toBe(16);
    expect(mp1FromImage(image([0], 0))).toBe(0);
  });

  it('returns null without an image or for a truncated image', () => {
    expect(mp1FromImage(null)).toBeNull();
    expect(mp1FromImage(new Uint8Array(30))).toBeNull();
    const raw = image([0], 7);
    expect(mp1FromImage(raw.subarray(0, 30))).toBeNull();
  });
});

describe('recallChannel', () => {
  it('disables recall when MP1 is 0', () => {
    expect(recallChannel(0, 1)).toBeNull();
    expect(recallChannel(0, 16)).toBeNull();
  });

  it('maps MP1 1–16 to exactly that channel', () => {
    expect(recallChannel(1, 7)).toBe(1);
    expect(recallChannel(5, 1)).toBe(5);
    expect(recallChannel(16, 16)).toBe(16);
  });

  it('falls back to the selected channel when MP1 is 99 (all channels)', () => {
    expect(recallChannel(99, 1)).toBe(1);
    expect(recallChannel(99, 8)).toBe(8);
    expect(recallChannel(99, 16)).toBe(16);
  });

  it('rejects undocumented MP1 values and out-of-range or non-integer selections', () => {
    expect(() => recallChannel(50, 1)).toThrow(RangeError);
    expect(() => recallChannel(1.5, 1)).toThrow(RangeError);
    expect(() => recallChannel(Number.NaN, 1)).toThrow(RangeError);
    expect(() => recallChannel(99, 0)).toThrow(RangeError);
    expect(() => recallChannel(99, 17)).toThrow(RangeError);
    expect(() => recallChannel(99, 1.5)).toThrow(RangeError);
    expect(() => recallChannel(99, Number.NaN)).toThrow(RangeError);
  });
});

describe('binBankStatusText', () => {
  it('reports the app busy before anything else', () => {
    const text = binBankStatusText({ state: 'ready', busy: true, raw: image([11], 3) }, 1, 'x');
    expect(text).toBe(
      'The app is busy — bin recall is locked until the current operation finishes.',
    );
  });

  it('reports disconnected for every non-ready transport state', () => {
    for (const state of [
      'idle',
      'requesting',
      'denied',
      'insecure',
      'unsupported',
      'awaiting-ports',
      'probing',
      'device-lost',
      'closed',
    ] satisfies MidiTransportState[]) {
      expect(binBankStatusText({ state, busy: false, raw: image([11], 3) }, 1, 'x'), state).toBe(
        'Connect a unit to recall Setups from bins.',
      );
    }
  });

  it('explains an unknown mapping when no read has happened yet', () => {
    expect(binBankStatusText({ state: 'ready', busy: false, raw: null }, 1, null)).toBe(
      'No memory snapshot yet — read the unit (Hardware verification → Read all) to map its bins.',
    );
  });

  it('explains a disabled MP1', () => {
    const text = binBankStatusText({ state: 'ready', busy: false, raw: image([11], 0) }, 1, null);
    expect(text).toBe(
      'MP1 is disabled (0) — the unit will not change Setup on a received Program Change. ' +
        'Set MP1 in the Master editor to enable bin recall.',
    );
  });

  it('explains an undocumented MP1 byte instead of crashing', () => {
    expect(binBankStatusText({ state: 'ready', busy: false, raw: image([11], 50) }, 1, null)).toBe(
      'MP1 is 50, an undocumented value — bin recall is disabled.',
    );
  });

  it('names the fixed channel from MP1 1–16', () => {
    expect(
      binBankStatusText({ state: 'ready', busy: false, raw: image([11], 3) }, 7, null),
    ).toBe('MP1 maps channel 3 — bin presses send on channel 3.');
  });

  it('names the user-selected channel from MP1 99', () => {
    expect(
      binBankStatusText({ state: 'ready', busy: false, raw: image([11], 99) }, 8, null),
    ).toBe('MP1 is 99 (all channels) — bin presses send on the selected channel 8.');
  });

  it('appends the last send to a healthy mapping line', () => {
    const text = binBankStatusText(
      { state: 'ready', busy: false, raw: image([11], 99) },
      8,
      'Sent channel 8, program 12 (C7 0B) to recall Setup 12. The unit sends no reply; check its display.',
    );
    expect(text).toContain('MP1 is 99 (all channels)');
    expect(text).toContain('Sent channel 8, program 12 (C7 0B)');
  });
});

/** A `BinBankRecallSource` whose state, busy flag, raw image, and send result a test can steer. */
class TestSource implements BinBankRecallSource {
  state: MidiTransportState = 'idle';
  busy = false;
  raw: Uint8Array | null = null;
  sent: Uint8Array[] = [];
  failSend = false;
  private listeners = new Set<() => void>();

  send(message: Uint8Array): void {
    if (this.busy) throw new TransportStateError(this.state, 'send');
    if (this.state !== 'ready') throw new TransportStateError(this.state, 'send');
    if (this.failSend) throw new TransportStateError(this.state, 'send');
    this.sent.push(message);
  }
  onChange(callback: () => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }
  setState(next: MidiTransportState): void {
    this.state = next;
    this.notify();
  }
  setBusy(busy: boolean): void {
    this.busy = busy;
    this.notify();
  }
  setRaw(raw: Uint8Array | null): void {
    this.raw = raw;
    this.notify();
  }
  /** Re-fire the change listeners (a re-render without a state change). */
  notify(): void {
    for (const listener of this.listeners) listener();
  }
}

describe('Bin Bank panel', () => {
  function statusOf(panel: HTMLElement): HTMLParagraphElement {
    return panel.querySelector<HTMLElement>('[role="status"]') as HTMLParagraphElement;
  }
  function channelSelect(panel: HTMLElement): HTMLSelectElement {
    return panel.querySelector('select') as HTMLSelectElement;
  }
  function binButton(panel: HTMLElement, bank: number, bin: number): HTMLButtonElement {
    return panel.querySelectorAll('button')[
      (bank - 1) * BINS_PER_BANK + bin - 1
    ] as HTMLButtonElement;
  }
  function allButtons(panel: HTMLElement): HTMLButtonElement[] {
    return [...panel.querySelectorAll('button')] as HTMLButtonElement[];
  }

  it('renders 30 bin buttons, one per cell, labelled 1–10 per bank', () => {
    const panel = createBinBankPanel(new TestSource());
    const buttons = allButtons(panel);
    expect(buttons).toHaveLength(30);
    expect(buttons.slice(0, 10).map((node) => node.textContent)).toEqual(
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
    );
    expect(buttons.slice(10, 20).map((node) => node.textContent)).toEqual(
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
    );
    expect(buttons.slice(20, 30).map((node) => node.textContent)).toEqual(
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
    );
  });

  it('is disabled with a disconnected-status line until the transport is ready', () => {
    const source = new TestSource();
    const panel = createBinBankPanel(source);
    expect(allButtons(panel).every((node) => node.disabled)).toBe(true);
    expect(channelSelect(panel).disabled).toBe(true);
    expect(statusOf(panel).textContent).toBe('Connect a unit to recall Setups from bins.');

    source.setState('ready');
    expect(statusOf(panel).textContent).toBe(
      'No memory snapshot yet — read the unit (Hardware verification → Read all) to map its bins.',
    );
  });

  it('stays disabled and says the mapping is unknown until a read provides it', () => {
    const source = new TestSource();
    source.setState('ready');
    const panel = createBinBankPanel(source);
    expect(allButtons(panel).every((node) => node.disabled)).toBe(true);

    source.setRaw(image([11], 3));
    expect(binButton(panel, 1, 1).disabled).toBe(false);
    expect(statusOf(panel).textContent).toBe(
      'MP1 maps channel 3 — bin presses send on channel 3.',
    );
  });

  it('disables every bin and explains itself when MP1 is 0', () => {
    const source = new TestSource();
    source.setState('ready');
    source.setRaw(image([11, 22], 0));
    const panel = createBinBankPanel(source);
    expect(allButtons(panel).every((node) => node.disabled)).toBe(true);
    expect(statusOf(panel).textContent).toBe(
      'MP1 is disabled (0) — the unit will not change Setup on a received Program Change. ' +
        'Set MP1 in the Master editor to enable bin recall.',
    );
  });

  it('disables bins whose stored byte names no Setup, even while connected', () => {
    const source = new TestSource();
    source.setState('ready');
    source.setRaw(image([11, 99, 200], 3));
    const panel = createBinBankPanel(source);
    expect(binButton(panel, 1, 1).disabled).toBe(false);
    expect(binButton(panel, 1, 2).disabled).toBe(true);
    expect(binButton(panel, 1, 3).disabled).toBe(true);
    expect(binButton(panel, 1, 2).title).toBe('Bank 1, bin 2: no Setup stored');
  });

  it('sends the bin’s Setup number as a Program Change on the MP1 channel', () => {
    const source = new TestSource();
    source.setState('ready');
    source.setRaw(image([11], 3));
    const panel = createBinBankPanel(source);
    binButton(panel, 1, 1).click();

    expect(source.sent).toHaveLength(1);
    expect(Array.from(source.sent[0])).toEqual([0xc2, 0x0b]);
    expect(statusOf(panel).textContent).toBe(
      'MP1 maps channel 3 — bin presses send on channel 3. ' +
        'Sent channel 3, program 12 (C2 0B) to recall Setup 12. The unit sends no reply; check its display.',
    );
  });

  it('uses the user-selected channel when MP1 is 99 (all channels)', () => {
    const source = new TestSource();
    source.setState('ready');
    source.setRaw(image([11], 99));
    const panel = createBinBankPanel(source);
    const select = channelSelect(panel);
    expect(select.disabled).toBe(false);
    expect(select.value).toBe('1');

    select.value = '8';
    select.dispatchEvent(new Event('change'));
    binButton(panel, 1, 1).click();

    expect(source.sent).toHaveLength(1);
    expect(Array.from(source.sent[0])).toEqual([0xc7, 0x0b]);
    expect(statusOf(panel).textContent).toBe(
      'MP1 is 99 (all channels) — bin presses send on the selected channel 8. ' +
        'Sent channel 8, program 12 (C7 0B) to recall Setup 12. The unit sends no reply; check its display.',
    );
  });

  it('keeps the channel pick disabled when MP1 fixes the channel', () => {
    const source = new TestSource();
    source.setState('ready');
    source.setRaw(image([11], 3));
    const panel = createBinBankPanel(source);
    expect(channelSelect(panel).disabled).toBe(true);
  });

  it('honors the initial channel option when the unit is omni', () => {
    const source = new TestSource();
    source.setState('ready');
    source.setRaw(image([11], 99));
    const panel = createBinBankPanel(source, { channel: 6 });
    expect(channelSelect(panel).value).toBe('6');
    binButton(panel, 1, 1).click();
    expect(Array.from(source.sent[0])).toEqual([0xc5, 0x0b]);
  });

  it('locks all controls with a busy message while the app is busy, then re-enables', () => {
    const source = new TestSource();
    source.setState('ready');
    source.setRaw(image([11], 3));
    const panel = createBinBankPanel(source);
    expect(binButton(panel, 1, 1).disabled).toBe(false);

    source.setBusy(true);
    expect(allButtons(panel).every((node) => node.disabled)).toBe(true);
    expect(channelSelect(panel).disabled).toBe(true);
    expect(statusOf(panel).textContent).toBe(
      'The app is busy — bin recall is locked until the current operation finishes.',
    );

    source.setBusy(false);
    expect(binButton(panel, 1, 1).disabled).toBe(false);
  });

  it('re-disables on device loss and re-enables when ready again', () => {
    const source = new TestSource();
    source.setState('ready');
    source.setRaw(image([11], 3));
    const panel = createBinBankPanel(source);
    expect(binButton(panel, 1, 1).disabled).toBe(false);

    source.setState('device-lost');
    expect(allButtons(panel).every((node) => node.disabled)).toBe(true);
    expect(statusOf(panel).textContent).toBe('Connect a unit to recall Setups from bins.');

    source.setState('ready');
    expect(binButton(panel, 1, 1).disabled).toBe(false);
  });

  it('drops a stale confirmation on disconnect so it does not reappear', () => {
    const source = new TestSource();
    source.setState('ready');
    source.setRaw(image([11], 3));
    const panel = createBinBankPanel(source);
    binButton(panel, 1, 1).click();
    expect(statusOf(panel).textContent).toContain('Sent channel 3');

    source.setState('device-lost');
    expect(statusOf(panel).textContent).toBe('Connect a unit to recall Setups from bins.');

    source.setState('ready');
    expect(statusOf(panel).textContent).toBe(
      'MP1 maps channel 3 — bin presses send on channel 3.',
    );
  });

  it('reports a refused send instead of throwing', () => {
    const source = new TestSource();
    source.setState('ready');
    source.setRaw(image([11], 3));
    source.failSend = true;
    const panel = createBinBankPanel(source);
    binButton(panel, 1, 1).click();
    expect(source.sent).toHaveLength(0);
    expect(statusOf(panel).textContent).toBe(
      'The unit is not available to receive the recall — reconnect, or wait for the current operation to finish.',
    );
  });

  it('ignores a press on a bin with no valid Setup', () => {
    const source = new TestSource();
    source.setState('ready');
    source.setRaw(image([99], 3));
    const panel = createBinBankPanel(source);
    const button = binButton(panel, 1, 1);
    expect(button.disabled).toBe(true);
    button.click();
    expect(source.sent).toHaveLength(0);
  });

  it('persists nothing across sends (session-only)', () => {
    const source = new TestSource();
    source.setState('ready');
    source.setRaw(image([11, 22, 33], 99));
    const panel = createBinBankPanel(source);
    for (const bank of [1, 2, 3]) {
      for (let bin = 1; bin <= 3; bin++) binButton(panel, bank, bin).click();
    }
    expect(localStorage.length).toBe(0);
  });

  it('sends through a real MockTransport byte-for-byte', () => {
    const transport = new MockTransport(); // starts ready
    // Every bin populated: bin at offset i recalls Setup 12 + i.
    const source: BinBankRecallSource = {
      get state() {
        return transport.state;
      },
      busy: false,
      raw: image(Array.from({ length: 30 }, (_, index) => index + 11), 99),
      send: (message) => transport.send(message),
      onChange: (callback) => transport.onState(() => callback()),
    };
    const panel = createBinBankPanel(source);
    binButton(panel, 2, 6).click();
    expect(transport.sent).toHaveLength(1);
    expect(Array.from(transport.sent[0])).toEqual([0xc0, 0x1a]);
  });
});
