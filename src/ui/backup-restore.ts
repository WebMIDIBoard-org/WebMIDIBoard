// Offline image, full backup, guarded restore and recovery (moved from main.ts).
import { decodeBackupFile, encodeBackupJson, type BackupFileFormat } from '../backup-formats';
import type { CaptureController } from './diagnostics/capture';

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

export function createBackupPage(controller: CaptureController): HTMLElement {
  const section = document.createElement('section');
  section.className = 'legacy';
  const title = document.createElement('h1');
  title.textContent = 'Backup & restore';

  const importInput = document.createElement('input');
  importInput.type = 'file';
  importInput.accept = '.bin,.syx,.json';
  importInput.id = 'restore-import';
  importInput.setAttribute('aria-label', 'Saved image file');
  const importButton = document.createElement('button');
  importButton.textContent = 'Import';
  const openEditorButton = document.createElement('button');
  openEditorButton.textContent = 'Open imported image in editor';
  const createEditorButton = document.createElement('button');
  createEditorButton.textContent = 'Create new memory image';
  const closeEditorButton = document.createElement('button');
  closeEditorButton.textContent = 'Close offline image';
  closeEditorButton.hidden = true;
  const setRestoreTargetButton = document.createElement('button');
  setRestoreTargetButton.textContent = 'Use current editor image for restore';
  const editorImageStatus = document.createElement('p');
  editorImageStatus.setAttribute('role', 'status');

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
  deviceExportButton.textContent = 'Export current editor image .json';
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
    openEditorButton.disabled = snapshot.busy || snapshot.restoreTarget === null;
    createEditorButton.disabled = snapshot.busy;
    closeEditorButton.hidden = snapshot.workspaceMode !== 'offline';
    closeEditorButton.disabled = snapshot.busy;
    setRestoreTargetButton.hidden = snapshot.workspaceMode !== 'offline';
    setRestoreTargetButton.disabled = snapshot.busy || snapshot.raw === null;
    editorImageStatus.textContent = snapshot.workspaceMode === 'offline'
      ? `Editing ${snapshot.workspaceName ?? 'offline image'} locally. ${
        snapshot.offlineChanged ? 'Export changes to keep them.' : 'No saved editor changes yet.'
      }`
      : 'Open a backup or create a memory image to edit without a connected device.';
    importButton.disabled = snapshot.busy;
    prepareButton.disabled = snapshot.busy || snapshot.restoreTarget === null || snapshot.transportState !== 'ready';
    preRestoreButton.disabled = snapshot.busy || snapshot.preRestoreReady === false;
    confirm.disabled = snapshot.busy || !snapshot.preRestoreReady;
    restoreButton.disabled = snapshot.busy || !confirm.checked || !snapshot.preRestoreReady;
    importedExportButton.disabled = snapshot.restoreTarget === null;
    deviceExportButton.disabled = snapshot.raw === null;
    refreshButton.disabled = snapshot.busy || snapshot.workspaceMode === 'offline' ||
      snapshot.transportState !== 'ready';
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
  openEditorButton.addEventListener('click', () => {
    const snapshot = controller.snapshot;
    const image = snapshot.restoreTarget;
    if (!image) return;
    if (!window.confirm('Opening an image discards unsaved editor drafts and any unexported offline changes. Continue?')) return;
    if (snapshot.workspaceMode === 'offline' && !controller.closeEditorImage(true)) {
      status.textContent = controller.snapshot.error ?? 'Could not close the current offline image.';
      return;
    }
    try {
      if (controller.openEditorImage(image, snapshot.restoreTargetName ?? 'imported-image')) {
        status.textContent = 'Imported image opened in the offline editor. Device memory was not changed.';
      } else {
        status.textContent = controller.snapshot.error ?? 'Could not open the imported image in the editor.';
      }
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not open the imported image in the editor.';
    }
  });
  createEditorButton.addEventListener('click', () => {
    if (!window.confirm('Creating a new image discards unsaved editor drafts and any unexported offline changes. Continue?')) return;
    if (controller.snapshot.workspaceMode === 'offline' && !controller.closeEditorImage(true)) {
      status.textContent = controller.snapshot.error ?? 'Could not close the current offline image.';
      return;
    }
    try {
      if (controller.createNewEditorImage()) {
        status.textContent = 'New starter memory image created for offline editing. Device memory was not changed.';
      } else {
        status.textContent = controller.snapshot.error ?? 'Could not create a new memory image.';
      }
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not create a new memory image.';
    }
  });
  closeEditorButton.addEventListener('click', () => {
    const snapshot = controller.snapshot;
    if (!window.confirm('Close the offline image and discard any editor drafts or changes not exported?')) return;
    if (controller.closeEditorImage(true)) {
      status.textContent = 'Offline image closed.';
    } else if (controller.snapshot.error) {
      status.textContent = controller.snapshot.error;
    }
  });
  setRestoreTargetButton.addEventListener('click', () => {
    const snapshot = controller.snapshot;
    if (!snapshot.raw) return;
    if (controller.importImage(snapshot.raw, snapshot.workspaceName ?? 'offline-image')) {
      status.textContent = 'Offline editor image is ready for the guarded restore flow.';
    } else {
      status.textContent = controller.snapshot.error ?? 'Could not prepare the editor image for restore.';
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
    const image = controller.snapshot.raw;
    if (!image) return;
    triggerTextDownload('editor-image.json', 'application/json', encodeBackupJson(image));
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

  const group = (...nodes: HTMLElement[]): HTMLParagraphElement => {
    const row = document.createElement('p');
    row.className = 'row';
    row.append(...nodes);
    return row;
  };
  const heading = (text: string): HTMLHeadingElement => {
    const node = document.createElement('h3');
    node.textContent = text;
    return node;
  };
  section.append(
    heading('Saved image'),
    group(labelFor('File', 'restore-import'), importInput, importButton),
    heading('Offline editing'),
    group(openEditorButton, createEditorButton, closeEditorButton, setRestoreTargetButton),
    editorImageStatus,
    heading('Back up'),
    group(deviceExportButton, importedExportButton, refreshButton),
    heading('Restore to the unit'),
    group(prepareButton, preRestoreButton),
    group(confirm, confirmLabel),
    group(restoreButton),
    status,
    heading('Recover interrupted restore'),
    group(labelFor('Pre-restore backup', 'recovery-pre-restore'), recoveryBackupInput),
    group(labelFor('Restore target', 'recovery-target'), recoveryTargetInput),
    group(labelFor('Recovery action', 'recovery-direction'), recoveryDirection),
    group(recoveryConfirm, recoveryConfirmLabel),
    group(recoveryButton),
  );
  for (const node of section.querySelectorAll('button')) node.className = 'button';
  restoreButton.dataset.variant = 'primary';
  recoveryButton.dataset.variant = 'danger';
  return section;
}
