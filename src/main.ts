// One static Pages entry point. Hash navigation works on GitHub Pages without
// server rewrites and keeps a single MIDI connection across views.
import { versionFooterText } from './version';
import { WebMidiTransport } from './transport';
import { createCapturePage, CaptureController, MockBoardTransport } from './ui/diagnostics/capture';
import { SHELL_NAVIGATION, shellConnectionStatus, shellRouteFromHash } from './ui/shell';
import { decodeBackupFile, encodeBackupJson, type BackupFileFormat } from './backup-formats';
import { createSetupEditorPage } from './ui/setup-editor';
import { createInstrumentEditorPage } from './ui/instrument-editor';
import { createMidiListEditorPage } from './ui/midi-list-editor';
import { createArpListEditorPage } from './ui/arp-list-editor';
import { createMasterEditorPage } from './ui/master-editor';
import { createProgramChangePanel } from './ui/program-change';
import { createBinBankPanel } from './ui/bin-banks';
import { createImportExportPage } from './ui/import-export';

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
  const home = createSetupEditorPage(controller);
  const instrumentEditor = createInstrumentEditorPage(controller);
  const midiListEditor = createMidiListEditorPage(controller);
  const arpListEditor = createArpListEditorPage(controller);
  home.append(instrumentEditor, midiListEditor, arpListEditor);
  home.append(createMasterEditorPage(controller));
  const diagnostics = createCapturePage(transport, { isMock: useMock, controller, verification: true });
  const backup = createBackupPage(controller);
  const importExport = createImportExportPage(controller, () => { window.location.hash = '#/backup'; });
  const programChange = createProgramChangePanel({
    get state() {
      return controller.snapshot.transportState;
    },
    get busy() {
      return controller.snapshot.busy;
    },
    send: (message) => controller.sendProgramChange(message),
    onChange: (callback) => controller.onChange(callback),
  });
  const binBanks = createBinBankPanel({
    get state() {
      return controller.snapshot.transportState;
    },
    get busy() {
      return controller.snapshot.busy;
    },
    get raw() {
      const snapshot = controller.snapshot;
      return snapshot.rawCurrent ? snapshot.raw : null;
    },
    send: (message) => controller.sendProgramChange(message),
    onChange: (callback) => controller.onChange(callback),
  });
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
    importExport.hidden = requested !== 'import-export';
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
  app.replaceChildren(nav, connectionStatus, programChange, binBanks, home, importExport, backup, diagnostics, footer);
  controller.refresh();
  navigate();
  app.setAttribute('data-app-ready', 'true');
}

function option(value: string, text: string): HTMLOptionElement {
  const node = document.createElement('option');
  node.value = value;
  node.textContent = text;
  return node;
}

function labelFor(text: string, forId: string): HTMLLabelElement {
  const node = document.createElement('label');
  node.htmlFor = forId;
  node.textContent = text;
  return node;
}

async function decodeSelectedBackup(file: File): Promise<Uint8Array> {
  const lower = file.name.toLowerCase();
  const format: BackupFileFormat =
    lower.endsWith('.syx') ? 'syx' :
    lower.endsWith('.json') ? 'json' : 'bin';
  const contents = format === 'json'
    ? await file.text()
    : new Uint8Array(await file.arrayBuffer());
  return decodeBackupFile(format, contents);
}

function triggerTextDownload(name: string, mime: string, text: string): void {
  triggerDownload({ name, mime, data: text });
}

function triggerBackupDownload(file: { name: string; mime: string; data: Uint8Array | string }): void {
  triggerDownload(file);
}

