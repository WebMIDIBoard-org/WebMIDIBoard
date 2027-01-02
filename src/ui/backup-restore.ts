// Full-image write destinations (device or offline editor) and interrupted-restore recovery.
import { decodeBackupFile, encodeBackupJson, type BackupFileFormat } from '../backup-formats';
import { h, segmented } from './components/dom';
import type { CaptureController } from './diagnostics/capture';
import { downloadFile } from './download';

function option(value: string, text: string): HTMLOptionElement {
  return h('option', { value }, text);
}

function labelFor(text: string, forId: string): HTMLLabelElement {
  return h('label', { for: forId }, text);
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

export function createBackupPage(controller: CaptureController, clearDrafts: () => void = () => {}): HTMLElement {
  const openEditorButton = document.createElement('button');
  openEditorButton.textContent = 'Open imported image in editor';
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
  restoreButton.textContent = 'Write full image to device';

  const importedExportButton = document.createElement('button');
  importedExportButton.textContent = 'Export imported image .json';

  const status = h('p', { class: 'message', role: 'status' });
  const destination = segmented('write-destination', 'Write destination', [
    { value: 'device', label: 'Device' },
    { value: 'offline', label: 'Offline editor' },
  ], () => controller.refresh());
  const targetName = h('p', { class: 'hint' });

  const recoveryBackupInput = document.createElement('input');
  recoveryBackupInput.type = 'file';
  recoveryBackupInput.className = 'input';
  recoveryBackupInput.accept = '.bin,.syx,.json';
  recoveryBackupInput.id = 'recovery-pre-restore';
  const recoveryTargetInput = document.createElement('input');
  recoveryTargetInput.type = 'file';
  recoveryTargetInput.className = 'input';
  recoveryTargetInput.accept = '.bin,.syx,.json';
  recoveryTargetInput.id = 'recovery-target';
  const recoveryDirection = document.createElement('select');
  recoveryDirection.id = 'recovery-direction';
  recoveryDirection.className = 'select';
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
  const update = (): void => {
    const snapshot = controller.snapshot;
    if (snapshot.restoreTarget !== lastTarget && snapshot.restoreTarget) {
      destination.set(snapshot.transportState === 'ready' ? 'device' : 'offline');
    }
    if (snapshot.restoreTarget !== lastTarget || snapshot.preRestoreReady !== lastPreRestoreReady) {
      confirm.checked = false;
      lastTarget = snapshot.restoreTarget;
      lastPreRestoreReady = snapshot.preRestoreReady;
    }
    targetSection.hidden = snapshot.restoreTarget === null;
    targetName.textContent = `Image: ${snapshot.restoreTargetName ?? 'unnamed'}`;
    destination.label('device', snapshot.unitId === null ? 'Device' : `Device (unit ${snapshot.unitId})`);
    deviceSteps.hidden = destination.value !== 'device';
    offlineSteps.hidden = destination.value !== 'offline';
    connectHint.hidden = snapshot.transportState === 'ready';
    openEditorButton.disabled = snapshot.busy || snapshot.restoreTarget === null || snapshot.hasPendingChanges;
    setRestoreTargetButton.hidden = snapshot.workspaceMode !== 'offline';
    setRestoreTargetButton.disabled = snapshot.busy || snapshot.raw === null;
    editorImageStatus.hidden = snapshot.workspaceMode !== 'offline';
    editorImageStatus.textContent = snapshot.workspaceMode === 'offline'
      ? `Editing ${snapshot.workspaceName ?? 'offline image'} locally. ${
        snapshot.offlineChanged ? 'Export changes to keep them.' : 'No saved editor changes yet.'
      }`
      : '';
    prepareButton.disabled = snapshot.busy || snapshot.restoreTarget === null || snapshot.transportState !== 'ready';
    preRestoreButton.disabled = snapshot.busy || snapshot.preRestoreReady === false;
    confirm.disabled = snapshot.busy || !snapshot.preRestoreReady;
    restoreButton.disabled = snapshot.busy || !confirm.checked || !snapshot.preRestoreReady;
    importedExportButton.disabled = snapshot.restoreTarget === null;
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
  };

  openEditorButton.addEventListener('click', () => {
    const snapshot = controller.snapshot;
    const image = snapshot.restoreTarget;
    if (!image) return;
    if (snapshot.hasPendingChanges) {
      status.textContent = 'Write or discard staged device changes before opening an offline image.';
      return;
    }
    if (!window.confirm('Opening an image discards unsaved editor drafts and any unexported offline changes. Continue?')) return;
    clearDrafts();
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
  setRestoreTargetButton.addEventListener('click', () => {
    const snapshot = controller.snapshot;
    if (!snapshot.raw) return;
    if (controller.importImage(snapshot.raw, snapshot.workspaceName ?? 'offline-image')) {
      status.textContent = 'Offline editor image is ready for the guarded restore flow.';
    } else {
      status.textContent = controller.snapshot.error ?? 'Could not prepare the editor image for restore.';
    }
  });
  prepareButton.addEventListener('click', () => { void controller.prepareRestore(); });
  preRestoreButton.addEventListener('click', () => {
    const file = controller.preRestoreFile();
    if (file) downloadFile(file);
  });
  importedExportButton.addEventListener('click', () => {
    const target = controller.snapshot.restoreTarget;
    if (!target) return;
    downloadFile({ name: 'imported-image.json', mime: 'application/json', data: encodeBackupJson(target) });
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

  const row = (...nodes: HTMLElement[]): HTMLDivElement => h('div', { class: 'row' }, ...nodes);
  const check = (box: HTMLInputElement, label: HTMLLabelElement): HTMLDivElement =>
    h('div', { class: 'check' }, box, label);
  const connectHint = h('p', { class: 'hint' }, 'Connect a unit from the top bar to write to the device.');
  const deviceSteps = h('div', { class: 'field-group' },
    connectHint,
    h('h3', {}, '1. Save what is on the unit now'),
    row(prepareButton, preRestoreButton),
    h('h3', {}, '2. Confirm and write'),
    check(confirm, confirmLabel),
    h('p', { class: 'hint' }, 'Writing replaces all memory on the unit.'),
    row(restoreButton));
  const offlineSteps = h('div', { class: 'field-group' },
    h('p', { class: 'hint' }, 'Edit this image locally. Nothing is written to the device.'),
    row(openEditorButton));
  const targetSection = h('div', { class: 'field-group' },
    targetName, destination.element, deviceSteps, offlineSteps, row(importedExportButton));
  const recovery = h('details', { class: 'disclosure' },
    h('summary', {}, 'Recover an interrupted restore'),
    h('div', { class: 'field-group' },
      h('label', { class: 'labelled' }, 'Pre-restore backup', recoveryBackupInput),
      h('label', { class: 'labelled' }, 'Restore target', recoveryTargetInput),
      h('label', { class: 'labelled' }, 'Recovery action', recoveryDirection),
      check(recoveryConfirm, recoveryConfirmLabel),
      row(recoveryButton)));
  const element = h('div', { class: 'field-group restore-panel' },
    editorImageStatus, row(setRestoreTargetButton), targetSection, status, recovery);
  for (const node of element.querySelectorAll('button')) node.className = 'button';
  restoreButton.dataset.variant = 'primary';
  recoveryButton.dataset.variant = 'danger';
  controller.onChange(update);
  update();
  return element;
}
