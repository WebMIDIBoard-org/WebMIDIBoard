// Capture page view (plan step 29): plain DOM, no framework. Builds the page
// into a `<section>`, renders every change from the controller's snapshot, and
// wires the controls. Deliberately plain — this is a diagnostic tool, not a
// product surface.

import type { MidiPortInfo } from '../../../transport';
import { reportFile, type ScratchSlots, type VerificationReport } from '../../../verification/runner';
import { diagnosticFileName } from '../../../verification/report-name';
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
  readonly verification?: boolean;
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

  const title = element('h1', { text: options.verification ? 'Diagnostic' : 'WebMIDIBoard' });
  const caption = element('p', {
    className: 'capture-caption',
    text:
      options.verification
        ? 'Automated storage checks for editor records and global master settings. Keep one isolated unit connected.'
        : 'Connect to read and export the unit’s memory, or open Diagnostic above. The editor is under construction.',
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

  const testSection = element('section', { className: 'capture-test' });
  const prepareButton = element('button', { text: 'Prepare backup' });
  const backupButton = element('button', { text: 'Download test backup .bin' });
  const slotInputs = {
    setup: slotInput('setup', 99, 99),
    instrument: slotInput('instrument', 89, 89),
    list: slotInput('list', 10, 9),
    arp: slotInput('arp', 10, 10),
  };
  const firmwareInput = element('input', { attrs: {
    id: 'test-firmware', type: 'text', placeholder: 'e.g. 3.01', maxlength: '12',
  } });
  const codecCheck = element('input', { attrs: { id: 'test-codec', type: 'checkbox' } });
  codecCheck.checked = true;
  const writeCheck = element('input', { attrs: { id: 'test-production-write', type: 'checkbox' } });
  writeCheck.checked = true;
  const coverageSelect = element('select', { attrs: { id: 'test-coverage' } });
  coverageSelect.append(
    element('option', { text: 'Boundary samples (recommended)', attrs: { value: 'boundaries' } }),
    element('option', { text: 'All samples (long-running)', attrs: { value: 'all' } }),
  );
  const savedInput = element('input', { attrs: { id: 'test-saved', type: 'checkbox' } });
  const globalInput = element('input', { attrs: { id: 'test-global', type: 'checkbox' } });
  const runButton = element('button', { text: 'Run verification' });
  const reportButton = element('button', { text: 'Download verification report' });
  const testStatus = element('p', { className: 'capture-status' });
  const results = element('pre');
  testStatus.setAttribute('role', 'status');
  testSection.append(
    element('h2', { text: 'Combined diagnostic' }),
    element('p', { text: 'Choose either or both checks. Codec comparisons do not write to the device. Production-write checks use the production write path on selected scratch records, then test global master settings including the SysEx unit ID. Keep one isolated unit connected and idle. MIDI writes may bypass Memory Protect.' }),
    prepareButton, backupButton,
    labelFor('Setup', 'slot-setup'), slotInputs.setup,
    labelFor('Instrument', 'slot-instrument'), slotInputs.instrument,
    labelFor('MIDI list', 'slot-list'), slotInputs.list,
    labelFor('Arpeggiator list', 'slot-arp'), slotInputs.arp,
    labelFor('Firmware version (optional)', 'test-firmware'), firmwareInput,
    codecCheck, labelFor('Compare codecs with independent expected bytes', 'test-codec'),
    writeCheck, labelFor('Exercise production writes and guarded master transitions', 'test-production-write'),
    labelFor('Production-write coverage', 'test-coverage'), coverageSelect,
    savedInput, labelFor('I saved the backup', 'test-saved'),
    globalInput, labelFor('One isolated unit is connected and production writes plus global changes are acceptable', 'test-global'),
    runButton, reportButton, testStatus, results,
  );
  const recoveryInput = element('input', { attrs: { id: 'recovery-file', type: 'file', accept: '.bin,application/octet-stream' } });
  const recoveryConfirm = element('input', { attrs: { id: 'recovery-confirm', type: 'checkbox' } });
  const recoverButton = element('button', { text: 'Recover master settings' });
  const receiptButton = element('button', { text: 'Download recovery receipt' });
  const recoverySection = element('section', { className: 'capture-test' });
  recoverySection.append(
    element('h2', { text: 'Guarded master recovery' }),
    element('p', { text: 'After a master-test failure, reconnect the same isolated unit and select its saved test backup. Recovery checks the full image before restoring master bytes. Other memory changes require manual recovery.' }),
    labelFor('Saved backup', 'recovery-file'), recoveryInput,
    recoveryConfirm, labelFor('This is the same isolated unit and its matching backup', 'recovery-confirm'),
    recoverButton, receiptButton,
  );
  testSection.append(recoverySection);
  const historyList = element('ul');
  const historySection = element('section', { className: 'capture-test' });
  historySection.append(
    element('h2', { text: 'Downloads this session' }),
    element('p', { text: 'Completed reports and recovery receipts remain available until this page closes. Save them before leaving.' }),
    historyList,
  );
  testSection.append(historySection);
  testSection.hidden = !options.verification;

  if (options.verification) {
    readRow.hidden = true;
    hexPre.hidden = true;
    comparisonLine.hidden = true;
    sessionStatus.hidden = true;
  }
  el.append(
    style(),
    title,
    caption,
    mockBadge,
    ...(options.verification ? [] : [connectRow]),
    transportStatus,
    readRow,
    progressLine,
    comparisonLine,
    sessionStatus,
    hexPre,
    testSection,
    ...(options.verification ? [] : [closeButton]),
  );

  // The selects are rebuilt only when something actually changed, so the view
  // never fights the user's open dropdown.
  const inputKey: { current: string } = { current: '' };
  const outputKey: { current: string } = { current: '' };
  let lastHexRaw: Uint8Array | null = null;

  const readSlots = (): ScratchSlots => ({
    setup: Number(slotInputs.setup.value), instrument: Number(slotInputs.instrument.value),
    list: Number(slotInputs.list.value), arp: Number(slotInputs.arp.value),
  });
  let lastReport: VerificationReport | null = null;
  let historyCount = 0;
  function renderTestControls(snapshot: CaptureSnapshot): void {
    if (historyCount !== snapshot.diagnosticFiles.length) {
      historyCount = snapshot.diagnosticFiles.length;
      historyList.replaceChildren(...snapshot.diagnosticFiles.map((file) => {
        const item = element('li');
        const button = element('button', { text: 'Download ' + file.name });
        button.addEventListener('click', () => triggerDownload(file));
        item.append(button);
        return item;
      }));
    }
    historySection.hidden = historyCount === 0;
    prepareButton.disabled = snapshot.busy || snapshot.transportState !== 'ready';
    backupButton.disabled = !snapshot.verificationReady;
    for (const input of Object.values(slotInputs)) input.disabled = snapshot.busy;
    firmwareInput.disabled = snapshot.busy;
    savedInput.disabled = !snapshot.verificationReady;
    codecCheck.disabled = snapshot.busy;
    writeCheck.disabled = snapshot.busy;
    coverageSelect.disabled = snapshot.busy || !writeCheck.checked;
    globalInput.disabled = !snapshot.verificationReady || !writeCheck.checked;
    recoveryInput.disabled = snapshot.busy;
    recoveryConfirm.disabled = snapshot.busy || snapshot.transportState !== 'ready';
    recoverButton.disabled = snapshot.busy || snapshot.transportState !== 'ready' ||
      !recoveryConfirm.checked || !recoveryInput.files?.length;
    receiptButton.disabled = snapshot.busy || !snapshot.recoveryReceipt;
    const slots = readSlots();
    const valid = Object.entries(slots).every(([key, value]) => Number.isInteger(value) &&
      value >= 1 && value <= (key === 'setup' ? 99 : key === 'instrument' ? 89 : 10)) &&
      slots.list !== slots.arp;
    const checksSelected = codecCheck.checked || writeCheck.checked;
    runButton.disabled = !snapshot.verificationReady || !savedInput.checked ||
      (writeCheck.checked && !globalInput.checked) || !checksSelected || !valid;
    reportButton.disabled = !snapshot.verificationReport || snapshot.busy;
    testStatus.textContent = snapshot.verificationStatus;
    if (lastReport !== snapshot.verificationReport) {
      lastReport = snapshot.verificationReport;
      results.textContent = lastReport ? lastReport.outcome + '\n' +
        lastReport.results.map((r) => r.check + ' / ' + r.id +
          (r.sample === undefined ? '' : ' [' + r.sample + ']') + ' ' + r.phase + ' ' + r.status +
          (r.detail ? ' — ' + r.detail : '')).join('\n') : '';
    }
    results.hidden = !lastReport;
  }

  function render(snapshot: CaptureSnapshot): void {
    renderTestControls(snapshot);
    const connected = snapshot.transportState === 'ready';
    el.dataset.connected = String(connected);
    transportStatus.textContent = options.verification && !connected
      ? 'No unit connected. Use Connect in the top bar to connect a MIDIBoard before running diagnostics.'
      : snapshot.transportStatus;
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
        hexPre.hidden = !!options.verification;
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
  prepareButton.addEventListener('click', () => {
    savedInput.checked = false;
    globalInput.checked = false;
    void controller.prepareVerification();
  });
  backupButton.addEventListener('click', () => {
    const file = controller.verificationBackupFile();
    if (file) triggerDownload(file);
  });
  for (const input of Object.values(slotInputs)) {
    input.addEventListener('input', () => renderTestControls(controller.snapshot));
  }
  for (const input of [codecCheck, writeCheck, coverageSelect, savedInput, globalInput, recoveryInput, recoveryConfirm]) {
    input.addEventListener('change', () => renderTestControls(controller.snapshot));
  }
  recoverButton.addEventListener('click', async () => {
    const file = recoveryInput.files?.[0];
    if (!file || recoverButton.disabled) return;
    if (file.size !== 8192) {
      testStatus.textContent = 'Select the 8192-byte saved backup.';
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await controller.recoverMasterSettings(bytes, recoveryConfirm.checked, file.name);
    } catch {
      testStatus.textContent = 'Could not read the local backup file.';
    } finally {
      recoveryConfirm.checked = false;
      renderTestControls(controller.snapshot);
    }
  });
  receiptButton.addEventListener('click', () => {
    const receipt = controller.snapshot.recoveryReceipt;
    if (receipt) triggerDownload(receipt);
  });
  runButton.addEventListener('click', () => {
    if (runButton.disabled) return;
    void controller.runVerification(readSlots(), savedInput.checked, globalInput.checked, firmwareInput.value.trim(), {
      checks: [
        ...(codecCheck.checked ? ['codec' as const] : []),
        ...(writeCheck.checked ? ['production-write' as const] : []),
      ],
      coverage: coverageSelect.value === 'all' ? 'all' : 'boundaries',
    });
    savedInput.checked = false;
    globalInput.checked = false;
  });
  reportButton.addEventListener('click', () => {
    const report = controller.snapshot.verificationReport;
    if (report) triggerDownload({
      name: diagnosticFileName('verification', report.runId), mime: 'application/json', data: reportFile(report),
    });
  });
  binButton.addEventListener('click', () => downloadFile('bin'));
  syxButton.addEventListener('click', () => downloadFile('syx'));
  jsonButton.addEventListener('click', () => downloadFile('json'));
  logButton.addEventListener('click', () => downloadFile('log'));
  closeButton.addEventListener('click', () => {
    controller.close();
  });

  if (options.verification) {
    // Both views share a controller and document, so label targets must be unique.
    for (const node of el.querySelectorAll<HTMLElement>('[id]')) node.id = 'diagnostics-' + node.id;
    for (const label of el.querySelectorAll<HTMLLabelElement>('label[for]')) label.htmlFor = 'diagnostics-' + label.htmlFor;
  }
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

function slotInput(name: string, max: number, initial: number): HTMLInputElement {
  const input = element('input', { attrs: {
    id: 'slot-' + name, type: 'number', min: '1', max: String(max), step: '1',
  } });
  input.value = String(initial);
  return input;
}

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
