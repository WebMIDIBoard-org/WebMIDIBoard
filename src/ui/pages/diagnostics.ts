// Diagnostic page: a toolbar of checks and consents over a terminal-style log.
import type { MidiTransportState } from '../../transport';
import { diagnosticFileName } from '../../verification/report-name';
import { reportFile, type ScratchSlots, type VerificationReport } from '../../verification/runner';
import { button, createFrame, h, segmented, setMessage } from '../components/dom';
import type { CaptureController, CaptureSnapshot } from '../diagnostics/capture/controller';
import { downloadFile } from '../download';

const time = (): string => new Date().toTimeString().slice(0, 8);

export function createDiagnosticsPage(controller: CaptureController, isMock = false): HTMLElement {
  const frame = createFrame('Diagnostic');
  const element = frame.element;
  element.classList.add('diag-page');
  frame.setEmpty(null);

  const checks = segmented('diag-checks', 'Checks to run', [
    { value: 'codec', label: 'Codec' },
    { value: 'writes', label: 'Writes' },
    { value: 'both', label: 'Both' },
  ], () => render());
  checks.set('both');
  const runButton = button('Run verification', () => run(), 'primary');
  frame.actions.append(checks.element, runButton);

  const checkbox = (id: string, text: string): [HTMLInputElement, HTMLLabelElement] => {
    const input = h('input', { type: 'checkbox', id });
    input.addEventListener('change', () => render());
    return [input, h('label', { class: 'check' }, input, text)];
  };
  const [saved, savedLabel] = checkbox('diag-saved', 'I saved the backup');
  const [global, globalLabel] = checkbox('diag-global',
    'One isolated unit is connected and production writes plus global changes are acceptable');

  const prepareButton = button('Prepare backup', () => {
    saved.checked = false;
    global.checked = false;
    void controller.prepareVerification();
  });
  const backupButton = button('Download test backup .bin', () => {
    const file = controller.verificationBackupFile();
    if (file) downloadFile(file);
  });

  const log = h('div', {
    class: 'terminal', role: 'log', 'aria-label': 'Diagnostic log', tabindex: '0',
  });
  const live = h('div', { class: 'terminal-live' });
  log.append(live);
  function write(text: string, status?: 'pass' | 'fail'): void {
    const line = h('div', {}, `${time()}  ${text}`);
    if (status) line.dataset.status = status;
    log.insertBefore(line, live);
    log.scrollTop = log.scrollHeight;
  }

  const slot = (key: keyof ScratchSlots, text: string, max: number, initial: number): HTMLInputElement => {
    const input = h('input', {
      type: 'number', class: 'input', id: `diag-slot-${key}`, min: '1', max: String(max), step: '1',
    });
    input.value = String(initial);
    input.addEventListener('input', () => render());
    slotRow.append(h('label', { class: 'labelled' }, text, input));
    return input;
  };
  const slotRow = h('div', { class: 'row' });
  const slots = {
    setup: slot('setup', 'Setup', 99, 99),
    instrument: slot('instrument', 'Instrument', 89, 89),
    list: slot('list', 'MIDI list', 10, 9),
    arp: slot('arp', 'Arpeggiator list', 10, 10),
  };
  const coverage = h('select', { class: 'select', id: 'diag-coverage' },
    h('option', { value: 'boundaries' }, 'Boundary samples (recommended)'),
    h('option', { value: 'all' }, 'All samples (long-running)'));
  const firmware = h('input', { type: 'text', class: 'input', id: 'diag-firmware', placeholder: 'e.g. 3.01', maxlength: '12' });

  const reportButton = button('Download verification report', () => {
    const report = controller.snapshot.verificationReport;
    if (report) {
      downloadFile({
        name: diagnosticFileName('verification', report.runId), mime: 'application/json', data: reportFile(report),
      });
    }
  });

  const recoveryInput = h('input', {
    type: 'file', class: 'input', id: 'diag-recovery-file', accept: '.bin,application/octet-stream',
  });
  const [recoveryConfirm, recoveryConfirmLabel] = checkbox('diag-recovery-confirm',
    'This is the same isolated unit and its matching backup');
  recoveryInput.addEventListener('change', () => render());
  const recoverButton = button('Recover master settings', () => void recover(), 'danger');
  const receiptButton = button('Download recovery receipt', () => {
    const receipt = controller.snapshot.recoveryReceipt;
    if (receipt) downloadFile(receipt);
  });

  const historyList = h('ul', { class: 'download-list' });
  const disclosure = (title: string, ...children: HTMLElement[]): HTMLDetailsElement =>
    h('details', { class: 'disclosure' }, h('summary', {}, title), h('div', { class: 'field-group' }, ...children));
  const history = disclosure('Downloads this session',
    h('p', { class: 'hint' }, 'Reports and recovery receipts stay available until this page closes. Save them before leaving.'),
    historyList);

  const connection = h('p', { class: 'hint' });
  frame.body.className = 'field-group';
  frame.body.append(
    h('p', { class: 'hint' }, 'Automated storage checks for editor records and global master settings. Codec checks do not write. Write checks overwrite the scratch slots and test master settings, including the SysEx unit ID. Keep one isolated unit connected and idle; MIDI writes may bypass Memory Protect.'),
    ...(isMock ? [h('p', { class: 'message' }, 'Mock device — no hardware needed (development build).')] : []),
    connection,
    h('div', { class: 'row diag-toolbar' }, prepareButton, backupButton, savedLabel, globalLabel),
    log,
    h('div', { class: 'row' }, reportButton),
    disclosure('Options: slots, coverage, firmware', slotRow,
      h('label', { class: 'labelled' }, 'Production-write coverage', coverage),
      h('label', { class: 'labelled' }, 'Firmware version (optional)', firmware)),
    disclosure('Recover master settings',
      h('p', { class: 'hint' }, 'After a master-test failure, reconnect the same isolated unit and select its saved test backup. Recovery checks the full image before restoring master bytes. Other memory changes require manual recovery.'),
      h('label', { class: 'labelled' }, 'Saved backup', recoveryInput),
      recoveryConfirmLabel,
      h('div', { class: 'row' }, recoverButton, receiptButton)),
    history,
  );

  const writes = (): boolean => checks.value !== 'codec';
  const readSlots = (): ScratchSlots => ({
    setup: Number(slots.setup.value), instrument: Number(slots.instrument.value),
    list: Number(slots.list.value), arp: Number(slots.arp.value),
  });

  let lastStatus = '';
  let lastReport: VerificationReport | null = null;
  let lastState: MidiTransportState | null = null;
  let historyCount = 0;

  function logChanges(snapshot: CaptureSnapshot): void {
    if (snapshot.verificationStatus !== lastStatus) {
      lastStatus = snapshot.verificationStatus;
      if (lastStatus) write(lastStatus);
    }
    if (snapshot.verificationReport === lastReport) return;
    lastReport = snapshot.verificationReport;
    if (!lastReport) return;
    for (const r of lastReport.results) {
      const failed = /fail/i.test(r.status);
      write(`${r.check} / ${r.id}${r.sample === undefined ? '' : ` [${r.sample}]`} ${r.phase} ${r.status.toUpperCase()}${
        r.detail ? ` — ${r.detail}` : ''}`, failed ? 'fail' : /pass/i.test(r.status) ? 'pass' : undefined);
    }
    write(`Outcome: ${lastReport.outcome}`, lastReport.outcome === 'failed' ? 'fail' : 'pass');
  }

  function render(): void {
    const snapshot = controller.snapshot;
    const connected = snapshot.transportState === 'ready';
    element.dataset.connected = String(connected);
    setMessage(connection, connected
      ? snapshot.transportStatus
      : 'No unit connected. Use Connect in the top bar to connect a MIDIBoard before running diagnostics.');
    if (lastState !== snapshot.transportState) {
      lastState = snapshot.transportState;
      write(snapshot.transportStatus);
    }
    logChanges(snapshot);
    live.textContent = snapshot.busy ? snapshot.progress?.text ?? '' : '';

    const ready = snapshot.verificationReady;
    prepareButton.disabled = snapshot.busy || !connected;
    backupButton.disabled = !ready;
    for (const input of Object.values(slots)) input.disabled = snapshot.busy;
    firmware.disabled = snapshot.busy;
    saved.disabled = !ready;
    for (const input of checks.inputs) input.disabled = snapshot.busy;
    coverage.disabled = snapshot.busy || !writes();
    globalLabel.hidden = !writes();
    global.disabled = !ready || !writes();
    recoveryInput.disabled = snapshot.busy;
    recoveryConfirm.disabled = snapshot.busy || !connected;
    recoverButton.disabled = snapshot.busy || !connected || !recoveryConfirm.checked || !recoveryInput.files?.length;
    receiptButton.disabled = snapshot.busy || !snapshot.recoveryReceipt;
    reportButton.disabled = !snapshot.verificationReport || snapshot.busy;
    const valid = Object.entries(readSlots()).every(([key, value]) => Number.isInteger(value) &&
      value >= 1 && value <= (key === 'setup' ? 99 : key === 'instrument' ? 89 : 10)) &&
      slots.list.value !== slots.arp.value;
    runButton.disabled = !ready || !saved.checked || (writes() && !global.checked) || !valid;

    if (historyCount !== snapshot.diagnosticFiles.length) {
      historyCount = snapshot.diagnosticFiles.length;
      historyList.replaceChildren(...snapshot.diagnosticFiles.map(file =>
        h('li', {}, button(`Download ${file.name}`, () => downloadFile(file)))));
    }
    history.hidden = historyCount === 0;
    history.querySelector('summary')!.textContent = `Downloads this session (${historyCount})`;
  }

  function run(): void {
    if (runButton.disabled) return;
    void controller.runVerification(readSlots(), saved.checked, global.checked, firmware.value.trim(), {
      checks: [
        ...(checks.value !== 'writes' ? ['codec' as const] : []),
        ...(writes() ? ['production-write' as const] : []),
      ],
      coverage: coverage.value === 'all' ? 'all' : 'boundaries',
    });
    saved.checked = false;
    global.checked = false;
  }

  async function recover(): Promise<void> {
    const file = recoveryInput.files?.[0];
    if (!file || recoverButton.disabled) return;
    if (file.size !== 8192) {
      write('Select the 8192-byte saved backup.', 'fail');
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await controller.recoverMasterSettings(bytes, recoveryConfirm.checked, file.name);
    } catch {
      write('Could not read the local backup file.', 'fail');
    } finally {
      recoveryConfirm.checked = false;
      render();
    }
  }

  controller.onChange(render);
  render();
  return element;
}
