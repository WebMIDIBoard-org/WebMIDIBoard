import { decodeDeviceMemory } from '../codec/memory';
import type { Master } from '../model/models';
import { validateMaster } from '../model/models';

export function receiveProgramChangePreview(channel: number, program: number): string {
  if (!Number.isInteger(channel) || channel < 1 || channel > 16) throw new RangeError('Channel must be 1–16');
  if (!Number.isInteger(program) || program < 0 || program > 127) throw new RangeError('Program must be 0–127');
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
  const preview = document.createElement('p');
  const note = document.createElement('p');
  const status = document.createElement('p'); status.setAttribute('role', 'status');
  const recovery = document.createElement('p');
  const save = document.createElement('button'); save.textContent = 'Save Master settings';
  const refresh = document.createElement('button'); refresh.textContent = 'Refresh';
  let base: Master | null = null;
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
    const memory = snapshot.raw ? decodeDeviceMemory(snapshot.raw) : null;
    if (memory && (!base ||
        memory.master.params.MP1 !== base.params.MP1 ||
        memory.master.params.MP2 !== base.params.MP2)) {
      base = memory.master; mapping.value = String(base.params.MP1); id.value = String(base.params.MP2);
    }
    const mp1 = Number(mapping.value);
    const idTrimmed = id.value.trim();
    const mp2 = idTrimmed === '' ? Number.NaN : Number(idTrimmed);
    preview.textContent = mp1 === 0 ? 'Incoming Program Changes are ignored for Setup selection.' :
      mp1 === 99 ? 'Incoming Program Changes on any MIDI channel can select Setups.' :
        `Incoming Program Changes on channel ${mp1} can select Setups.`;
    note.textContent = 'A selected Setup recalls its assigned bin contents; this channel setting controls which incoming Program Changes trigger Setup selection. Program 0–98 selects Setup 1–99.';
    save.disabled = !memory || snapshot.busy || snapshot.transportState !== 'ready' ||
      validateMaster({ params: { MP1: mp1, MP2: mp2 } }).length > 0;
    status.textContent = snapshot.error ??
      (controller.masterIdPending()
        ? 'Saved. Power-cycle the MIDIBoard, turn MIDI IN (merge) on, then press Refresh.'
        : snapshot.sessionStatus);
    updateRecoveryLink();
  }
  const edit = (): void => update(controller.snapshot);
  mapping.addEventListener('change', edit); id.addEventListener('input', edit);
  refresh.addEventListener('click', async () => {
    await controller.refreshMaster();
    base = null;
    update(controller.snapshot);
  });
  save.addEventListener('click', async () => {
    if (!base) return;
    const master: Master = { params: { MP1: Number(mapping.value), MP2: Number(id.value) } };
    const idChanged = master.params.MP2 !== base.params.MP2;
    if (idChanged && !window.confirm(`Change SysEx unit ID from ${base.params.MP2} to ${master.params.MP2}? The device must be re-probed. The current image will be retained for recovery if reconnection fails.`)) return;
    const saved = await controller.saveMaster(master, idChanged);
    update(controller.snapshot);
    if (saved) {
      base = master;
      if (controller.masterIdPending()) {
        status.textContent = 'Saved. Power-cycle the MIDIBoard, turn MIDI IN (merge) on, then press Refresh.';
      } else if (!controller.snapshot.error) {
        status.textContent = 'Master settings saved and verified.';
      }
    } else {
      status.textContent = controller.snapshot.error ?? 'Master save failed or was blocked.';
    }
  });
  controller.onChange(update);
  section.append(heading, mappingLabel, document.createElement('br'), idLabel, preview, note, save, refresh, status, recovery);
  update(controller.snapshot);
  return section;
}
