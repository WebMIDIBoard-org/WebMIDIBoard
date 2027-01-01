import { closeModal, openModal } from './dialog';
import { button, h } from './dom';

export interface BrowserDialog {
  readonly element: HTMLDialogElement;
  open(rows: readonly (readonly string[])[]): void;
  close(): void;
}

/** A self-contained, wide read-only table dialog for the memory browsers. */
export function createBrowserDialog(
  title: string, columns: readonly string[], fixedColumns: 1 | 2 = 1,
): BrowserDialog {
  const titleId = `browser-title-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const tbody = h('tbody');
  const thead = h('thead', {}, h('tr', {}, ...columns.map(col => h('th', { scope: 'col' }, col))));
  const table = h('table', { class: 'browser-table', 'data-fixed-columns': String(fixedColumns) }, thead, tbody);
  const scroll = h('div', { class: 'browser-scroll' }, table);

  const dialog = h('dialog', {
    class: 'dialog browser-dialog',
    'data-size': 'wide',
    'aria-labelledby': titleId,
  }) as HTMLDialogElement;

  const close = (): void => closeModal(dialog);
  const header = h('div', { class: 'browser-header' },
    h('h2', { id: titleId }, title),
    button('Close', close));

  dialog.append(h('section', { class: 'module-body' }, header, scroll));

  return {
    element: dialog,
    open(rows) {
      tbody.replaceChildren(...rows.map(cells =>
        h('tr', {}, ...cells.map(cell => h('td', {}, cell)))));
      openModal(dialog);
    },
    close,
  };
}
