import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PORT_MEMORY_KEY,
  localStoragePortMemory,
} from '../src/transport/port-memory';
import type { PortSelection } from '../src/transport/port-memory';

// PortMemory (plan step 26): per-browser remembrance of the port choice.
//
// The contract is Pages-safe: storage access is try/catch and a missing or
// blocked `localStorage` degrades to "always forgets", never a crash. Node's
// `localStorage` global is a configurable accessor that returns `undefined`
// without `--localstorage-file`, so `vi.stubGlobal` can replace it for tests.

/** A minimal `Storage` double backed by a plain record. */
function fakeStorage(
  options: { failGet?: boolean; failSet?: boolean } = {},
): { storage: Storage; store: Map<string, string> } {
  const store = new Map<string, string>();
  const storage = {
    getItem(key: string) {
      if (options.failGet) throw new Error('storage blocked');
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (options.failSet) throw new Error('storage blocked');
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    get length() {
      return store.size;
    },
  } as unknown as Storage;
  return { storage, store };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('localStoragePortMemory()', () => {
  it('returns null for a fresh store and round-trips a saved choice', () => {
    vi.stubGlobal('localStorage', fakeStorage().storage);
    const memory = localStoragePortMemory();
    expect(memory.load()).toBeNull();
    const choice: PortSelection = { inputId: 'in-1', outputId: 'out-1', unitId: null };
    memory.save(choice);
    expect(memory.load()).toEqual(choice);
  });

  it('persists under PORT_MEMORY_KEY with a versioned name', () => {
    const { storage, store } = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    const memory = localStoragePortMemory();
    memory.save({ inputId: 'in-1', outputId: null, unitId: 0x32 });
    expect(store.get(PORT_MEMORY_KEY)).toBe('{"inputId":"in-1","outputId":null,"unitId":50}');
  });

  it('ignores an empty choice on save (nothing worth remembering)', () => {
    const { storage, store } = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    localStoragePortMemory().save({ inputId: null, outputId: null, unitId: null });
    expect(store.size).toBe(0);
  });

  it('returns null for a corrupt entry instead of throwing', () => {
    const { storage, store } = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    store.set(PORT_MEMORY_KEY, '{not json');
    expect(localStoragePortMemory().load()).toBeNull();
  });

  it('treats non-string fields as absent', () => {
    const { storage, store } = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    store.set(PORT_MEMORY_KEY, JSON.stringify({ inputId: 7, outputId: 'out-1' }));
    expect(localStoragePortMemory().load()).toEqual({
      inputId: null,
      outputId: 'out-1',
      unitId: null,
    });
  });

  it('loads legacy entries without a unit ID and ignores invalid IDs', () => {
    const { storage, store } = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    store.set(PORT_MEMORY_KEY, JSON.stringify({ inputId: 'in-1', outputId: null }));
    expect(localStoragePortMemory().load()).toEqual({
      inputId: 'in-1',
      outputId: null,
      unitId: null,
    });
    store.set(PORT_MEMORY_KEY, JSON.stringify({ inputId: null, outputId: null, unitId: -1 }));
    expect(localStoragePortMemory().load()).toBeNull();
    store.set(PORT_MEMORY_KEY, JSON.stringify({ inputId: null, outputId: null, unitId: 128 }));
    expect(localStoragePortMemory().load()).toBeNull();
  });

  it('survives a storage that throws on get and on set', () => {
    const { storage } = fakeStorage({ failGet: true, failSet: true });
    vi.stubGlobal('localStorage', storage);
    const memory = localStoragePortMemory();
    expect(() => memory.save({ inputId: 'in-1', outputId: null, unitId: null })).not.toThrow();
    expect(memory.load()).toBeNull();
  });

  it('is inert (never throws, always forgets) when localStorage is absent', () => {
    vi.stubGlobal('localStorage', undefined);
    const memory = localStoragePortMemory();
    expect(() => memory.save({ inputId: 'in-1', outputId: null, unitId: null })).not.toThrow();
    expect(memory.load()).toBeNull();
  });

  it('honours a custom key (future schema migrations)', () => {
    const { storage, store } = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    const memory = localStoragePortMemory('my-custom-key');
    memory.save({ inputId: null, outputId: 'out-9', unitId: null });
    expect(store.get('my-custom-key')).toBe('{"inputId":null,"outputId":"out-9","unitId":null}');
    expect(memory.load()).toEqual({ inputId: null, outputId: 'out-9', unitId: null });
  });
});
