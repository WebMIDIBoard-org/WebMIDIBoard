// Capture page view (plan step 29): plain DOM, no framework. Builds the page
// into a `<section>`, renders every change from the controller's snapshot, and
// wires the controls. Deliberately plain — this is a diagnostic tool, not a
// product surface.

import type { MidiPortInfo } from '../../../transport';
import {
  type CaptureSnapshot,
  type CaptureTransport,
  CaptureController,
} from './controller';

export interface CapturePageOptions {
  /** `true` when the page runs against the dev mock board (`?mock`). */
  readonly isMock?: boolean;
}

/**
 * Build the capture page for `transport` (the `WebMidiTransport`, or the dev
 * `MockBoardTransport` behind `?mock`) and return the page element for the
 * caller to append. The page renders from the controller's snapshot and owns
 * the controller for the life of the document.
 */
export function createCapturePage(
  transport: CaptureTransport,
  options: CapturePageOptions = {},
): HTMLElement {
  const controller = new CaptureController(transport, options);

  const el = document.createElement('section');
  el.className = 'capture';

  const title = element('h1', { text: 'Hardware capture' });
  const caption = element('p', {
    className: 'capture-caption',
    text:
      'A read-only diagnostic tool. It reads the unit’s 8192-byte Setup memory over MIDI SysEx — it never writes to the unit.',
  });
  const mockBadge = element('p', {
    className: 'capture-mock',
    text: 'Mock device — no hardware needed (development build).',
  });
  mockBadge.hidden = !options.isMock;

  const inputSelect = element('select', { attrs: { id: 'capture-input' } });
  const outputSelect = element('select', { attrs: { id: 'capture-output' } });
  const connectButton = element('button', { text: 'Connect' });
  const transportStatus = element('p', {
    className: 'capture-status',
    text: controller.snapshot.transportStatus,
  });
  const closeButton = element('button', { text: 'Disconnect' });
  const readButton = element('button', { text: 'Read all' });
  const progressLine = element('p', { className: 'capture-status' });
  const sessionStatus = element('p', { className: 'capture-status' });
  const hexPre = element('pre', { attrs: { id: 'capture-hex' } });
  hexPre.hidden = true;

  const connectRow = element('div', { className: 'capture-row' });
  connectRow.append(
    labelFor('Input port', 'capture-input'),
    inputSelect,
    labelFor('Output port', 'capture-output'),
    outputSelect,
    connectButton,
  );
  const readRow = element('div', { className: 'capture-row' });
  readRow.append(readButton);

  el.append(
    style(),
    title,
    caption,
    mockBadge,
    connectRow,
    transportStatus,
    readRow,
    progressLine,
    sessionStatus,
    hexPre,
    closeButton,
  );

  // The selects are rebuilt only when something actually changed, so the view
  // never fights the user's open dropdown.
  const inputKey: { current: string } = { current: '' };
  const outputKey: { current: string } = { current: '' };
  let lastHexRaw: Uint8Array | null = null;

  function render(snapshot: CaptureSnapshot): void {
    transportStatus.textContent = snapshot.transportStatus;
    renderSelect(
      inputSelect,
      snapshot.inputPorts,
      snapshot.selectedInputId,
      !snapshot.canSelectPorts,
      inputKey,
    );
    renderSelect(
      outputSelect,
      snapshot.outputPorts,
      snapshot.selectedOutputId,
      !snapshot.canSelectPorts,
      outputKey,
    );
    connectButton.disabled = !snapshot.canConnect || snapshot.busy;
    closeButton.disabled = !snapshot.canClose;
    readButton.disabled = !snapshot.canRead || snapshot.busy;
    progressLine.textContent = snapshot.progress?.text ?? '';
    sessionStatus.textContent = snapshot.sessionStatus;
    if (snapshot.raw !== lastHexRaw) {
      lastHexRaw = snapshot.raw;
      if (snapshot.hexView !== null) {
        hexPre.replaceChildren(snapshot.hexView);
        hexPre.hidden = false;
      } else {
        hexPre.replaceChildren();
        hexPre.hidden = true;
      }
    }
  }

  const unsubscribe = controller.onChange(render);
  render(controller.snapshot);

  inputSelect.addEventListener('change', () => {
    const id = inputSelect.value;
    if (!id) return;
    try {
      controller.selectInput(id);
    } catch {
      // The transport rejected the selection (stale port list); re-render
      // reverts the select to the last valid selection.
      controller.refresh();
    }
  });
  outputSelect.addEventListener('change', () => {
    const id = outputSelect.value;
    if (!id) return;
    try {
      controller.selectOutput(id);
    } catch {
      controller.refresh();
    }
  });
  connectButton.addEventListener('click', () => {
    void controller.connect();
  });
  readButton.addEventListener('click', () => {
    void controller.readAll();
  });
  closeButton.addEventListener('click', () => {
    controller.close();
  });

  return el;
}

const style = (): HTMLStyleElement => {
  const node = document.createElement('style');
  node.textContent = [
    'section.capture{max-width:46rem;margin:2rem auto;padding:0 1rem;font-family:system-ui,-apple-system,sans-serif}',
    'section.capture .capture-caption{color:#555}',
    'section.capture .capture-mock{font-size:0.9rem;color:#8a6d00;background:#fff8e1;border:1px solid #e6d391;border-radius:6px;padding:0.3rem 0.6rem;display:inline-block}',
    'section.capture .capture-row{display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;margin:1rem 0}',
    'section.capture .capture-status{min-height:1.4em}',
    'section.capture select,section.capture input[type=text]{font:inherit;padding:0.25rem 0.4rem}',
    'section.capture button{font:inherit;padding:0.3rem 0.8rem;cursor:pointer}',
    'section.capture button:disabled{cursor:default;opacity:0.5}',
    'section.capture pre{background:#101318;color:#d7e0ee;border-radius:8px;padding:0.8rem;overflow:auto;max-height:32rem;font-size:0.8rem;line-height:1.35}',
  ].join('\n');
  return node;
};

function labelFor(text: string, forId: string): HTMLLabelElement {
  const label = document.createElement('label');
  label.htmlFor = forId;
  label.replaceChildren(text);
  return label;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: { text?: string; className?: string; attrs?: Record<string, string> } = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.replaceChildren(options.text);
  for (const [name, value] of Object.entries(options.attrs ?? {})) {
    node.setAttribute(name, value);
  }
  return node;
}

function renderSelect(
  select: HTMLSelectElement,
  ports: ReadonlyArray<MidiPortInfo>,
  selectedId: string | null,
  disabled: boolean,
  keyRef: { current: string },
): void {
  const key = `${disabled ? 1 : 0}|${selectedId ?? ''}|${ports.map((port) => port.id).join(',')}`;
  if (key === keyRef.current) return;
  keyRef.current = key;
  select.disabled = disabled;
  const options = [
    element('option', { text: '— not selected —', attrs: { value: '' } }),
    ...ports.map((port) =>
      element('option', {
        text: port.name ?? port.id,
        attrs: { value: port.id },
      }),
    ),
  ];
  select.replaceChildren(...options);
  select.value = selectedId ?? '';
}
