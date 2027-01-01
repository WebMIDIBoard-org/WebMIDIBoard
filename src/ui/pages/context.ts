import { decodeDeviceMemory } from '../../codec/memory';
import type { DeviceMemory } from '../../model/models';
import type { Confirm } from '../components/dialog';
import type { CaptureController, CaptureSnapshot } from '../diagnostics/capture';

export interface PageContext {
  readonly controller: CaptureController;
  readonly confirm: Confirm;
  /** Discard drafts across editor pages before switching workspaces. */
  clearDrafts(): void;
  /** Call after any draft change so the sidebar marker updates. */
  dirtyChanged(): void;
}

export interface Page {
  readonly element: HTMLElement;
  isDirty(): boolean;
  clearDrafts(): void;
  /** The page or panel has just become visible. */
  shown?(): void;
  /** It is about to be hidden: commit pending edits and close its own pop-ups. */
  hidden?(): void;
}

export interface MemoryView { readonly memory: DeviceMemory | null; readonly problem: string | null }

let cachedRaw: Uint8Array | null = null;
let cachedView: MemoryView = { memory: null, problem: null };

/** Decode once per distinct image. Never throws. */
export function memoryView(raw: Uint8Array | null): MemoryView {
  if (!raw) return { memory: null, problem: null };
  if (cachedRaw && cachedRaw.length === raw.length && cachedRaw.every((b, i) => b === raw[i])) return cachedView;
  cachedRaw = Uint8Array.from(raw);
  try {
    cachedView = { memory: decodeDeviceMemory(cachedRaw), problem: null };
  } catch (error) {
    cachedView = { memory: null, problem: `The unit's memory could not be decoded. ${error instanceof Error ? error.message : String(error)}` };
  }
  return cachedView;
}

export const EMPTY_TEXT = 'Connect your MIDIBoard and choose Read unit, or open an image on Import/Export.';

/** True when a save can be accepted: offline image, or a current (or staged) image of a ready unit. */
export function canWrite(snapshot: CaptureSnapshot): boolean {
  if (snapshot.busy || !snapshot.raw) return false;
  if (snapshot.workspaceMode === 'offline') return true;
  return snapshot.transportState === 'ready' && (snapshot.rawCurrent || snapshot.hasPendingChanges);
}

/** Message for a successful save, which may be local, staged or written. */
export function savedText(snapshot: CaptureSnapshot, done: string): string {
  if (snapshot.workspaceMode === 'offline') return `${done} It is in the offline image; export it to keep it.`;
  return snapshot.hasPendingChanges ? 'Staged. Choose Write changes to apply it to the unit.' : done;
}

/** Standing warning for a page, or '' when there is none. */
export function writeWarning(snapshot: CaptureSnapshot): string {
  if (snapshot.busy) return 'Working. Controls are locked.';
  if (snapshot.workspaceMode === 'offline' || !snapshot.raw) return '';
  if (snapshot.transportState !== 'ready') return 'The unit is not connected. You can edit, but not save.';
  if (!snapshot.rawCurrent && !snapshot.hasPendingChanges) return 'The connection changed. Choose Read unit again before saving.';
  return '';
}
