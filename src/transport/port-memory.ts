// Per-browser remembrance of the user's port choice (plan step 26).
//
// WebMIDI exposes no way to filter ports by device: only opaque ids and
// system names. So the app remembers the user's *choice* — one input port,
// one output port, and an optional SysEx unit ID — for the next visit.
//
// Pages-safe: every storage touch is try/catch. If `localStorage` is
// missing or blocked (private mode, a restrictive embed) the app works,
// it simply asks the user to pick the ports again.

import { siteStorageKey } from '../site-storage-key';

/** The remembered ports and optional specific SysEx unit ID. */
export interface PortSelection {
  inputId: string | null;
  outputId: string | null;
  unitId: number | null;
}

/**
 * Persistence seam for the port choice. Implementations must never throw
 * (see the file header) and must return `null` when nothing usable is
 * stored.
 */
export interface PortMemory {
  load(): PortSelection | null;
  save(selection: PortSelection): void;
}

/** localStorage key; the trailing version lets a future schema migrate. */
export const PORT_MEMORY_KEY = siteStorageKey('webmidiboard.transport.ports.v1');

/**
 * A `PortMemory` backed by `localStorage`. Access is captured once and every
 * touch is try/catch, so a missing or blocked storage degrades to "always
 * forgets", never to a crash.
 */
export function localStoragePortMemory(key: string = PORT_MEMORY_KEY): PortMemory {
  let storage: Storage | null = null;
  try {
    storage = globalThis.localStorage ?? null;
  } catch {
    storage = null;
  }
  if (!storage) return {
    load: () => null,
    save: () => { /* nothing to persist */ },
  };
  return {
    load(): PortSelection | null {
      let raw: string | null = null;
      try {
        raw = storage.getItem(key);
      } catch {
        return null;
      }
      if (!raw) return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return null; // corrupt entry: treat as absent
      }
      if (typeof parsed !== 'object' || parsed === null) return null;
      const record = parsed as Record<string, unknown>;
      const inputId = typeof record.inputId === 'string' && record.inputId ? record.inputId : null;
      const outputId =
        typeof record.outputId === 'string' && record.outputId ? record.outputId : null;
      const unitId =
        typeof record.unitId === 'number' &&
        Number.isInteger(record.unitId) &&
        record.unitId >= 0 &&
        record.unitId <= 0x7f
          ? record.unitId
          : null;
      return inputId || outputId || unitId !== null ? { inputId, outputId, unitId } : null;
    },
    save(selection: PortSelection): void {
      try {
        if (!selection.inputId && !selection.outputId && selection.unitId === null) {
          storage.removeItem(key);
        } else {
          storage.setItem(key, JSON.stringify(selection));
        }
      } catch {
        /* storage full or blocked: the app keeps working */
      }
    },
  };
}
