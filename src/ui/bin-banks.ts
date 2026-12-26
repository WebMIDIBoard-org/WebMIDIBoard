// Session-only bin-bank recall grid (plan R28).
//
// The MIDIBoard's three banks of bin buttons are one-press Setup shortcuts
// (docs/editing-capabilities.md §3.7): each bin stores a 0-origin Setup
// number in the first 30 bytes of the $2000 region (`MB_STORAGE.A:BANKS`),
// and `MB_EDIT.A:BINADR`/`BNKEFB` address a bin as `BANKS + (bank−1)×10 +
// (bin−1)`, adding 1 to the stored byte for the Setup number.
//
// This grid recalls a bin the way a sequencer does: it resolves the bin to
// its stored Setup number and sends that number as a two-byte Program
// Change into the unit's MIDI IN. `MB_IOSUBS.A:MDIIN5` (and `MCVPCH`/
// `MINXPN` with MIDI IN on) treats a Program Change whose data byte is
// 0–99 — on the channel Master Parameter 1 (MP1) maps, or on any channel
// when MP1 = 99 — as "select Setup = data + 1". MP1 = 0 disables remote
// Setup change entirely.
//
// Recall is separate from memory writes: the bin bytes and MP1 are *read*
// from the most recent full read, and only Program Changes go out on the
// wire. Nothing here persists (no localStorage) and no SysEx write happens.
// There is no direct MIDI bin-select command; the Program Change *is* the
// recall.

import type { MidiTransportState } from '../transport';
import { TransportStateError } from '../transport';
import {
  MIDI_CHANNEL_MAX,
  MIDI_CHANNEL_MIN,
  buildProgramChangeMessage,
  isSendableTransportState,
  programChangeDescription,
} from './program-change';

/** Three bin banks (`MIDIBORD.A:NBANKS`; displayed 1–3). */
export const BIN_BANKS = 3;

/** Ten bins per bank (`MB_EDIT.A:BNKEFPI` upper limit; displayed 1–10). */
export const BINS_PER_BANK = 10;

/** The bin block is the first 30 bytes of the $2000 region (`MB_STORAGE.A:BANKS`). */
export const BIN_BANK_BYTES = BIN_BANKS * BINS_PER_BANK;

/** MP1 (`MRSCHAN`, Master Parameter 1) sits immediately after the bins. */
export const MP1_OFFSET = BIN_BANK_BYTES;

/** The unit stores Setups 1–99 (`MIDIBORD.A:NSETUPS`; `MVTOSU` comment). */
export const SETUP_NUMBER_MIN = 1;
export const SETUP_NUMBER_MAX = 99;

/**
 * One cell of the bin-bank grid, in the unit's layout: bin `bin` of bank
 * `bank` is the byte at region offset `(bank−1)×10 + (bin−1)`.
 */
export interface BinBankCell {
  /** 1-origin bank number, 1–3. */
  readonly bank: number;
  /** 1-origin bin number, 1–10. */
  readonly bin: number;
  /** The stored 0-origin byte, or `null` without a memory snapshot. */
  readonly stored: number | null;
  /**
   * The 1-origin Setup number the bin recalls (`stored + 1`), or `null`
   * when the stored byte names no Setup: `stored ≥ 99` would be Setup 100
   * or higher, and the unit stores only 99 Setups.
   */
  readonly setup: number | null;
}

/**
 * The 1-origin Setup number a stored bin byte names (the firmware adds 1),
 * or `null` when it names no Setup (`stored ≥ 99` ⇒ Setup 100+, unavailable).
 * @throws {RangeError} on a non-integer byte or a value outside `0–255`.
 */
export function setupNumberFromStored(stored: number): number | null {
  if (!Number.isInteger(stored) || stored < 0 || stored > 255) {
    throw new RangeError(`A bin byte must be an integer 0–255, got ${stored}`);
  }
  const setup = stored + 1;
  return setup >= SETUP_NUMBER_MIN && setup <= SETUP_NUMBER_MAX ? setup : null;
}

/**
 * The 30 bin cells of a device image, in bank-major order (bank 1, bins
 * 1–10, then bank 2, then bank 3). With no image every cell carries
 * `null` — the mapping is *unknown*, which the UI must not display as
 * "empty bins".
 */
export function binBankCells(image: Uint8Array | null): readonly BinBankCell[] {
  const cells: BinBankCell[] = [];
  for (let bank = 1; bank <= BIN_BANKS; bank++) {
    for (let bin = 1; bin <= BINS_PER_BANK; bin++) {
      const offset = (bank - 1) * BINS_PER_BANK + (bin - 1);
      const stored = image !== null && offset < image.length ? image[offset] : null;
      const setup = stored === null ? null : setupNumberFromStored(stored);
      cells.push({ bank, bin, stored, setup });
    }
  }
  return cells;
}

/**
 * Read MP1 (Master Parameter 1 — receive Program Change mapping) from a
 * device image: the byte after the 30 bin bytes. `null` means the mapping
 * is unknown (no snapshot yet), which is distinct from MP1 = 0 (disabled).
 */
