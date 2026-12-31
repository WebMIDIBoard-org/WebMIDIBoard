export function openModal(dialog: HTMLDialogElement): void {
  if (dialog.open) return;
  // jsdom has no showModal; the attribute fallback keeps tests working.
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

export function closeModal(dialog: HTMLDialogElement): void {
  if (!dialog.open) return;
  if (typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
}

export interface ConfirmOptions { readonly title: string; readonly text: string; readonly ok: string }

export type Confirm = (options: ConfirmOptions) => Promise<boolean>;

/** Bind the single #confirm-dialog in index.html. Escape and Cancel resolve false. */
export function createConfirm(dialog: HTMLDialogElement): Confirm {
  const title = dialog.querySelector<HTMLElement>('#confirm-title')!;
  const text = dialog.querySelector<HTMLElement>('#confirm-text')!;
  const ok = dialog.querySelector<HTMLButtonElement>('#confirm-ok')!;
  return options => new Promise(resolve => {
    title.textContent = options.title;
    text.textContent = options.text;
    ok.textContent = options.ok;
    dialog.returnValue = '';
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    openModal(dialog);
  });
}
