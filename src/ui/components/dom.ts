// Small DOM builders. No state, no styling: classes are assigned once at creation.
type Child = Node | string;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Readonly<Record<string, string>> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

export interface Choice { readonly value: number | string; readonly label: string }

export function setChoices(select: HTMLSelectElement, choices: readonly Choice[]): void {
  select.replaceChildren(...choices.map(c => h('option', { value: String(c.value) }, c.label)));
}

export function button(text: string, onClick: () => void, variant?: 'primary' | 'danger'): HTMLButtonElement {
  const node = h('button', { type: 'button', class: 'button' }, text);
  if (variant) node.dataset.variant = variant;
  node.addEventListener('click', onClick);
  return node;
}

export function selectBox(label: string, choices: readonly Choice[], onChange: (value: string) => void): HTMLSelectElement {
  const node = h('select', { class: 'select', 'aria-label': label });
  setChoices(node, choices);
  node.addEventListener('change', () => onChange(node.value));
  return node;
}

export interface Module { readonly element: HTMLElement; readonly body: HTMLElement }

export function createModule(title: string, span?: 'full'): Module {
  const body = h('section', { class: 'module-body' });
  const element = h('section', { class: 'module' }, h('h2', { class: 'module-title' }, title), body);
  if (span) element.dataset.span = span;
  return { element, body };
}

export type Tone = 'info' | 'success' | 'warning' | 'danger';

export function setMessage(node: HTMLElement, text: string, tone: Tone = 'info'): void {
  if (node.textContent !== text) node.textContent = text;
  node.dataset.tone = tone;
}

export interface Frame {
  readonly element: HTMLElement;
  readonly actions: HTMLElement;
  readonly message: HTMLElement;
  readonly body: HTMLElement;
  /** Show the empty state instead of the body when `text` is not null. */
  setEmpty(text: string | null): void;
  /** Optional button inside the empty state; hidden until a page shows it. */
  readonly emptyAction: HTMLButtonElement;
}

export function createFrame(title: string, heading: 'h1' | 'h2' = 'h1'): Frame {
  const actions = h('span', { class: 'row' });
  const message = h('p', { class: 'message', role: 'status' });
  const body = h('section', { class: 'module-grid' });
  const emptyText = h('p');
  const emptyAction = h('button', { type: 'button', class: 'button', hidden: '' });
  const empty = h('section', { class: 'empty' }, h('h2', {}, 'Nothing to edit yet'), emptyText, emptyAction);
  const element = h('section', { class: 'page' },
    h('header', { class: 'page-header' }, h(heading, {}, title), actions), message, empty, body);
  return {
    element, actions, message, body, emptyAction,
    setEmpty(text) {
      empty.hidden = text === null;
      body.hidden = text !== null;
      emptyText.textContent = text ?? '';
    },
  };
}

export interface Segmented {
  readonly element: HTMLFieldSetElement;
  readonly inputs: readonly HTMLInputElement[];
  readonly value: string;
  set(value: string): void;
  label(value: string, text: string): void;
}

/** Radios drawn as one segmented control (the List type control's markup). */
export function segmented(
  name: string,
  legend: string,
  choices: readonly Choice[],
  onChange: (value: string) => void,
): Segmented {
  const element = h('fieldset', { class: 'segmented' }, h('legend', { class: 'visually-hidden' }, legend));
  const inputs: HTMLInputElement[] = [];
  const texts: HTMLElement[] = [];
  for (const choice of choices) {
    const input = h('input', { type: 'radio', name, value: String(choice.value) });
    input.addEventListener('change', () => onChange(input.value));
    const text = h('span', {}, choice.label);
    inputs.push(input);
    texts.push(text);
    element.append(h('label', {}, input, text));
  }
  inputs[0]!.checked = true;
  return {
    element,
    inputs,
    get value() { return inputs.find(input => input.checked)!.value; },
    set(value) { for (const input of inputs) input.checked = input.value === value; },
    label(value, text) { texts[inputs.findIndex(input => input.value === value)]!.textContent = text; },
  };
}
