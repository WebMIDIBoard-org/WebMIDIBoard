// Import/Export: an Import module, then an Export module, side by side.
import { button, createFrame, createModule } from '../components/dom';
import { createExportPanel } from '../export-panel';
import { createImportPanel } from '../import-export';
import type { Page, PageContext } from './context';

export function createImportExportPage(ctx: PageContext): Page {
  const { controller } = ctx;
  const frame = createFrame('Import/Export');
  frame.setEmpty(null);
  frame.element.classList.add('io-page');
  const refresh = button('Refresh from device', () => void controller.readAll());
  frame.actions.append(refresh);
  const update = (): void => {
    const snapshot = controller.snapshot;
    refresh.disabled = snapshot.busy || snapshot.workspaceMode === 'offline' || snapshot.transportState !== 'ready';
  };
  controller.onChange(update);
  update();

  const exports = createModule('Export');
  exports.body.append(createExportPanel(controller));
  const imports = createModule('Import');
  imports.body.append(createImportPanel(controller, ctx.clearDrafts));
  frame.body.classList.add('io-grid');
  frame.body.append(imports.element, exports.element);
  return { element: frame.element, isDirty: () => false, clearDrafts: () => {} };
}
