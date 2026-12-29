// Bin-bank editor (replaces the session-only recall grid of plan R28).
//
// The MIDIBoard's three banks of bin buttons are one-press Setup shortcuts
// (docs/editing-capabilities.md §3.7): each bin stores a Setup number
// 1–99 (the stored byte is `setup − 1`) in the first 30 bytes of the $2000
// region, and the unit adds 1 for display and selection.
//
// This editor shows every bin with a Setup picker and offers:
//
//   - **Save bins** — writes all 30 bins in one guarded, full-image-verified
//     ordinary-save (`CaptureController.saveBinBanks`), the same gated path
//     the other editors use;
//   - **Refresh** — discards unsaved edits and re-derives the pickers from
//     the most recent full read;
//   - **Select on unit** (one per bin) — sends the bin's Setup number as a
//     two-byte Program Change (data byte `setup − 1`) into the unit's MIDI
//     IN on the channel its receive-Program-Change setting (MP1) maps, or
//     channel 1 when MP1 = 99 (all channels). This is session-only: no
//     memory write, no browser storage.
//
// Editing and saving work on an offline image or when a device snapshot is
// current and connected; MP1 only gates Select on unit (MP1 = 0 disables
// remote Setup change entirely). If MP1 was saved or restored from this app,
// the user must power-cycle the unit and turn MIDI IN (merge) on before selecting.
// Unsaved picker edits survive failed saves and controller updates; they are
// also discarded when the snapshot stops being current (a port change, device
// loss, or re-probe), because they may then target a different unit. Refresh
// is the other way to discard them.

import { decodeDeviceMemory } from '../codec/memory';
import type { BinBank } from '../model/models';

/** Three bin banks (panel `BANK 1/2/3`; `MIDIBORD.A:NBANKS`). */
export const BIN_BANKS = 3;

/** Ten bins per bank (`MB_EDIT.A:BNKEFPI` upper limit). */
export const BINS_PER_BANK = 10;

/** The unit stores Setups 1–99 (`MIDIBORD.A:NSETUPS`; `MVTOSU` comment). */
export const SETUP_NUMBER_MIN = 1;
export const SETUP_NUMBER_MAX = 99;

/**
 * The 30 bins of a device image, decoded 1-origin (the firmware adds 1 to
 * the stored byte): `null` without a snapshot, or when the last read does
 * not decode as valid device memory.
 */
export interface BinBankView {
  readonly bins: readonly BinBank[] | null;
  /** MP1 (receive Program Change mapping) from the decoded Master record. */
  readonly mp1: number | null;
}

/**
 * Decode the 30 bins and MP1 from a full read, tolerating a bad image:
 * a read with an invalid checksum or an out-of-range bin byte (stored ≥ 99
 * would name Setup 100+) yields `null` values instead of crashing a render.
 */
export function binViewFromRaw(raw: Uint8Array | null): BinBankView {
  if (raw === null) return { bins: null, mp1: null };
  try {
    const memory = decodeDeviceMemory(raw);
    return {
      bins: memory.binBanks.map(bank => ({ number: bank.number, setups: [...bank.setups] })),
      mp1: memory.master.params.MP1,
    };
  } catch {
    return { bins: null, mp1: null };
  }
}

/**
 * The channel a per-bin **Select on unit** uses, from the unit's MP1:
 * - `0` disables remote Setup change → `null`;
 * - `1–16` is that exact channel;
 * - `99` (all channels) falls back to channel 1;
 * - any other (undocumented) byte → `null`.
 */
export function selectChannel(mp1: number): number | null {
  if (!Number.isInteger(mp1)) {
    throw new RangeError(`MP1 must be an integer, got ${mp1}`);
  }
  if (mp1 === 0) return null;
  if (mp1 >= 1 && mp1 <= 16) return mp1;
  if (mp1 === 99) return 1;
  return null;
}

/** The inputs that decide the editor's status line and disabled states. */
export interface BinEditorStatusInput {
  /** `true` while the app has an operation in flight. */
  readonly busy: boolean;
  /** `true` when the selected image is local and has no associated device. */
  readonly offline: boolean;
  /** `true` once the probe has confirmed the unit. */
  readonly ready: boolean;
  /** `true` when a snapshot exists and decodes to the 30 bins. */
  readonly hasBins: boolean;
  /** The decoded MP1, or `null` without a decodable snapshot. */
  readonly mp1: number | null;
  /** The last operation failure from the controller, or `null` when healthy. */
  readonly error: string | null;
  /** `true` when any picker differs from the last device-known value. */
  readonly unsaved: boolean;
  /** The last Select-on-unit confirmation line, or `null`. */
  readonly lastSent: string | null;
}

const busyText =
  'The app is busy — bin editing and selects are locked until the current operation finishes.';
const disconnectedText =
  'Connect to the unit to edit and save bins, or to select Setups.';
const noSnapshotText =
  'No memory snapshot yet — read the unit (Hardware verification → Read all) to map its bins.';
const undecodableText =
  "The last read could not be decoded, so bins cannot be edited. Check the unit's memory on the " +
    'Hardware verification page.';

/** The one-line status text for the editor; the pure core of the panel. */
export function binEditorStatusText(input: BinEditorStatusInput): string {
  if (input.busy) return busyText;
  if (input.offline) {
    if (!input.hasBins || input.mp1 === null) {
      return 'The offline image could not be decoded, so bins cannot be edited.';
    }
    if (input.error !== null) {
      return (
        `Last operation failed — ${input.error} Offline bin edits are kept; try again, ` +
        'or press Refresh to discard them.'
      );
    }
    let text = 'Editing the offline image. Select on unit is disabled.';
    if (input.unsaved) text += ' Unsaved bin edits are kept until you Save bins.';
    if (input.lastSent !== null) text += ` ${input.lastSent}`;
    return text;
  }
  if (!input.ready) return disconnectedText;
  if (!input.hasBins || input.mp1 === null) return noSnapshotText;
  if (input.error !== null) {
    return (
      `Last operation failed — ${input.error} Unsaved bin edits are kept; try again, ` +
        'or press Refresh to discard them.'
    );
  }
  if (input.mp1 === 0) {
    return (
      'MP1 is disabled (0) — the unit will not change Setup on a received Program Change, so ' +
      'Select on unit is locked. Bins can still be edited and saved; set MP1 in the Master editor to enable selects.'
    );
  }
  if (input.mp1 > 16 && input.mp1 !== 99) {
    return (
      `MP1 is ${input.mp1}, an undocumented value — Select on unit is disabled. ` +
        'Bins can still be edited and saved.'
    );
  }
  const channel = selectChannel(input.mp1);
  const mapping =
    input.mp1 === 99
      ? 'MP1 is 99 (all channels) — Select on unit sends on channel 1.'
      : `MP1 maps channel ${input.mp1} — Select on unit sends on channel ${input.mp1}.`;
  let text = mapping;
  if (input.unsaved) text += ' Unsaved bin edits are kept until you Save bins or Refresh.';
  if (input.lastSent !== null) text += ` ${input.lastSent}`;
  return text;
}
