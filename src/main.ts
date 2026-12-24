// One static Pages entry point. Hash navigation works on GitHub Pages without
// server rewrites and keeps a single MIDI connection across views.
import { versionFooterText } from './version';
import { WebMidiTransport } from './transport';
import { createCapturePage, CaptureController, MockBoardTransport } from './ui/diagnostics/capture';
import { SHELL_NAVIGATION, shellConnectionStatus, shellRouteFromHash } from './ui/shell';
import { decodeBackupFile, type BackupFileFormat } from './backup-formats';

const app = document.getElementById('app');
if (app) {
  const useMock = import.meta.env.DEV && new URLSearchParams(window.location.search).has('mock');
  const transport = useMock ? new MockBoardTransport({ allowWrites: true }) : new WebMidiTransport();
  const controller = new CaptureController(transport, { isMock: useMock });
  const nav = document.createElement('nav');
  nav.setAttribute('aria-label', 'Main navigation');
  const navLinks = new Map(
    SHELL_NAVIGATION.map((item) => {
      const link = document.createElement('a');
      link.href = item.href;
      link.textContent = item.label;
      return [item.route, link] as const;
    }),
  );
  nav.append(...Array.from(navLinks.values()).flatMap((link, index) =>
    index === 0 ? [link] : [document.createTextNode(' | '), link],
  ));
  const connectionStatus = document.createElement('p');
  connectionStatus.setAttribute('role', 'status');
  connectionStatus.id = 'connection-status';
  const home = createCapturePage(transport, { isMock: useMock, controller });
  const diagnostics = createCapturePage(transport, { isMock: useMock, controller, verification: true });
  const backup = createBackupPage(controller);
  const footer = document.createElement('footer');
  footer.id = 'version-footer';
  footer.replaceChildren(versionFooterText());
  let activeRoute: ReturnType<typeof shellRouteFromHash> = 'editor';
  function navigate(): void {
    const requested = shellRouteFromHash(window.location.hash);
    if (controller.snapshot.busy && requested !== activeRoute) {
      window.history.replaceState(null, '', SHELL_NAVIGATION.find((item) => item.route === activeRoute)?.href ?? '#/');
      return;
    }
    activeRoute = requested;
    app!.dataset.route = requested;
    home.hidden = requested !== 'editor';
    backup.hidden = requested !== 'backup';
    diagnostics.hidden = requested !== 'diagnostics';
    for (const [route, link] of navLinks) {
      link.setAttribute('aria-current', route === requested ? 'page' : 'false');
    }
    connectionStatus.textContent = shellConnectionStatus(
      controller.snapshot.transportState,
      controller.snapshot.unitId,
      controller.snapshot.busy,
    );
  }
  controller.onChange(navigate);
  window.addEventListener('hashchange', navigate);
  window.addEventListener('beforeunload', (event) => {
    if (controller.snapshot.busy) { event.preventDefault(); event.returnValue = ''; }
  });
  app.replaceChildren(nav, connectionStatus, home, backup, diagnostics, footer);
  navigate();
  app.setAttribute('data-app-ready', 'true');
}

function createBackupPage(controller: CaptureController): HTMLElement {
  const section = document.createElement('section');
  section.className = 'capture';
  const title = document.createElement('h1');
  title.textContent = 'Backup & restore';
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.bin,.syx,.json';
  input.setAttribute('aria-label', 'Saved image file');
  const importButton = document.createElement('button');
  importButton.textContent = 'Import';
  const exportButton = document.createElement('button');
  exportButton.textContent = 'Export .json';
  const refreshButton = document.createElement('button');
  refreshButton.textContent = 'Refresh from device';
  const confirm = document.createElement('input');
  confirm.type = 'checkbox';
  confirm.id = 'restore-confirm';
  const confirmLabel = document.createElement('label');
  confirmLabel.htmlFor = confirm.id;
  confirmLabel.textContent = 'I confirmed this is the correct backup and unit.';
  const restoreButton = document.createElement('button');
  restoreButton.textContent = 'Restore saved image';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');

  controller.onChange((snapshot) => {
    importButton.disabled = snapshot.busy;
    refreshButton.disabled = snapshot.busy || snapshot.transportState !== 'ready';
    exportButton.disabled = snapshot.raw === null;
    confirm.disabled = snapshot.busy || snapshot.raw === null || snapshot.transportState !== 'ready';
    restoreButton.disabled = snapshot.busy || !confirm.checked || snapshot.raw === null ||
      snapshot.transportState !== 'ready';
  });

  importButton.addEventListener('click', async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const format: BackupFileFormat =
        file.name.toLowerCase().endsWith('.syx') ? 'syx' :
        file.name.toLowerCase().endsWith('.json') ? 'json' : 'bin';
      const contents = format === 'json'
        ? await file.text()
        : new Uint8Array(await file.arrayBuffer());
      const image = decodeBackupFile(format, contents);
      controller.importImage(image, file.name);
      status.textContent = `Imported ${file.name}.`;
      confirm.checked = false;
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not import the saved image.';
    }
  });
  refreshButton.addEventListener('click', () => { void controller.readAll(); });
  exportButton.addEventListener('click', () => {
    const file = controller.downloadFiles('saved-image').find((item) => item.name.endsWith('.json'));
    if (!file) return;
    const url = URL.createObjectURL(new Blob([file.data as BlobPart], { type: file.mime }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = file.name;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  });
  confirm.addEventListener('change', () => controller.refresh());
  restoreButton.addEventListener('click', () => {
    void controller.restoreSavedImage(confirm.checked).then((result) => {
      status.textContent = result;
      confirm.checked = false;
    });
  });
  section.append(title, input, importButton, exportButton, refreshButton, confirm, confirmLabel,
    restoreButton, status);
  return section;
}
