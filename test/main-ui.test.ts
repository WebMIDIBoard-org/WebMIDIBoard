// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createNewDeviceMemoryImage } from '../src/codec/memory';
import { CaptureController, MockBoardTransport } from '../src/ui/diagnostics/capture';
import { createBackupPage } from '../src/ui/backup-restore';
import { shouldPreventUnload } from '../src/ui/shell';

describe('Backup page workspace actions', () => {
  it('confirms before opening an imported image and leaves image creation and closing in the shell', async () => {
    const controller = new CaptureController(new MockBoardTransport());
    controller.importImage(createNewDeviceMemoryImage(), 'saved.json');
    const clearDrafts = vi.fn();
    const page = createBackupPage(controller, clearDrafts);
    const open = Array.from(page.querySelectorAll('button'))
      .find(button => button.textContent === 'Open imported image in editor')!;
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);

    open.click();
    expect(controller.snapshot.workspaceMode).toBe('device');
    expect(confirm).toHaveBeenCalledOnce();
    expect(clearDrafts).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    open.click();
    expect(controller.snapshot.workspaceMode).toBe('offline');
    expect(controller.snapshot.workspaceName).toBe('saved.json');
    expect(clearDrafts).toHaveBeenCalledOnce();
    expect([...page.querySelectorAll('button')].map(button => button.textContent))
      .not.toContain('Create new memory image');
    expect([...page.querySelectorAll('button')].map(button => button.textContent))
      .not.toContain('Close offline image');
    expect(controller.closeEditorImage(true)).toBe(true);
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
