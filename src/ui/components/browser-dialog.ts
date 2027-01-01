import type { BrowserColumnWidth } from '../browsers';
import { closeModal, openModal } from './dialog';
import { button, h } from './dom';

export interface BrowserDialog {
  readonly element: HTMLDialogElement;
  open(rows: readonly (readonly string[])[]): void;
  close(): void;
}

export interface BrowserDialogOptions {
  readonly fixedColumns?: 1 | 2;
  readonly widths: readonly BrowserColumnWidth[];
  readonly selectLabel: (row: readonly string[]) => string;
  readonly onSelect: (row: readonly string[]) => void;
}

/** A self-contained, wide read-only table dialog for the memory browsers. */
export function createBrowserDialog(
  title: string, columns: readonly string[], options: BrowserDialogOptions,
): BrowserDialog {
  const titleId = `browser-title-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const tbody = h('tbody');
  const thead = h('thead', {}, h('tr', {}, ...columns.map(
    (col, i) => h('th', { scope: 'col', 'data-width': options.widths[i]! }, col))));
  const table = h('table', {
    class: 'browser-table', 'data-fixed-columns': String(options.fixedColumns ?? 1),
  }, thead, tbody);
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
      tbody.replaceChildren(...rows.map(cells => {
        const number = h('button', {
          type: 'button',
          class: 'button browser-number',
          'aria-label': options.selectLabel(cells),
        }, cells[0]!);
        const row = h('tr', {}, h('td', { 'data-width': options.widths[0]! }, number),
          ...cells.slice(1).map((cell, i) => h('td', { 'data-width': options.widths[i + 1]! }, cell)));
        row.addEventListener('click', () => options.onSelect(cells));
        return row;
      }));
      openModal(dialog);
    },
    close,
  };
}
