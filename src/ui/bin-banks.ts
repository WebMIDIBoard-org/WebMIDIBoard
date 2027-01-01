// Bin-bank editor (replaces the session-only recall grid of plan R28).
//
// The MIDIBoard's three banks of bin buttons are one-press Setup shortcuts
// (docs/editing-capabilities.md §3.7): each bin stores a Setup number
// 1–99 (the stored byte is `setup − 1`) in the first 30 bytes of the $2000
// region, and the unit adds 1 for display and selection.
//
// The editor (src/ui/pages/master.ts) shows every bin with a Setup picker:
// **Save bin banks** writes all 30 bins in one guarded, full-image-verified
// ordinary save (`CaptureController.saveBinBanks`); **Refresh** discards
// unsaved edits. Unsaved picker edits survive failed saves and controller
// updates.

/** Three bin banks (panel `BANK 1/2/3`; `MIDIBORD.A:NBANKS`). */
export const BIN_BANKS = 3;

/** Ten bins per bank (`MB_EDIT.A:BNKEFPI` upper limit). */
export const BINS_PER_BANK = 10;

/** The unit stores Setups 1–99 (`MIDIBORD.A:NSETUPS`; `MVTOSU` comment). */
export const SETUP_NUMBER_MIN = 1;
export const SETUP_NUMBER_MAX = 99;

/** The inputs that decide the editor's status line. */
export interface BinEditorStatusInput {
  /** `true` while the app has an operation in flight. */
  readonly busy: boolean;
  /** `true` when the selected image is local and has no associated device. */
  readonly offline: boolean;
  /** `true` once the probe has confirmed the unit. */
  readonly ready: boolean;
  /** `true` when any picker differs from the last device-known value. */
  readonly unsaved: boolean;
}

/** The one-line status text for the editor, or '' when there is nothing to say. */
export function binEditorStatusText(input: BinEditorStatusInput): string {
  if (input.busy) return 'The app is busy — bin editing is locked until the current operation finishes.';
  if (input.offline) {
    return input.unsaved
      ? 'Editing the offline image. Unsaved bin edits are kept until you Save bin banks.'
      : 'Editing the offline image.';
  }
  if (!input.ready) return 'Connect to the unit to save bins.';
  return input.unsaved ? 'Unsaved bin edits are kept until you Save bin banks or Refresh.' : '';
}

/** "2 unsaved changes in Bank 1, Bank 3." from per-bank counts, or '' when none. */
export function binUnsavedText(changedPerBank: readonly number[]): string {
  const total = changedPerBank.reduce((sum, count) => sum + count, 0);
  if (total === 0) return '';
  const banks = changedPerBank.flatMap((count, i) => count ? [`Bank ${i + 1}`] : []);
  return `${total} unsaved change${total === 1 ? '' : 's'} in ${banks.join(', ')}.`;
}
