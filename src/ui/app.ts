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
  const context: PageContext = {
    controller,
    confirm,
    dirtyChanged() {
      for (const [route, page] of pages) links.get(route)!.dataset.dirty = String(page.isDirty());
    },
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
    const hasUnsavedDrafts = [...pages.values()].some(page => page.isDirty());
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
        for (const page of pages.values()) page.clearDrafts();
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

  function toolbar(snapshot: CaptureSnapshot): void {
    ports(midiIn, snapshot.inputPorts, snapshot.selectedInputId);
    ports(midiOut, snapshot.outputPorts, snapshot.selectedOutputId);
    midiIn.disabled = midiOut.disabled = !snapshot.canSelectPorts;
    const sessionActive = isShellSessionActive(snapshot.transportState);
    const connected = isShellConnected(snapshot.transportState);
    connect.textContent = connected ? 'Disconnect' : 'Connect';
    connect.dataset.state = connected ? 'connected' : 'disconnected';
    connect.disabled = sessionActive ? !snapshot.canDisconnect : (!snapshot.canConnect || snapshot.busy);
    read.disabled = !snapshot.canRead;
    unit.value = snapshot.selectedUnitId === null ? '' : String(snapshot.selectedUnitId);
    unit.disabled = !snapshot.canSelectUnitId;
    const offline = snapshot.workspaceMode === 'offline';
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
    status.dataset.state = shellIndicatorState(snapshot.transportState, snapshot.busy);
    const text = snapshot.busy && snapshot.progress ? snapshot.progress.text
      : shellConnectionStatus(snapshot.transportState, snapshot.unitId, snapshot.busy);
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
    if (isShellSessionActive(controller.snapshot.transportState)) {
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
  context.dirtyChanged();
  root.setAttribute('data-app-ready', 'true');
}