function triggerDownload(file: { name: string; mime: string; data: Uint8Array | string }): void {
  const blob = new Blob([file.data as BlobPart], { type: file.mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function createBackupPage(controller: CaptureController): HTMLElement {
  const section = document.createElement('section');
  section.className = 'capture';
  const title = document.createElement('h1');
  title.textContent = 'Backup & restore';

  const importInput = document.createElement('input');
  importInput.type = 'file';
  importInput.accept = '.bin,.syx,.json';
  importInput.id = 'restore-import';
  importInput.setAttribute('aria-label', 'Saved image file');
  const importButton = document.createElement('button');
  importButton.textContent = 'Import';

  const prepareButton = document.createElement('button');
  prepareButton.textContent = 'Read pre-restore backup';
  const preRestoreButton = document.createElement('button');
  preRestoreButton.textContent = 'Download pre-restore backup';

  const confirm = document.createElement('input');
  confirm.type = 'checkbox';
  confirm.id = 'restore-confirm';
  const confirmLabel = document.createElement('label');
  confirmLabel.htmlFor = confirm.id;
  confirmLabel.textContent = 'I saved the pre-restore backup and this is the correct unit.';
  const restoreButton = document.createElement('button');
  restoreButton.textContent = 'Restore saved image';

  const importedExportButton = document.createElement('button');
  importedExportButton.textContent = 'Export imported image .json';
  const deviceExportButton = document.createElement('button');
  deviceExportButton.textContent = 'Export device read .json';
  const refreshButton = document.createElement('button');
  refreshButton.textContent = 'Refresh from device';

  const status = document.createElement('p');
  status.setAttribute('role', 'status');

  const recoveryBackupInput = document.createElement('input');
  recoveryBackupInput.type = 'file';
  recoveryBackupInput.accept = '.bin,.syx,.json';
  recoveryBackupInput.id = 'recovery-pre-restore';
  const recoveryTargetInput = document.createElement('input');
  recoveryTargetInput.type = 'file';
  recoveryTargetInput.accept = '.bin,.syx,.json';
  recoveryTargetInput.id = 'recovery-target';
  const recoveryDirection = document.createElement('select');
  recoveryDirection.id = 'recovery-direction';
  recoveryDirection.append(
    option('rollback', 'Rollback to pre-restore backup'),
    option('retry', 'Retry the restore target'),
  );
  const recoveryConfirm = document.createElement('input');
  recoveryConfirm.type = 'checkbox';
  recoveryConfirm.id = 'recovery-confirm';
  const recoveryConfirmLabel = document.createElement('label');
  recoveryConfirmLabel.htmlFor = recoveryConfirm.id;
  recoveryConfirmLabel.textContent = 'I confirmed the recovery files and unit.';
  const recoveryButton = document.createElement('button');
  recoveryButton.textContent = 'Recover interrupted restore';

  let lastTarget: Uint8Array | null = null;
  let lastPreRestoreReady = false;
  controller.onChange((snapshot) => {
    if (snapshot.restoreTarget !== lastTarget || snapshot.preRestoreReady !== lastPreRestoreReady) {
      confirm.checked = false;
      lastTarget = snapshot.restoreTarget;
      lastPreRestoreReady = snapshot.preRestoreReady;
    }
    importButton.disabled = snapshot.busy;
    prepareButton.disabled = snapshot.busy || snapshot.restoreTarget === null || snapshot.transportState !== 'ready';
    preRestoreButton.disabled = snapshot.busy || snapshot.preRestoreReady === false;
    confirm.disabled = snapshot.busy || !snapshot.preRestoreReady;
    restoreButton.disabled = snapshot.busy || !confirm.checked || !snapshot.preRestoreReady;
    importedExportButton.disabled = snapshot.restoreTarget === null;
    deviceExportButton.disabled = snapshot.raw === null;
    refreshButton.disabled = snapshot.busy || snapshot.transportState !== 'ready';
    recoveryButton.disabled = snapshot.busy ||
      !recoveryConfirm.checked ||
      !recoveryBackupInput.files?.length ||
      !recoveryTargetInput.files?.length ||
      snapshot.transportState !== 'ready';
    status.textContent = [
      snapshot.backupStatus,
      snapshot.error,
      snapshot.progress?.text,
    ].filter((text): text is string => !!text).join(' ');
  });

  importButton.addEventListener('click', async () => {
    const file = importInput.files?.[0];
    if (!file) {
      controller.clearRestoreTarget();
      return;
    }
    try {
      const format: BackupFileFormat =
        file.name.toLowerCase().endsWith('.syx') ? 'syx' :
        file.name.toLowerCase().endsWith('.json') ? 'json' : 'bin';
      const contents = format === 'json'
        ? await file.text()
        : new Uint8Array(await file.arrayBuffer());
      const image = decodeBackupFile(format, contents);
      if (controller.importImage(image, file.name)) {
        status.textContent = `Imported ${file.name}.`;
      }
    } catch (error) {
      controller.clearRestoreTarget();
      status.textContent = error instanceof Error ? error.message : 'Could not import the saved image.';
    }
  });
  importInput.addEventListener('change', () => {
    controller.clearRestoreTarget();
    confirm.checked = false;
  });
  prepareButton.addEventListener('click', () => { void controller.prepareRestore(); });
  preRestoreButton.addEventListener('click', () => {
    const file = controller.preRestoreFile();
    if (file) triggerBackupDownload(file);
  });
  refreshButton.addEventListener('click', () => { void controller.readAll(); });
  importedExportButton.addEventListener('click', () => {
    const target = controller.snapshot.restoreTarget;
    if (!target) return;
    triggerTextDownload(
      'imported-image.json',
      'application/json',
      encodeBackupJson(target),
    );
  });
  deviceExportButton.addEventListener('click', () => {
    const file = controller.downloadFiles('saved-image').find((item) => item.name.endsWith('.json'));
    if (!file) return;
    triggerBackupDownload(file);
  });
  confirm.addEventListener('change', () => controller.refresh());
  restoreButton.addEventListener('click', () => {
    void controller.restoreSavedImage(confirm.checked).then(() => {
      confirm.checked = false;
    });
  });

  for (const input of [recoveryBackupInput, recoveryTargetInput, recoveryDirection, recoveryConfirm]) {
    input.addEventListener('change', () => controller.refresh());
  }
  recoveryButton.addEventListener('click', async () => {
    const backupFile = recoveryBackupInput.files?.[0];
    const targetFile = recoveryTargetInput.files?.[0];
    if (!backupFile || !targetFile || recoveryButton.disabled) return;
    try {
      const backup = await decodeSelectedBackup(backupFile);
      const target = await decodeSelectedBackup(targetFile);
      await controller.recoverRestore(
        backup,
        target,
        recoveryDirection.value === 'retry' ? 'retry' : 'rollback',
        recoveryConfirm.checked,
      );
      recoveryConfirm.checked = false;
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not read recovery files.';
    }
  });

  section.append(
    title,
    labelFor('Saved image', 'restore-import'), importInput, importButton,
    prepareButton, preRestoreButton,
    confirm, confirmLabel, restoreButton,
    importedExportButton, deviceExportButton, refreshButton,
    status,
    document.createElement('hr'),
    document.createElement('h2'),
  );
  const recoveryTitle = section.lastElementChild as HTMLHeadingElement;
  recoveryTitle.textContent = 'Recover interrupted restore';
  section.append(
    labelFor('Pre-restore backup', 'recovery-pre-restore'), recoveryBackupInput,
    labelFor('Restore target', 'recovery-target'), recoveryTargetInput,
    labelFor('Recovery action', 'recovery-direction'), recoveryDirection,
    recoveryConfirm, recoveryConfirmLabel, recoveryButton,
  );
  return section;
}
