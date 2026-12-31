export interface HistorySplitButtonOptions {
  readonly group: HTMLElement;
  readonly action: HTMLButtonElement;
  readonly toggle: HTMLButtonElement;
  readonly menu: HTMLElement;
  readonly onAction: (steps: number) => unknown;
}

export interface HistorySplitButton {
  update(enabled: boolean, items: readonly string[]): void;
  close(): void;
}

/** Wires a split Undo/Redo button pair with a cumulative-hover history dropdown. */
export function createHistorySplitButton(options: HistorySplitButtonOptions): HistorySplitButton {
  const { group, action, toggle, menu, onAction } = options;
  let currentItems: string[] = [];
  let itemButtons: HTMLButtonElement[] = [];
  let isOpen = false;

  function highlightRange(endIndex: number): void {
    for (let i = 0; i < itemButtons.length; i += 1) {
      const button = itemButtons[i]!;
      if (endIndex >= 0 && i <= endIndex) button.dataset.highlighted = 'true';
      else delete button.dataset.highlighted;
    }
  }

  function renderMenu(): void {
    itemButtons = currentItems.map((label, index) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'none');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'history-item';
      button.setAttribute('role', 'menuitem');
      button.textContent = label;
      button.addEventListener('mouseenter', () => highlightRange(index));
      button.addEventListener('focus', () => highlightRange(index));
      button.addEventListener('click', () => {
        close();
        void onAction(index + 1);
      });
      button.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          itemButtons[(index + 1) % itemButtons.length]?.focus();
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          itemButtons[(index - 1 + itemButtons.length) % itemButtons.length]?.focus();
        }
      });
      li.append(button);
      return button;
    });
    menu.replaceChildren(...itemButtons.map(button => button.parentElement!));
  }

  function onDocumentClick(event: MouseEvent): void {
    if (!group.contains(event.target as Node)) close();
  }

  function onDocumentKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    }
  }

  function open(): void {
    if (toggle.disabled || currentItems.length === 0) return;
    renderMenu();
    isOpen = true;
    menu.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    document.addEventListener('click', onDocumentClick);
    document.addEventListener('keydown', onDocumentKeyDown);
  }

  function close(restoreFocus = false): void {
    if (!isOpen) return;
    isOpen = false;
    menu.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    highlightRange(-1);
    document.removeEventListener('click', onDocumentClick);
    document.removeEventListener('keydown', onDocumentKeyDown);
    if (restoreFocus) toggle.focus();
  }

  menu.addEventListener('mouseleave', () => highlightRange(-1));

  action.addEventListener('click', () => {
    close();
    void onAction(1);
  });

  toggle.addEventListener('click', () => {
    if (toggle.disabled) return;
    if (isOpen) close();
    else open();
  });

  return {
    update(enabled: boolean, items: readonly string[]): void {
      currentItems = [...items];
      action.disabled = !enabled;
      toggle.disabled = !enabled || currentItems.length === 0;
      if (!enabled || currentItems.length === 0) {
        close();
      } else if (isOpen) {
        renderMenu();
      }
    },
    close() {
      close();
    },
  };
}
