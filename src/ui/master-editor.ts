import { decodeDeviceMemory } from '../codec/memory';
import type { Master } from '../model/models';
import { validateMaster } from '../model/models';

export function receiveProgramChangePreview(channel: number, program: number): string {
  if (!Number.isInteger(channel) || (channel !== 0 && channel !== 99 && (channel < 1 || channel > 16))) {
    throw new RangeError('Channel must be 0, 1–16, or 99');
  }
  if (!Number.isInteger(program) || program < 0 || program > 98) {
    throw new RangeError('Program must be 0–98');
  }
  if (channel === 0) return `Program Change ${program} is ignored for Setup selection.`;
  if (channel === 99) return `Program Change ${program} on any channel selects Setup ${program + 1}.`;
  return `Program Change ${program} on channel ${channel} selects Setup ${program + 1}.`;
}

export interface MasterEditorController {
  readonly snapshot: import('./diagnostics/capture/controller').CaptureSnapshot;
  onChange(callback: (snapshot: import('./diagnostics/capture/controller').CaptureSnapshot) => void): () => void;
  readAll(): Promise<void>;
  refreshMaster(): Promise<void>;
  saveMaster(master: Master, confirmedIdChange?: boolean): Promise<boolean>;
  masterIdPending(): boolean;
  masterRecoveryImage(): Uint8Array | null;
}

