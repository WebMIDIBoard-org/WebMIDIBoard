export interface DraftState<T> {
  readonly id: string;
  readonly label: string;
  readonly original: T;
  readonly current: T;
}

export type DraftTransition =
  | { readonly type: 'registered'; readonly id: string }
  | { readonly type: 'updated'; readonly id: string }
  | { readonly type: 'committed'; readonly id: string }
  | { readonly type: 'discarded'; readonly id: string };

export interface NavigationGuardDecision {
  readonly allowed: boolean;
  readonly dirtyDraftIds: readonly string[];
  readonly message: string | null;
}

export function cloneDraftValue<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

export function draftValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
    if (a.constructor !== b.constructor) return false;
    const left = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const right = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    return left.length === right.length && left.every((value, index) => value === right[index]);
  }
  const leftIsMap = a instanceof Map;
  const rightIsMap = b instanceof Map;
  const leftIsSet = a instanceof Set;
  const rightIsSet = b instanceof Set;
  if (leftIsMap || rightIsMap || leftIsSet || rightIsSet) {
    if (leftIsMap && rightIsMap) {
      if (a.size !== b.size) return false;
      const unmatched: [unknown, unknown][] = Array.from(b.entries());
      for (const [key, value] of a.entries()) {
        const index = unmatched.findIndex(([otherKey, otherValue]) =>
          draftValuesEqual(key, otherKey) && draftValuesEqual(value, otherValue));
        if (index < 0) return false;
        unmatched.splice(index, 1);
      }
      return true;
    }
    if (leftIsSet && rightIsSet) {
      if (a.size !== b.size) return false;
      const unmatched: unknown[] = Array.from(b.values());
      for (const value of a.values()) {
        const index = unmatched.findIndex(other => draftValuesEqual(value, other));
        if (index < 0) return false;
        unmatched.splice(index, 1);
      }
      return true;
    }
    return false;
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return leftKeys.length === rightKeys.length &&
    leftKeys.every(key => Object.prototype.hasOwnProperty.call(right, key) &&
      draftValuesEqual(left[key], right[key]));
}

export class DraftRegistry<T> {
  private readonly drafts = new Map<string, DraftState<T>>();

  register(id: string, label: string, value: T): DraftTransition {
    if (!id.trim()) throw new RangeError('Draft id is required');
    const existing = this.drafts.get(id);
    if (existing && !draftValuesEqual(existing.original, existing.current)) {
      this.drafts.set(id, { ...existing, label });
      return { type: 'registered', id };
    }
    const original = cloneDraftValue(value);
    this.drafts.set(id, { id, label, original, current: cloneDraftValue(value) });
    return { type: 'registered', id };
  }

  update(id: string, value: T): DraftTransition {
    const draft = this.require(id);
    this.drafts.set(id, { ...draft, current: cloneDraftValue(value) });
    return { type: 'updated', id };
  }

  commit(id: string, value?: T): DraftTransition {
    const draft = this.require(id);
    const current = value === undefined ? draft.current : cloneDraftValue(value);
    this.drafts.set(id, { ...draft, original: cloneDraftValue(current), current: cloneDraftValue(current) });
    return { type: 'committed', id };
  }

  discard(id: string): DraftTransition {
    const draft = this.require(id);
    this.drafts.set(id, { ...draft, current: cloneDraftValue(draft.original) });
    return { type: 'discarded', id };
  }

  unregister(id: string): void {
    this.drafts.delete(id);
  }

  clear(): void {
    this.drafts.clear();
  }

  get(id: string): DraftState<T> | undefined {
    const draft = this.drafts.get(id);
    return draft ? {
      ...draft,
      original: cloneDraftValue(draft.original),
      current: cloneDraftValue(draft.current),
    } : undefined;
  }

  isDirty(id: string): boolean {
    const draft = this.drafts.get(id);
    return !!draft && !draftValuesEqual(draft.original, draft.current);
  }

  dirtyDrafts(): readonly DraftState<T>[] {
    return Array.from(this.drafts.values())
      .filter(draft => !draftValuesEqual(draft.original, draft.current))
      .map(draft => ({
        ...draft,
        original: cloneDraftValue(draft.original),
        current: cloneDraftValue(draft.current),
      }));
  }

  private require(id: string): DraftState<T> {
    const draft = this.drafts.get(id);
    if (!draft) throw new RangeError('Unknown draft: ' + id);
    return draft;
  }
}

export function decideDraftNavigation<T>(
  registry: DraftRegistry<T>,
  destination?: string,
): NavigationGuardDecision {
  const dirtyDrafts = registry.dirtyDrafts();
  const dirtyDraftIds = dirtyDrafts.map(draft => draft.id);
  if (dirtyDraftIds.length === 0) return { allowed: true, dirtyDraftIds: [], message: null };
  const names = dirtyDrafts.map(draft => draft.label).join(', ');
  const target = destination ? ` to ${destination}` : '';
  return {
    allowed: false,
    dirtyDraftIds,
    message: `You have unsaved changes in ${names}. Discard them before leaving${target}?`,
  };
}
