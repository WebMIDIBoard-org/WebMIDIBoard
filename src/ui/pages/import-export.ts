// The Import/Export page hosts the two existing screens as modules.
import { createBackupPage } from '../backup-restore';
import { createFrame, createModule } from '../components/dom';
import { createImportExportPage as createRecordTransfer } from '../import-export';
import type { Page, PageContext } from './context';

export function createImportExportPage(ctx: PageContext): Page {
  const frame = createFrame('Import/Export');
  frame.setEmpty(null);
  const full = createModule('Full device backup and restore', 'full');
  full.body.append(createBackupPage(ctx.controller, ctx.clearDrafts));
  const records = createModule('Records: export and import', 'full');
  records.body.append(createRecordTransfer(ctx.controller, () => full.element.scrollIntoView?.()));
  frame.body.append(full.element, records.element);
  return { element: frame.element, isDirty: () => false, clearDrafts: () => {} };
}
