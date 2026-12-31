import type { CaptureSnapshot } from './diagnostics/capture/controller';

export interface EditControlsController {
  readonly snapshot: CaptureSnapshot;
  onChange(callback: (snapshot: CaptureSnapshot) => void): () => void;
  setWriteImmediately(enabled: boolean): void;
  writePendingChanges(): Promise<boolean>;
  discardPendingChanges(): void;
  undo(steps?: number): Promise<boolean>;
  redo(steps?: number): Promise<boolean>;
}

export function createEditControls(controller: EditControlsController): HTMLElement {
  const section = document.createElement('section');
  section.className = 'capture';
  section.setAttribute('aria-label', 'Editor write controls');

  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.setAttribute('aria-label', 'Write changes immediately');
  const toggleLabel = document.createElement('label');
  toggleLabel.append(toggle, document.createTextNode(' Write changes immediately'));

  const undo = document.createElement('button');
  undo.type = 'button';
  undo.textContent = 'Undo';
  undo.addEventListener('click', () => { void controller.undo(); });

  const redo = document.createElement('button');
  redo.type = 'button';
  redo.textContent = 'Redo';
  redo.addEventListener('click', () => { void controller.redo(); });

  const write = document.createElement('button');
  write.type = 'button';
  write.textContent = 'Write changes';
  write.addEventListener('click', () => { void controller.writePendingChanges(); });

  const discard = document.createElement('button');
  discard.type = 'button';
  discard.textContent = 'Discard pending';
  discard.addEventListener('click', () => {
    if (window.confirm('Discard all staged editor changes?')) controller.discardPendingChanges();
  });

  const status = document.createElement('p');
  status.setAttribute('role', 'status');

  toggle.addEventListener('change', () => controller.setWriteImmediately(toggle.checked));

  const render = (snapshot: CaptureSnapshot): void => {
    toggle.checked = snapshot.writeImmediately;
    toggle.disabled = snapshot.busy || snapshot.workspaceMode === 'offline';
    undo.disabled = !snapshot.canUndo;
    redo.disabled = !snapshot.canRedo;
    write.disabled = snapshot.workspaceMode === 'offline' || !snapshot.canWriteChanges;
    discard.disabled = snapshot.workspaceMode === 'offline' || snapshot.busy || !snapshot.hasPendingChanges;
    toggleLabel.hidden = snapshot.workspaceMode === 'offline';
    write.hidden = snapshot.workspaceMode === 'offline';
    discard.hidden = snapshot.workspaceMode === 'offline';
    status.textContent = snapshot.workspaceMode === 'offline'
      ? `Offline image edits are local only. Export ${snapshot.workspaceName ?? 'the image'} to keep changes.`
      : snapshot.hasPendingChanges
      ? snapshot.canWriteChanges
        ? 'Changes are staged in this session and have not been written to the device.'
        : 'Staged changes belong to a different or disconnected MIDI device; reconnect to the original device to write them.'
      : snapshot.writeImmediately
        ? 'Editor saves write to the device immediately.'
        : 'Immediate writes are off; editor saves will be staged until you write them.';
    if (snapshot.error) status.textContent += ` ${snapshot.error}`;
  };

  controller.onChange(render);
  section.append(toggleLabel, undo, redo, write, discard, status);
  render(controller.snapshot);
  return section;
}
