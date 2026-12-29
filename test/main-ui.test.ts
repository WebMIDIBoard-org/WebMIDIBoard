// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createNewDeviceMemoryImage, decodeDeviceMemory } from '../src/codec/memory';
import { CaptureController, MockBoardTransport } from '../src/ui/diagnostics/capture';
import { createBackupPage } from '../src/ui/backup-restore';
import { shouldPreventUnload } from '../src/ui/shell';

describe('Backup page workspace actions', () => {
  it('confirms before opening or creating an image that discards drafts', async () => {
    const controller = new CaptureController(new MockBoardTransport());
    controller.importImage(createNewDeviceMemoryImage(), 'saved.json');
    const page = createBackupPage(controller);
    const open = Array.from(page.querySelectorAll('button'))
      .find(button => button.textContent === 'Open imported image in editor')!;
    const create = Array.from(page.querySelectorAll('button'))
      .find(button => button.textContent === 'Create new memory image')!;
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);

    open.click();
    expect(controller.snapshot.workspaceMode).toBe('device');
    expect(confirm).toHaveBeenCalledOnce();

    confirm.mockReturnValue(true);
    open.click();
    expect(controller.snapshot.workspaceMode).toBe('offline');
    expect(controller.snapshot.workspaceName).toBe('saved.json');

    const master = decodeDeviceMemory(controller.snapshot.raw!).master;
    expect(await controller.saveMaster({ params: { ...master.params, MP1: 5 } })).toBe(true);
    confirm.mockReturnValue(false);
    create.click();
    expect(controller.snapshot.offlineChanged).toBe(true);
    expect(controller.snapshot.workspaceName).toBe('saved.json');

    confirm.mockReturnValue(true);
    create.click();
    expect(controller.snapshot.workspaceMode).toBe('offline');
    expect(controller.snapshot.workspaceName).toBe('new-memory');
    expect(controller.snapshot.offlineChanged).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(4);
    confirm.mockRestore();
    controller.close();
  });
});

describe('page unload guard', () => {
  it('blocks leaving while an operation or offline image edits are unsaved', () => {
    expect(shouldPreventUnload({ busy: false, offlineChanged: false })).toBe(false);
    expect(shouldPreventUnload({ busy: true, offlineChanged: false })).toBe(true);
    expect(shouldPreventUnload({ busy: false, offlineChanged: true })).toBe(true);
  });
});
