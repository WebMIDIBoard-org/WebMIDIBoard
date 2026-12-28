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
import {
  buildProgramChangeMessage,
  isSendableTransportState,
  programChangeDescription,
} from './program-change';
import type { CaptureSnapshot } from './diagnostics/capture/controller';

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

/**
 * The narrow surface the editor needs from the capture controller. The
 * controller implements it directly; tests may substitute a double.
 */
export interface BinEditorController {
  readonly snapshot: CaptureSnapshot;
  /** Subscribe to snapshot changes; returns the unsubscribe. */
  onChange(callback: (snapshot: CaptureSnapshot) => void): () => void;
  /** Queue the message to the unit. @throws {TransportStateError} when `busy` or not `ready`. */
  sendProgramChange(message: Uint8Array): void;
  /** Save all 30 bins through the ordinary-save gated write path. */
  saveBinBanks(binBanks: readonly BinBank[]): Promise<boolean>;
}

/**
 * The editor-page bin bank editor: three rows of ten cells, each with a Setup
 * picker (1–99) and a **Select on unit** button, plus one **Save bins** and
 * one **Refresh** button and a status line. Mounted on the Editor page.
 * Nothing here persists in the browser.
 */
export function createBinEditorPage(controller: BinEditorController): HTMLElement {
  const section = document.createElement('section');
  section.id = 'bin-banks';
  section.className = 'capture';
  section.insertAdjacentHTML(
    'afterbegin',
    '<h2>Bin Banks</h2>' +
      '<p>Each bin stores a Setup number (1–99). Edit the Setup in any bins, then <strong>Save bins</strong> ' +
      'updates all 30 bins in the open image; for a current device image this uses one guarded, verified write. ' +
      '<strong>Select on unit</strong> sends a bin’s ' +
      'Setup (as Program Change <code>setup − 1</code>) into the unit’s MIDI IN on the channel its receive-Program-Change ' +
      'setting (MP1) maps — channel 1 when MP1 is 99 (all channels) — without writing any memory, and is disabled ' +
      'for an offline image. ' +
      'The app saves nothing in your browser.</p>' +
      '<p>If MP1 was saved or restored from this app, power-cycle the unit and turn MIDI IN (merge) on ' +
      'before using Select on unit.</p>',
  );

  const pickers: HTMLSelectElement[] = new Array(BIN_BANKS * BINS_PER_BANK);
  const selectButtons: HTMLButtonElement[] = new Array(BIN_BANKS * BINS_PER_BANK);
  const rows: HTMLDivElement[] = [];
  for (let bank = 1; bank <= BIN_BANKS; bank += 1) {
    const row = document.createElement('div');
    row.className = 'bin-bank-row';
    const label = document.createElement('span');
    label.textContent = `Bank ${bank}`;
    row.append(label);
    rows.push(row);
    for (let bin = 1; bin <= BINS_PER_BANK; bin += 1) {
      const index = (bank - 1) * BINS_PER_BANK + bin - 1;
      const cell = document.createElement('span');
      cell.className = 'bin-cell';
      const binLabel = document.createElement('span');
      binLabel.textContent = String(bin);
      const picker = document.createElement('select');
      picker.value = '1';
      picker.setAttribute('aria-label', `Bank ${bank}, bin ${bin} Setup`);
      picker.addEventListener('change', () => {
        // An edit is the user's intent: drop any stale select confirmation
        // or failure note and recompute the status now, so the "Unsaved bin
        // edits" line appears without an unrelated render.
        lastSent = null;
        errorNote = null;
        render();
      });
      picker.replaceChildren(
        ...Array.from(
          { length: SETUP_NUMBER_MAX - SETUP_NUMBER_MIN + 1 },
          (_, offset) => {
            const node = document.createElement('option');
            node.value = String(SETUP_NUMBER_MIN + offset);
            node.textContent = String(SETUP_NUMBER_MIN + offset);
            return node;
          },
        ),
      );
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Select';
      button.setAttribute('aria-label', `Bank ${bank}, bin ${bin}: Select on unit`);
      button.addEventListener('click', () => selectCell(index));
      cell.append(binLabel, picker, button);
      row.append(cell);
      pickers[index] = picker;
      selectButtons[index] = button;
    }
  }

  const saveButton = document.createElement('button');
  saveButton.type = 'button';
  saveButton.textContent = 'Save bins';
  saveButton.addEventListener('click', () => {
    void saveClicked();
  });
  const refreshButton = document.createElement('button');
  refreshButton.type = 'button';
  refreshButton.textContent = 'Refresh';
  refreshButton.addEventListener('click', () => refreshClicked());
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.id = 'bin-bank-status';

  /** The 30 bins from the active image; `null` until an image decodes. */
  let base: readonly BinBank[] | null = null;
  let lastSent: string | null = null;
  let errorNote: string | null = null;
  let workspaceId = controller.snapshot.workspaceId;

  const pickerValues = (): number[] =>
    pickers.map((picker) => Number(picker.value));

  const baseValues = (): number[] | null =>
    base === null ? null : base.flatMap((bank) => [...bank.setups]);

  const unsaved = (): boolean => {
    const known = baseValues();
    const current = pickerValues();
    return known !== null && current.some((value, index) => value !== known[index]);
  };

  const currentBins = (): BinBank[] => {
    const values = pickerValues();
    const banks: BinBank[] = [];
    for (let bank = 1; bank <= BIN_BANKS; bank += 1) {
      banks.push({
        number: bank,
        setups: values.slice((bank - 1) * BINS_PER_BANK, bank * BINS_PER_BANK),
      });
    }
    return banks;
  };

  /** Adopt device-known bin values into the pickers (discards local edits). */
  function applyBins(bins: readonly BinBank[]): void {
    bins.forEach((bank) => {
      bank.setups.forEach((setup, bin) => {
        const index = (bank.number - 1) * BINS_PER_BANK + bin;
        const picker = pickers[index];
        if (picker !== undefined && picker.value !== String(setup)) picker.value = String(setup);
      });
    });
  }

  const render = (): void => {
    const snapshot = controller.snapshot;
    const offline = snapshot.workspaceMode === 'offline';
    if (snapshot.workspaceId !== workspaceId) {
      workspaceId = snapshot.workspaceId;
      base = null;
      lastSent = null;
      errorNote = null;
    }
    const ready = isSendableTransportState(snapshot.transportState);
    const view = binViewFromRaw(offline || snapshot.rawCurrent ? snapshot.raw : null);
    if (!offline && !snapshot.rawCurrent) {
      // The snapshot no longer belongs to the unit the ports connect to, so
      // the pickers and any select confirmation may target a different unit:
      // drop both so the next current read overwrites every picker. A failed
      // save keeps the snapshot current, so it does not hit this branch.
      base = null;
      lastSent = null;
    }
    if (view.bins !== null && (base === null || !binsEqual(view.bins, base))) {
      base = view.bins;
      errorNote = null;
      applyBins(base);
    }
    const channel = selectChannel(view.mp1 ?? 0);
    const editable = view.bins !== null && !snapshot.busy && (offline || ready);
    const selectable = !offline && editable && channel !== null;
    for (const picker of pickers) picker.disabled = !editable;
    saveButton.disabled = !editable;
    refreshButton.disabled = snapshot.busy || offline;
    selectButtons.forEach((button) => {
      button.disabled = !selectable;
    });
    const undecodable =
      snapshot.rawCurrent && snapshot.raw !== null && view.bins === null && ready && !snapshot.busy;
    status.textContent =
      errorNote ??
      (undecodable
        ? undecodableText
        : binEditorStatusText({
            busy: snapshot.busy,
            offline,
            ready,
            hasBins: view.bins !== null,
            mp1: view.mp1,
            error: null,
            unsaved: unsaved(),
            lastSent,
          }));
  };

  function selectCell(index: number): void {
    const snapshot = controller.snapshot;
    if (snapshot.workspaceMode === 'offline' || snapshot.busy ||
        !isSendableTransportState(snapshot.transportState)) return;
    const view = binViewFromRaw(snapshot.rawCurrent ? snapshot.raw : null);
    const channel = selectChannel(view.mp1 ?? 0);
    const setup = Number(pickers[index]!.value);
    if (channel === null || pickers[index] === null || Number.isNaN(setup)) {
      errorNote = 'Select on unit is locked — see the status line for why.';
      render();
      return;
    }
    let message: Uint8Array;
    try {
      message = buildProgramChangeMessage(channel, setup);
    } catch (error) {
      errorNote = error instanceof RangeError
        ? `Invalid Setup number — bank ${(index / BINS_PER_BANK + 1) | 0}, bin ${index % BINS_PER_BANK + 1} cannot be selected.`
        : 'Could not select this bin.';
      render();
      return;
    }
    try {
      controller.sendProgramChange(message);
    } catch {
      errorNote =
        'The unit is not available to receive the select — reconnect, or wait for the current operation to finish.';
      render();
      return;
    }
    errorNote = null;
    lastSent =
      `Sent ${programChangeDescription(channel, setup)} to select Setup ${setup}. ` +
      'The unit sends no reply; check its display.';
    render();
  }

  async function saveClicked(): Promise<void> {
    if (saveButton.disabled) return;
    lastSent = null;
    errorNote = null;
    const saved = await controller.saveBinBanks(currentBins());
    if (saved) {
      lastSent = null;
      status.textContent = controller.snapshot.workspaceMode === 'offline'
        ? 'Bins updated in the offline image. Export it to keep the changes.'
        : controller.snapshot.hasPendingChanges
          ? 'Bin edits staged. Press Write changes to apply them to the device.'
          : 'Bins saved and verified.';
    } else {
      errorNote = controller.snapshot.workspaceMode === 'offline'
        ? `Save failed — ${controller.snapshot.error ?? 'the save was blocked.'} Offline bin edits are kept; try again.`
        : `Save failed — ${controller.snapshot.error ?? 'the write was blocked.'} ` +
          'Unsaved bin edits are kept; try again, or press Refresh to discard them.';
      render(); // the pickers keep their edits
    }
  }

  function refreshClicked(): void {
    lastSent = null;
    errorNote = null;
    const snapshot = controller.snapshot;
    const view = binViewFromRaw(snapshot.workspaceMode === 'offline' || snapshot.rawCurrent
      ? snapshot.raw
      : null);
    if (view.bins !== null) {
      base = view.bins;
      applyBins(base);
    }
    render();
  }

  const unsubscribe = controller.onChange(() => {
    // Controller updates may carry a new image; keep the user's picker edits
    // unless the device's own bin values changed underneath them. Do not
    // clear errorNote here: a save or select failure must stay visible until
    // the user saves again, refreshes, selects successfully, edits a picker,
    // or new bins are adopted.
    render();
  });
  void unsubscribe;

  section.append(...rows, saveButton, refreshButton, status);
  render();
  return section;
}

/** Whether two decoded bin views hold the same 30 Setup numbers. */
function binsEqual(left: readonly BinBank[], right: readonly BinBank[]): boolean {
  const leftValues = left.flatMap(bank => [...bank.setups]);
  const rightValues = right.flatMap(bank => [...bank.setups]);
  if (leftValues.length !== rightValues.length) return false;
  return leftValues.every((value, index) => value === rightValues[index]);
}