export function mp1FromImage(image: Uint8Array | null): number | null {
  if (image === null || image.length <= MP1_OFFSET) {
    return null;
  }
  return image[MP1_OFFSET];
}

/**
 * The channel to send a bin recall on, from the unit's MP1 value:
 * - `0` disables remote Setup change — `null`, nothing can recall;
 * - `1–16` is that exact channel;
 * - `99` (all channels) falls back to the user-selected channel.
 * @throws {RangeError} on a non-integer MP1, an undocumented MP1 value, or
 *   a selected channel outside `MIDI_CHANNEL_MIN`–`MIDI_CHANNEL_MAX`.
 */
export function recallChannel(mp1: number, selected: number): number | null {
  if (!Number.isInteger(mp1)) {
    throw new RangeError(`MP1 must be an integer, got ${mp1}`);
  }
  if (mp1 === 0) {
    return null;
  }
  if (mp1 >= MIDI_CHANNEL_MIN && mp1 <= MIDI_CHANNEL_MAX) {
    return mp1;
  }
  if (mp1 !== 99) {
    throw new RangeError(`MP1 ${mp1} is not a documented receive Program Change mapping`);
  }
  if (!Number.isInteger(selected) || selected < MIDI_CHANNEL_MIN || selected > MIDI_CHANNEL_MAX) {
    throw new RangeError(
      `Selected channel must be an integer ${MIDI_CHANNEL_MIN}–${MIDI_CHANNEL_MAX}, got ${selected}`,
    );
  }
  return selected;
}

/**
 * The narrow surface the grid needs from the capture controller: transport
 * state, the app busy flag, the current image, a wire send, and a change
 * subscription. (The controller's own `onChange` hands a snapshot; the
 * extra argument is ignored here.) Depends on this interface rather than
 * the whole controller so tests can use a double.
 */
export interface BinBankRecallSource {
  /** The transport state; recall requires `ready`. */
  readonly state: MidiTransportState;
  /** `true` while the app has an operation in flight (connect, read, write, or restore). */
  readonly busy: boolean;
  /** The most recent full read — the 8192-byte image — or `null` until one succeeds. */
  readonly raw: Uint8Array | null;
  /** Queue the message to the unit. @throws {TransportStateError} when `busy` or not `ready`. */
  send(message: Uint8Array): void;
  /** Subscribe to state/busy/snapshot changes; returns the unsubscribe. */
  onChange(callback: () => void): () => void;
}

export interface BinBankPanelOptions {
  /** Channel (1–16) used when the unit's MP1 = 99 (all channels); default 1. */
  channel?: number;
}

const disconnectedText = 'Connect a unit to recall Setups from bins.';
const busyText =
  'The app is busy — bin recall is locked until the current operation finishes.';
const noSnapshotText =
  'No memory snapshot yet — read the unit (Hardware verification → Read all) to map its bins.';

/**
 * `recallChannel` without its documented-value strictness: a byte the unit
 * holds that is neither `0`, `1–16`, nor `99` resolves to `null` (disabled)
 * instead of throwing, so a corrupted image cannot crash a render.
 */
function safeRecallChannel(mp1: number, selected: number): number | null {
  try {
    return recallChannel(mp1, selected);
  } catch {
    return null;
  }
}

/** The status line for a source and selected channel; the pure core of the panel. */
export function binBankStatusText(
  source: Pick<BinBankRecallSource, 'state' | 'busy' | 'raw'>,
  selected: number,
  lastSent: string | null,
): string {
  if (source.busy) {
    return busyText;
  }
  if (!isSendableTransportState(source.state)) {
    return disconnectedText;
  }
  const mp1 = mp1FromImage(source.raw);
  if (mp1 === null) {
    return noSnapshotText;
  }
  const channel = safeRecallChannel(mp1, selected);
  if (channel === null) {
    if (mp1 === 0) {
      return (
        'MP1 is disabled (0) — the unit will not change Setup on a received Program Change. ' +
        'Set MP1 in the Master editor to enable bin recall.'
      );
    }
    return `MP1 is ${mp1}, an undocumented value — bin recall is disabled.`;
  }
  const mapping =
    mp1 === 99
      ? `MP1 is 99 (all channels) — bin presses send on the selected channel ${channel}.`
      : `MP1 maps channel ${mp1} — bin presses send on channel ${mp1}.`;
  return lastSent === null ? mapping : `${mapping} ${lastSent}`;
}

/**
 * The shell-level bin-bank recall grid: three rows of ten buttons (one per
 * bin) plus a channel pick used only when the unit's MP1 = 99. A bin is
 * pressable only while the unit is `ready`, the app is not busy, a memory
 * snapshot maps it to a real Setup, and MP1 is not disabled. Pressing a bin
 * sends that Setup number as a Program Change; the grid itself writes no
 * memory and persists nothing.
 */