export function createMasterEditorPage(controller: MasterEditorController): HTMLElement {
  const section = document.createElement('section');
  section.className = 'capture';
  const heading = document.createElement('h2'); heading.textContent = 'Master Editor';
  const mappingLabel = document.createElement('label'); mappingLabel.textContent = 'Receive Program Change channel ';
  const mapping = document.createElement('select'); mapping.setAttribute('aria-label', 'Receive Program Change channel');
  for (const value of [0, ...Array.from({ length: 16 }, (_, i) => i + 1), 99]) {
    const item = document.createElement('option'); item.value = String(value);
    item.textContent = value === 0 ? 'Disabled' : value === 99 ? 'All channels' : `Channel ${value}`;
    mapping.append(item);
  }
  mappingLabel.append(mapping);
  const idLabel = document.createElement('label'); idLabel.textContent = 'SysEx unit ID ';
  const id = document.createElement('input'); id.type = 'number'; id.min = '0'; id.max = '127'; id.setAttribute('aria-label', 'SysEx unit ID'); idLabel.append(id);
  const programLabel = document.createElement('label'); programLabel.textContent = 'Preview Program Change (0–98) ';
  const programInput = document.createElement('input');
  programInput.type = 'number'; programInput.min = '0'; programInput.max = '98'; programInput.value = '0';
  programInput.setAttribute('aria-label', 'Preview Program Change');
  programLabel.append(programInput);
  const preview = document.createElement('p');
  const note = document.createElement('p');
  const status = document.createElement('p'); status.setAttribute('role', 'status');
  const recovery = document.createElement('p');
  const save = document.createElement('button'); save.textContent = 'Save Master settings';
  const refresh = document.createElement('button'); refresh.textContent = 'Refresh';
  let base: Master | null = null;
  let workspaceId = controller.snapshot.workspaceId;
  let recoveryBackup: Uint8Array | null = null;
  let recoveryUrl: string | null = null;
  function updateRecoveryLink(): void {
    const backup = controller.masterRecoveryImage();
    if (!backup) {
      if (recoveryUrl !== null) {
        URL.revokeObjectURL(recoveryUrl);
        recoveryUrl = null;
      }
      recoveryBackup = null;
      recovery.replaceChildren();
      return;
    }
    const changed = recoveryUrl === null || recoveryBackup === null ||
      recoveryBackup.length !== backup.length ||
      recoveryBackup.some((byte, index) => byte !== backup[index]);
    if (!changed) return;
    if (recoveryUrl !== null) URL.revokeObjectURL(recoveryUrl);
    recoveryBackup = backup;
    recoveryUrl = URL.createObjectURL(new Blob([Uint8Array.from(backup).buffer]));
    const link = document.createElement('a');
    link.textContent = 'Download retained pre-change recovery image';
    link.href = recoveryUrl;
    link.download = 'master-pre-change.bin';
    recovery.replaceChildren(link);
  }
  function update(snapshot: MasterEditorController['snapshot']): void {
    if (snapshot.workspaceId !== workspaceId) {
      workspaceId = snapshot.workspaceId;
      base = null;
    }
    const memory = snapshot.raw ? decodeDeviceMemory(snapshot.raw) : null;
    if (memory && (!base ||
        memory.master.params.MP1 !== base.params.MP1 ||
        memory.master.params.MP2 !== base.params.MP2)) {
      base = memory.master; mapping.value = String(base.params.MP1); id.value = String(base.params.MP2);
    }
    const mp1 = Number(mapping.value);
    const idTrimmed = id.value.trim();
    const mp2 = idTrimmed === '' ? Number.NaN : Number(idTrimmed);
    const pgTrimmed = programInput.value.trim();
    const pg = pgTrimmed === '' ? Number.NaN : Number(pgTrimmed);
    preview.textContent = Number.isInteger(pg) && pg >= 0 && pg <= 98
      ? receiveProgramChangePreview(mp1, pg)
      : 'Enter a Program Change number 0–98 to preview Setup selection.';
    note.textContent = 'This channel setting controls which incoming Program Changes trigger Setup selection. Program 0–98 selects Setup 1–99.';
    save.disabled = !memory || snapshot.busy ||
      (snapshot.workspaceMode === 'device' && snapshot.transportState !== 'ready') ||
      validateMaster({ params: { MP1: mp1, MP2: mp2 } }).length > 0;
    refresh.disabled = snapshot.busy || snapshot.workspaceMode === 'offline' ||
      snapshot.transportState !== 'ready';
    status.textContent = snapshot.error ??
      (snapshot.workspaceMode === 'offline'
        ? `Editing ${snapshot.workspaceName ?? 'offline image'}; Master settings are saved locally.`
        : snapshot.hasPendingChanges
        ? 'Master settings staged. Press Write changes to apply them to the device.'
        : controller.masterIdPending()
          ? 'Saved. Power-cycle the MIDIBoard, turn MIDI IN (merge) on, then press Refresh.'
          : snapshot.sessionStatus);
    updateRecoveryLink();
  }
  const edit = (): void => update(controller.snapshot);
  mapping.addEventListener('change', edit); id.addEventListener('input', edit); programInput.addEventListener('input', edit);
  refresh.addEventListener('click', async () => {
    await controller.refreshMaster();
    base = null;
    update(controller.snapshot);
  });
  save.addEventListener('click', async () => {
    if (!base) return;
    const master: Master = { params: { MP1: Number(mapping.value), MP2: Number(id.value) } };
    const idChanged = master.params.MP2 !== base.params.MP2;
    if (idChanged && controller.snapshot.workspaceMode === 'device' &&
        !window.confirm(`Change SysEx unit ID from ${base.params.MP2} to ${master.params.MP2}? The device must be re-probed. The current image will be retained for recovery if reconnection fails.`)) return;
    const saved = await controller.saveMaster(master, idChanged);
    update(controller.snapshot);
    if (saved) {
      base = master;
      if (controller.snapshot.workspaceMode === 'offline') {
        status.textContent = 'Master settings saved to the offline image. Export it to keep the change.';
      } else if (controller.snapshot.hasPendingChanges) {
        status.textContent = 'Master settings staged. Press Write changes to apply them to the device.';
      } else if (controller.masterIdPending()) {
        status.textContent = 'Saved. Power-cycle the MIDIBoard, turn MIDI IN (merge) on, then press Refresh.';
      } else if (!controller.snapshot.error) {
        status.textContent = 'Master settings saved and verified.';
      }
    } else {
      status.textContent = controller.snapshot.error ?? 'Master save failed or was blocked.';
    }
  });
  controller.onChange(update);
  section.append(heading, mappingLabel, document.createElement('br'), idLabel, document.createElement('br'), programLabel, preview, note, save, refresh, status, recovery);
  update(controller.snapshot);
  return section;
}
