// Application shell: toolbar, sidebar, hash routes. The static markup lives in index.html.
import { versionFooterText } from '../version';
import { createConfirm, openModal } from './components/dialog';
import { h, setChoices } from './components/dom';
import { createHistorySplitButton } from './history-dropdown';
import { createCapturePage } from './diagnostics/capture';
import type { CaptureController, CaptureSnapshot, CaptureTransport } from './diagnostics/capture';
import type { Page, PageContext } from './pages/context';
import { createImportExportPage } from './pages/import-export';
import { createInstrumentsPage } from './pages/instruments';
import { createMasterPage } from './pages/master';
import { createListsPage } from './pages/lists';
import { createSetupsPage } from './pages/setups';
import { SHELL_NAVIGATION, isShellConnected, isShellSessionActive, shellConnectionStatus, shellIndicatorState, shellNavigationGuard,
  legacyListMode, shellRouteFromHash, shouldPreventUnload } from './shell';
import type { ShellRoute } from './shell';

export const REPO_URL = 'https://github.com/WebMIDIBoard-org/WebMIDIBoard';

export function startApp(root: HTMLElement, transport: CaptureTransport, controller: CaptureController, isMock: boolean): void {
  const find = <T extends Element>(selector: string): T => root.querySelector<T>(selector)!;
  const midiIn = find<HTMLSelectElement>('#midi-in');
  const midiOut = find<HTMLSelectElement>('#midi-out');
  const connect = find<HTMLButtonElement>('#connect');
  const connectGroup = find<HTMLElement>('#connect-group');
  const connectOptionsToggle = find<HTMLButtonElement>('#connect-options-toggle');
  const connectOptionsMenu = find<HTMLElement>('#connect-options-menu');
  const createMemoryImage = find<HTMLButtonElement>('#create-memory-image');
  const read = find<HTMLButtonElement>('#read-unit');
  const unit = find<HTMLSelectElement>('#unit-id');
  const undoSplit = createHistorySplitButton({
    group: find('#undo-group'),
    action: find<HTMLButtonElement>('#undo'),
    toggle: find<HTMLButtonElement>('#undo-history-toggle'),
    menu: find('#undo-history-menu'),
    onAction: (steps) => controller.undo(steps),
  });
  const redoSplit = createHistorySplitButton({
    group: find('#redo-group'),
    action: find<HTMLButtonElement>('#redo'),
    toggle: find<HTMLButtonElement>('#redo-history-toggle'),
    menu: find('#redo-history-menu'),
    onAction: (steps) => controller.redo(steps),
  });
  const writeControls = find<HTMLElement>('#write-controls');
  const immediately = find<HTMLButtonElement>('#write-immediately');
  const writeChanges = find<HTMLButtonElement>('#write-changes');
  const discardPending = find<HTMLButtonElement>('#discard-pending');
  const editStatus = find<HTMLOutputElement>('#edit-status');
  const status = find<HTMLElement>('#connection-status');
  const statusText = find<HTMLElement>('#connection-status .status-text');
  const workspace = find<HTMLElement>('#workspace');

  find<HTMLAnchorElement>('#repo-link').href = REPO_URL;
  find('#about-links').replaceChildren(
    h('a', { href: REPO_URL }, 'Source code'),
    h('a', { href: `${REPO_URL}/blob/main/LICENSE` }, 'GPL v3 licence'),
    h('a', { href: 'https://github.com/yukulele/piano-roll' }, 'Piano-roll project'));
  find('#about-open').addEventListener('click', () => openModal(find<HTMLDialogElement>('#about-dialog')));
  find('#version-footer').replaceChildren(versionFooterText());

  const links = new Map(SHELL_NAVIGATION.map(item => {
    const link = find<HTMLAnchorElement>(`.nav-link[data-route="${item.route}"]`);
    link.href = item.href;
    return [item.route, link] as const;
  }));

  const confirm = createConfirm(find<HTMLDialogElement>('#confirm-dialog'));
  setChoices(unit, [{ value: '', label: 'Any unit' }, ...Array.from({ length: 128 }, (_, i) =>
    ({ value: i, label: String(i) }))]);

  const pages = new Map<ShellRoute, Page>();
  const dirtyChanged = (): void => {
    for (const [route, page] of pages) links.get(route)!.dataset.dirty = String(page.isDirty());
  };
  const clearDrafts = (): void => {
    for (const page of pages.values()) page.clearDrafts();
    dirtyChanged();
  };
  const context: PageContext = {
    controller,
    confirm,
    clearDrafts,
    dirtyChanged,
  };
  pages.set('master', createMasterPage(context));
  pages.set('setups', createSetupsPage(context));
  pages.set('instruments', createInstrumentsPage(context));
  const lists = createListsPage(context);
  pages.set('lists', lists);
  pages.set('import-export', createImportExportPage(context));
  const diagnostics = createCapturePage(transport, { isMock, controller, verification: true });
  pages.set('diagnostics', { element: diagnostics, isDirty: () => false, clearDrafts: () => {} });
  workspace.replaceChildren(...[...pages.values()].map(page => page.element));

  let active: ShellRoute = 'master';
  let confirmingNavigation = false;

  function applyRoute(requested: ShellRoute): void {
    const changed = requested !== active;
    const previous = active;
    active = requested;
    root.dataset.route = requested;
    for (const [route, page] of pages) page.element.hidden = route !== requested;
    for (const [route, link] of links) link.setAttribute('aria-current', route === requested ? 'page' : 'false');
    if (changed) {
      workspace.scrollTop = 0;
      pages.get(previous)!.hidden?.();
      pages.get(requested)!.shown?.();
    }
  }

  function navigate(): void {
    const requested = shellRouteFromHash(window.location.hash);
    const legacy = legacyListMode(window.location.hash);
    // Commit any edit still waiting in the page being left, so the guard below sees it.
    if (requested !== active) pages.get(active)!.hidden?.();
    if (confirmingNavigation && requested !== active) {
      window.history.replaceState(null, '', SHELL_NAVIGATION.find(i => i.route === active)!.href);
      return;
    }
    const busy = controller.snapshot.busy;
    // Only the page being left matters: undo/redo may hold drafts on other pages.
    const hasUnsavedDrafts = pages.get(active)!.isDirty();
    const decision = shellNavigationGuard(active, requested, busy, hasUnsavedDrafts);
    if (!decision.allowed) {
      window.history.replaceState(null, '', decision.replaceHash ?? SHELL_NAVIGATION.find(i => i.route === active)!.href);
      if (decision.reason === 'busy') return;
      confirmingNavigation = true;
      const destination = SHELL_NAVIGATION.find(i => i.route === requested)!;
      void confirm({
        title: 'Discard unsaved changes?',
        text: `Discard unsaved editor changes and leave this page for ${destination.label}?`,
        ok: 'Discard changes',
      }).then(confirmed => {
        confirmingNavigation = false;
        if (!confirmed || controller.snapshot.busy) return;
        const before = controller.captureDrafts();
        pages.get(active)!.clearDrafts();
        controller.recordDraftEdit('Discard changes', before);
        dirtyChanged();
        window.history.replaceState(null, '', destination.href);
        applyRoute(requested);
        if (legacy) void lists.setMode(legacy);
      });
      return;
    }
    applyRoute(requested);
    if (legacy) {
      window.history.replaceState(null, '', SHELL_NAVIGATION.find(i => i.route === 'lists')!.href);
      void lists.setMode(legacy);
    }
  }

  function ports(select: HTMLSelectElement, list: CaptureSnapshot['inputPorts'], selected: string | null): void {
    setChoices(select, [{ value: '', label: 'Select a device' },
      ...list.map(port => ({ value: port.id, label: port.name ?? port.id }))]);
    select.value = selected ?? '';
    select.title = select.selectedOptions[0]?.textContent ?? '';
  }

  let connectOptionsOpen = false;
  function closeConnectOptions(restoreFocus = false): void {
    if (!connectOptionsOpen) return;
    connectOptionsOpen = false;
    connectOptionsMenu.hidden = true;
    connectOptionsToggle.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', closeConnectOptionsOnOutsideClick);
    document.removeEventListener('keydown', closeConnectOptionsOnEscape);
    if (restoreFocus) connectOptionsToggle.focus();
  }
  function closeConnectOptionsOnOutsideClick(event: MouseEvent): void {
    if (!connectGroup.contains(event.target as Node)) closeConnectOptions();
  }
  function closeConnectOptionsOnEscape(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeConnectOptions(true);
    } else if (event.key === 'Tab') {
      closeConnectOptions();
    }
  }
  function openConnectOptions(): void {
    if (connectOptionsToggle.disabled) return;
    connectOptionsOpen = true;
    connectOptionsMenu.hidden = false;
    connectOptionsToggle.setAttribute('aria-expanded', 'true');
    document.addEventListener('click', closeConnectOptionsOnOutsideClick);
    document.addEventListener('keydown', closeConnectOptionsOnEscape);
    createMemoryImage.focus();
  }
  connectOptionsToggle.addEventListener('click', () => {
    if (connectOptionsOpen) closeConnectOptions();
    else openConnectOptions();
  });
  connectOptionsToggle.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' || connectOptionsOpen) return;
    event.preventDefault();
    openConnectOptions();
  });
  createMemoryImage.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' &&
      event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    createMemoryImage.focus();
  });
  createMemoryImage.addEventListener('click', () => {
    closeConnectOptions(true);
    if (!window.confirm('Creating a new image discards unsaved editor drafts and any unexported offline changes. Continue?')) return;
    if (controller.snapshot.hasPendingChanges) return;
    clearDrafts();
    if (controller.snapshot.workspaceMode === 'offline' && !controller.closeEditorImage(true)) {
      editStatus.textContent = controller.snapshot.error ?? 'Could not close the current offline image.';
      return;
    }
    try {
      if (!controller.createNewEditorImage()) {
        editStatus.textContent = controller.snapshot.error ?? 'Could not create a new memory image.';
      }
    } catch (error) {
      editStatus.textContent = error instanceof Error ? error.message : 'Could not create a new memory image.';
    }
  });

  function toolbar(snapshot: CaptureSnapshot): void {
    ports(midiIn, snapshot.inputPorts, snapshot.selectedInputId);
    ports(midiOut, snapshot.outputPorts, snapshot.selectedOutputId);
    midiIn.disabled = midiOut.disabled = !snapshot.canSelectPorts;
    const sessionActive = isShellSessionActive(snapshot.transportState);
    const connected = isShellConnected(snapshot.transportState);
    const offline = snapshot.workspaceMode === 'offline';
    connect.textContent = offline || connected ? 'Disconnect' : 'Connect';
    connect.dataset.state = offline ? 'offline' : connected ? 'connected' : 'disconnected';
    connect.disabled = offline
      ? snapshot.busy
      : sessionActive ? !snapshot.canDisconnect : (!snapshot.canConnect || snapshot.busy);
    connectOptionsToggle.disabled = createMemoryImage.disabled = snapshot.busy || snapshot.hasPendingChanges;
    if (connectOptionsToggle.disabled) closeConnectOptions();
    read.disabled = !snapshot.canRead;
    unit.value = snapshot.selectedUnitId === null ? '' : String(snapshot.selectedUnitId);
    unit.disabled = !snapshot.canSelectUnitId;
    undoSplit.update(snapshot.canUndo, snapshot.undoHistory);
    redoSplit.update(snapshot.canRedo, snapshot.redoHistory);
    writeControls.hidden = offline;
    immediately.setAttribute('aria-checked', String(snapshot.writeImmediately));
    immediately.disabled = snapshot.busy;
    writeChanges.disabled = !snapshot.canWriteChanges;
    discardPending.disabled = snapshot.busy || !snapshot.hasPendingChanges;
    editStatus.textContent = offline
      ? `Editing ${snapshot.workspaceName ?? 'an offline image'}. Changes stay local until you export them.`
      : snapshot.hasPendingChanges
        ? snapshot.canWriteChanges
          ? 'Changes are staged and have not been written to the unit.'
          : 'Staged changes belong to a different or disconnected unit. Reconnect it to write them.'
        : snapshot.writeImmediately
          ? 'Editor saves write to the unit immediately.'
          : 'Editor saves are staged until you choose Write changes.';
    status.dataset.state = shellIndicatorState(snapshot.transportState, snapshot.busy, offline);
    const text = snapshot.busy && snapshot.progress ? snapshot.progress.text
      : shellConnectionStatus(snapshot.transportState, snapshot.unitId, snapshot.busy, offline);
    statusText.textContent = text;
    status.title = text;
  }

  for (const [select, apply] of [[midiIn, (id: string) => controller.selectInput(id)],
    [midiOut, (id: string) => controller.selectOutput(id)]] as const) {
    select.addEventListener('change', () => {
      if (!select.value) return;
      try { apply(select.value); } catch { controller.refresh(); } // stale port list
    });
  }
  unit.addEventListener('change', () => {
    try { controller.selectUnitId(unit.value === '' ? null : Number(unit.value)); } catch { controller.refresh(); }
  });
  immediately.addEventListener('click', () => controller.setWriteImmediately(!controller.snapshot.writeImmediately));
  writeChanges.addEventListener('click', () => void controller.writePendingChanges());
  discardPending.addEventListener('click', () => void (async () => {
    if (await confirm({ title: 'Discard all staged changes?', text: 'Nothing will be written to the unit.', ok: 'Discard changes' })) {
      controller.discardPendingChanges();
    }
  })());
  connect.addEventListener('click', () => {
    closeConnectOptions();
    const snapshot = controller.snapshot;
    if (snapshot.workspaceMode === 'offline') {
      if (!window.confirm('Close the offline image and discard any editor drafts or changes not exported?')) return;
      clearDrafts();
      if (!controller.closeEditorImage(true)) {
        editStatus.textContent = controller.snapshot.error ?? 'Could not close the offline image.';
      }
    } else if (isShellSessionActive(snapshot.transportState)) {
      controller.disconnect();
    } else {
      void controller.connect();
    }
  });
  read.addEventListener('click', () => void controller.readAll());
  controller.onChange(toolbar);
  controller.onChange(navigate);
  window.addEventListener('hashchange', navigate);
  window.addEventListener('beforeunload', event => {
    if (shouldPreventUnload(controller.snapshot) || [...pages.values()].some(page => page.isDirty())) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  controller.refresh();
  toolbar(controller.snapshot);
  navigate();
  dirtyChanged();
  root.setAttribute('data-app-ready', 'true');
}
