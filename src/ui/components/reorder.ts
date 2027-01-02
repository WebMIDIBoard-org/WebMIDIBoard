// Drag-and-drop and arrow-button reordering shared by the Setup items and bin bank tables.
import { button } from './dom';

export type Move = (from: number, to: number) => void;

/** Move one entry, shifting the entries between. Returns `list` itself for a no-op. */
export function moveInList<T>(list: readonly T[], from: number, to: number): readonly T[] {
  const valid = (i: number): boolean => Number.isInteger(i) && i >= 0 && i < list.length;
  if (!valid(from) || !valid(to) || from === to) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** One drag group per table: rows only accept drops that started in the same group. */
export function createDragGroup(move: Move): (row: HTMLElement, index: number) => void {
  let from: number | null = null;
  return (row, index) => {
    row.addEventListener('dragstart', event => {
      from = index;
      row.dataset.drag = 'source';
      event.dataTransfer?.setData('text/plain', String(index)); // Firefox needs data to drag
    });
    row.addEventListener('dragend', () => { from = null; delete row.dataset.drag; });
    row.addEventListener('dragover', event => {
      if (from === null || from === index) return;
      event.preventDefault();
      row.dataset.drag = 'over';
    });
    row.addEventListener('dragleave', () => { if (row.dataset.drag === 'over') delete row.dataset.drag; });
    row.addEventListener('drop', event => {
      event.preventDefault();
      delete row.dataset.drag;
      if (from !== null) move(from, index);
      from = null;
    });
  };
}

/** The ↑ and ↓ buttons for one row. Callers set the labels' noun and disabled state. */
export function moveButtons(name: string, onStep: (step: -1 | 1) => void): [HTMLButtonElement, HTMLButtonElement] {
  const make = (step: -1 | 1, symbol: string, word: string): HTMLButtonElement => {
    const arrow = button(symbol, () => onStep(step));
    arrow.className = 'button icon-button';
    arrow.setAttribute('aria-label', `Move ${name} ${word}`);
    return arrow;
  };
  return [make(-1, '↑', 'up'), make(1, '↓', 'down')];
}
