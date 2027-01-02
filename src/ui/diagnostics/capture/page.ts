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
import type { CaptureFile } from './downloads';

export interface CapturePageOptions {
  /** `true` when the page runs against the dev mock board (`?mock`). */
  readonly isMock?: boolean;
  readonly controller?: CaptureController;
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
  const controller = options.controller ?? new CaptureController(transport, options);

  const el = document.createElement('section');
  el.className = 'capture';

  const title = element('h1', { text: 'WebMIDIBoard' });
  const caption = element('p', {
    className: 'capture-caption',
    text:
      'Connect to read and export the unit’s memory, or open Diagnostic above. The editor is under construction.',
  });
  const mockBadge = element('p', {
    className: 'capture-mock',
    text: 'Mock device — no hardware needed (development build).',
  });
  mockBadge.hidden = !options.isMock;

  const inputSelect = element('select', { attrs: { id: 'capture-input' } });
  const outputSelect = element('select', { attrs: { id: 'capture-output' } });
  const unitIdSelect = element('select', { attrs: {
    id: 'capture-unit-id',
    'aria-label': 'SysEx Unit ID',
  } });
  unitIdSelect.append(element('option', { text: 'Any unit (wildcard)', attrs: { value: '' } }));
  for (let unitId = 0; unitId <= 0x7f; unitId += 1) {
    unitIdSelect.append(element('option', { text: String(unitId), attrs: { value: String(unitId) } }));
  }
  const connectButton = element('button', { text: 'Connect' });
  const transportStatus = element('p', {
    className: 'capture-status',
    text: controller.snapshot.transportStatus,
  });
  const closeButton = element('button', { text: 'Disconnect' });
  const readButton = element('button', { text: 'Read all' });
  const readThreeButton = element('button', { text: 'Read ×3' });
  const labelInput = element('input', {
    attrs: {
      id: 'capture-label',
      type: 'text',
      placeholder: 'my-board-v3',
      maxlength: '64',
    },
  });
  const binButton = element('button', { text: 'Download .bin' });
  const syxButton = element('button', { text: 'Download .syx' });
  const jsonButton = element('button', { text: 'Download .json' });
  const logButton = element('button', { text: 'Download .log' });
  const downloadButtons = [binButton, syxButton, jsonButton, logButton];
  const progressLine = element('p', { className: 'capture-status' });
  const comparisonLine = element('p', { className: 'capture-status' });
  const sessionStatus = element('p', { className: 'capture-status' });
  const hexPre = element('pre', { attrs: { id: 'capture-hex' } });
  hexPre.hidden = true;

  const connectRow = element('div', { className: 'capture-row' });
  connectRow.append(
    labelFor('Input port', 'capture-input'),
    inputSelect,
    labelFor('Output port', 'capture-output'),
    outputSelect,
    labelFor('SysEx Unit ID', 'capture-unit-id'),
    unitIdSelect,
    connectButton,
  );
  const readRow = element('div', { className: 'capture-row' });
  readRow.append(
    labelFor('File label', 'capture-label'),
    labelInput,
    readButton,
    readThreeButton,
    ...downloadButtons,
  );

  el.append(
    style(),
    title,
    caption,
    mockBadge,
    connectRow,
    transportStatus,
    readRow,
    progressLine,
    comparisonLine,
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
    const connected = snapshot.transportState === 'ready';
    el.dataset.connected = String(connected);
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
    unitIdSelect.value = snapshot.selectedUnitId === null ? '' : String(snapshot.selectedUnitId);
    unitIdSelect.disabled = !snapshot.canSelectUnitId;
    connectButton.disabled = !snapshot.canConnect || snapshot.busy;
    closeButton.disabled = !snapshot.canClose;
    readButton.disabled = !snapshot.canRead || snapshot.busy;
    readThreeButton.disabled = !snapshot.canRead || snapshot.busy;
    for (const button of downloadButtons) button.disabled = !snapshot.canDownload;
    progressLine.textContent = snapshot.progress?.text ?? '';
    comparisonLine.textContent = snapshot.comparisonText;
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
  unitIdSelect.addEventListener('change', () => {
    const selected = unitIdSelect.value;
    try {
      controller.selectUnitId(selected === '' ? null : Number(selected));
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
  readThreeButton.addEventListener('click', () => {
    void controller.readAllThree();
  });
  const downloadFile = (extension: string): void => {
    const file = controller
      .downloadFiles(labelInput.value)
      .find((candidate) => candidate.name.endsWith(`.${extension}`));
    if (file !== undefined) triggerDownload(file);
  };
  binButton.addEventListener('click', () => downloadFile('bin'));
  syxButton.addEventListener('click', () => downloadFile('syx'));
  jsonButton.addEventListener('click', () => downloadFile('json'));
  logButton.addEventListener('click', () => downloadFile('log'));
  closeButton.addEventListener('click', () => {
    controller.close();
  });

  return el;
}

/**
 * Save one capture file: Blob + object URL + a clicked anchor. The DOM does
 * the actual download — no fetch, no network, nothing for check:dist to see.
 */
function triggerDownload(file: CaptureFile): void {
  const blob = new Blob([file.data as BlobPart], { type: file.mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

const style = (): HTMLStyleElement => {
  const node = document.createElement('style');
  node.textContent = [
    'section.capture [hidden]{display:none!important}',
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
