// Shared behaviour for pages that edit one stored record at a time.
import type { MemoryRecordKind } from '../../codec/memory';
import type { Bank, DeviceMemory } from '../../model/models';
import { button, createFrame, setMessage } from '../components/dom';
import type { Frame, Tone } from '../components/dom';
import { DraftRegistry, draftValuesEqual } from '../drafts';
import type { CaptureSnapshot } from '../diagnostics/capture';
import { parameterHistoryLabel } from '../history-labels';
import { EMPTY_TEXT, canWrite, memoryView, writeWarning } from './context';
import type { PageContext } from './context';

export interface RecordView<T> {
  readonly draft: T;
  readonly original: T;
  readonly dirty: boolean;
  readonly writable: boolean;
  readonly busy: boolean;
  readonly memory: DeviceMemory;
}

export interface RecordOptions<T> {
  readonly title: string;
  /** `h2` when the page is a panel inside another page. */
  readonly heading?: 'h1' | 'h2';
  /** Optional shared header action group, for pages composed from multiple panels. */
  readonly actions?: HTMLElement;
  readonly key: () => string;
  readonly label: () => string;
  /** The stored record for the current picker selection, or null if this page cannot edit it. */
  readonly read: (memory: DeviceMemory) => T | null;
  /** Explains a null `read`. */
  readonly unavailable: () => string;
  readonly render: (view: RecordView<T>) => void;
  /** How one unsaved change reads in the undo/redo menu. */
  readonly history: { target: () => string; changes: (before: T, after: T) => readonly string[] };
  readonly errors: (draft: T, memory: DeviceMemory) => readonly string[];
  /** The record that Refresh reads again. */
  readonly record: () => { kind: MemoryRecordKind; number: number; bank?: Bank };
  /** Offline only: turn an unavailable slot into an empty record of this page's type. */
  readonly create?: { readonly label: string; readonly run: () => Promise<boolean> };
}

export interface RecordPage<T> {
  readonly frame: Frame;
  readonly actions: HTMLElement;
  readonly drafts: DraftRegistry<T>;
  readonly discard: HTMLButtonElement;
  readonly reload: HTMLButtonElement;
  view(): RecordView<T> | null;
  /** Change the draft as one undo step; equal `mergeKey`s in a row share the step. */
  edit(change: (draft: T) => T, mergeKey?: string): void;
  report(text: string, tone?: Tone): void;
  refresh(): void;
  isDirty(): boolean;
  clearDrafts(): void;
}

export function createRecordPage<T>(ctx: PageContext, options: RecordOptions<T>): RecordPage<T> {
  const frame = createFrame(options.title, options.heading);
  const actions = options.actions ?? frame.actions;
  const drafts = new DraftRegistry<T>();
  ctx.controller.registerDraftSource(drafts);
  let status: { text: string; tone: Tone } = { text: '', tone: 'success' };
  let workspaceId = ctx.controller.snapshot.workspaceId;

  const discard = button('Discard changes', () => void (async () => {
    const key = options.key();
    if (!await ctx.confirm({ title: 'Discard unsaved changes?', text: `Edits to ${options.label()} will be lost.`, ok: 'Discard changes' })) return;
    const before = ctx.controller.captureDrafts();
    drafts.unregister(key);
    ctx.controller.recordDraftEdit(`Discard changes | ${options.label()}`, before);
    refresh();
  })());

  const reload = button('Refresh', () => void (async () => {
    const key = options.key();
    if (ctx.controller.snapshot.hasPendingChanges) return;
    if (drafts.isDirty(key) && !await ctx.confirm({ title: 'Refresh from the unit?', text: `Unsaved edits to ${options.label()} will be lost.`, ok: 'Refresh' })) return;
    if (ctx.controller.snapshot.hasPendingChanges) return;
    drafts.unregister(key);
    const { kind, number, bank } = options.record();
    await ctx.controller.refreshRecord(kind, number, bank);
  })());

  if (options.create) {
    frame.emptyAction.textContent = options.create.label;
    frame.emptyAction.addEventListener('click', () => void (async () => {
      if (!await ctx.confirm({
        title: 'Replace the list in this slot?',
        text: "The slot's current list, if any, will be replaced.",
        ok: 'Create list',
      })) return;
      if (!await options.create!.run()) {
        status = { text: ctx.controller.snapshot.error ?? 'Could not create the list.', tone: 'danger' };
      } else {
        status = { text: '', tone: 'success' };
      }
      refresh();
    })());
  }

  function view(snapshot: CaptureSnapshot = ctx.controller.snapshot): RecordView<T> | null {
    const { memory } = memoryView(snapshot.raw);
    if (!memory) return null;
    const stored = options.read(memory);
    if (stored === null) return null;
    drafts.register(options.key(), options.label(), stored);
    const draft = drafts.get(options.key())!;
    return { draft: draft.current, original: draft.original, dirty: drafts.isDirty(options.key()),
      writable: canWrite(snapshot), busy: snapshot.busy, memory };
  }

  function refresh(): void {
    const snapshot = ctx.controller.snapshot;
    // Opening or closing an offline image replaces the source of every draft.
    if (snapshot.workspaceId !== workspaceId) {
      workspaceId = snapshot.workspaceId;
      drafts.clear();
      status = { text: '', tone: 'success' };
    }
    const current = view(snapshot);
    ctx.dirtyChanged();
    for (const select of actions.querySelectorAll('select')) select.disabled = snapshot.busy;
    discard.disabled = !current || !current.dirty || current.busy;
    reload.disabled = snapshot.busy || snapshot.hasPendingChanges ||
      snapshot.workspaceMode === 'offline' || snapshot.transportState !== 'ready';
    if (!current) {
      const { memory, problem } = memoryView(snapshot.raw);
      frame.setEmpty(problem ?? (memory ? options.unavailable() : EMPTY_TEXT));
      setMessage(frame.message, snapshot.error ?? '', 'danger');
      frame.emptyAction.hidden = !(options.create && memory && snapshot.workspaceMode === 'offline');
      frame.emptyAction.disabled = snapshot.busy;
      return;
    }
    frame.setEmpty(null);
    options.render(current);
    const errors = options.errors(current.draft, current.memory);
    const stored = options.read(current.memory)!;
    const stale = current.dirty && !draftValuesEqual(stored, current.original)
      ? "The unit's copy changed after you started editing. Saving overwrites it." : '';
    const warning = writeWarning(snapshot) || stale;
    const problem = snapshot.error ?? errors.join('; ');
    setMessage(frame.message, problem || warning || status.text,
      problem ? 'danger' : warning ? 'warning' : status.tone);
  }

  return {
    frame, actions, drafts, discard, reload, refresh,
    view: () => view(),
    edit(change, mergeKey) {
      const current = view();
      if (!current) return;
      try {
        const next = change(current.draft);
        const before = ctx.controller.captureDrafts();
        drafts.update(options.key(), next);
        status = { text: '', tone: 'success' };
        ctx.controller.recordDraftEdit(
          parameterHistoryLabel(options.history.target(), options.history.changes(current.draft, next)),
          before, mergeKey);
      } catch (error) {
        status = { text: error instanceof Error ? error.message : 'Invalid value', tone: 'danger' };
      }
      refresh();
    },
    report(text, tone = 'success') { status = { text, tone }; refresh(); },
    isDirty: () => drafts.dirtyDrafts().length > 0,
    clearDrafts() {
      drafts.clear();
      status = { text: '', tone: 'success' };
      refresh();
    },
  };
}