export function createBinBankPanel(
  source: BinBankRecallSource,
  options: BinBankPanelOptions = {},
): HTMLElement {
  const section = document.createElement('section');
  section.id = 'bin-banks';
  section.insertAdjacentHTML(
    'afterbegin',
    '<h2>Bin Banks</h2>' +
      '<p>One-press Setup recall: each bin stores a Setup number. Pressing a bin sends that number ' +
      'as a Program Change into the unit’s MIDI IN, so the unit selects that Setup. Nothing is written to memory or saved. ' +
      'If MP1 was saved or restored from this app, power-cycle the unit, then turn MIDI IN (merge) on, before using bins.</p>',
  );

  const channelSelect = document.createElement('select');
  channelSelect.setAttribute('aria-label', 'Send channel (used when MP1 is 99, all channels)');
  channelSelect.replaceChildren(
    ...Array.from(
      { length: MIDI_CHANNEL_MAX - MIDI_CHANNEL_MIN + 1 },
      (_, index) => {
        const channel = MIDI_CHANNEL_MIN + index;
        const node = document.createElement('option');
        node.value = String(channel);
        node.textContent = String(channel);
        return node;
      },
    ),
  );
  const optionChannel =
    options.channel !== undefined
      && Number.isInteger(options.channel)
      && options.channel >= MIDI_CHANNEL_MIN
      && options.channel <= MIDI_CHANNEL_MAX
      ? options.channel
      : MIDI_CHANNEL_MIN;
  channelSelect.value = String(optionChannel);

  const rows: HTMLDivElement[] = [];
  const buttons: HTMLButtonElement[] = new Array<HTMLElement>(
    BIN_BANKS * BINS_PER_BANK,
  ).map(() => null as unknown as HTMLButtonElement);
  for (let bank = 1; bank <= BIN_BANKS; bank++) {
    const row = document.createElement('div');
    row.className = 'bin-bank-row';
    const label = document.createElement('span');
    label.textContent = `Bank ${bank}`;
    row.append(label);
    rows.push(row);
    for (let bin = 1; bin <= BINS_PER_BANK; bin++) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = String(bin);
      button.addEventListener('click', () => pressCell((bank - 1) * BINS_PER_BANK + bin - 1));
      row.append(button);
      buttons[(bank - 1) * BINS_PER_BANK + bin - 1] = button;
    }
  }

  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.id = 'bin-bank-status';

  const selectedChannel = (): number => {
    const value = Number(channelSelect.value);
    return Number.isInteger(value) && value >= MIDI_CHANNEL_MIN && value <= MIDI_CHANNEL_MAX
      ? value
      : MIDI_CHANNEL_MIN;
  };

  const render = (): void => {
    const cells = binBankCells(source.raw);
    const mp1 = mp1FromImage(source.raw);
    const channel = mp1 === null ? null : safeRecallChannel(mp1, selectedChannel());
    const sendable = isSendableTransportState(source.state) && !source.busy;
    if (!sendable) {
      delete status.dataset.note;
      delete status.dataset.error;
    }
    channelSelect.disabled = !sendable || (mp1 !== null && mp1 !== 99);
    cells.forEach((cell, index) => {
      const button = buttons[index];
      button.disabled = !sendable || channel === null || cell.setup === null;
      const description =
        cell.setup === null
          ? cell.stored === null
            ? `Bank ${cell.bank}, bin ${cell.bin}: bin mapping unknown`
            : `Bank ${cell.bank}, bin ${cell.bin}: no Setup stored`
          : `Bank ${cell.bank}, bin ${cell.bin}: recall Setup ${cell.setup}`;
      button.title = description;
      button.setAttribute('aria-label', description);
    });
    status.textContent =
      status.dataset.error ?? binBankStatusText(source, selectedChannel(), status.dataset.note ?? null);
  };

  const pressCell = (index: number): void => {
    const cell = binBankCells(source.raw)[index];
    if (cell === undefined || cell.setup === null) return;
    const mp1 = mp1FromImage(source.raw);
    const channel = mp1 === null ? null : safeRecallChannel(mp1, selectedChannel());
    if (channel === null) return;
    let message: Uint8Array;
    try {
      message = buildProgramChangeMessage(channel, cell.setup);
    } catch (error) {
      delete status.dataset.note;
      status.dataset.error =
        error instanceof RangeError
          ? 'Invalid Setup number — this bin cannot be recalled.'
          : 'Could not recall this bin.';
      render();
      return;
    }
    try {
      source.send(message);
    } catch (error) {
      delete status.dataset.note;
      status.dataset.error =
        error instanceof TransportStateError
          ? 'The unit is not available to receive the recall — reconnect, or wait for the current operation to finish.'
          : 'Could not send the recall.';
      render();
      return;
    }
    delete status.dataset.error;
    status.dataset.note = `Sent ${programChangeDescription(channel, cell.setup)} to recall Setup ${cell.setup}. The unit sends no reply; check its display.`;
    render();
  };

  channelSelect.addEventListener('change', () => {
    delete status.dataset.note;
    delete status.dataset.error;
    render();
  });

  source.onChange(render);

  section.append(channelSelect, ...rows, status);
  render();
  return section;
}
