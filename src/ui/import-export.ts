import { decodeDeviceMemory } from '../codec/memory';
import type { Bank } from '../model/models';
import { INSTRUMENT_DESCRIPTORS } from '../schema/instrument-b';
import { MASTER_DESCRIPTORS } from '../schema/master-list';
import { SETUP_DESCRIPTORS } from '../schema/setup';
import { changedParameterLabels, parameterHistoryLabel } from './history-labels';
import {
  mergeArpMidiNotes,
  mergeImportedRecords,
  normalizeImportedRecord,
  parseArpMidi,
  parseSysexTransfer,
  recordNeedsValidation,
  recommendedDestination,
  sanitizeExportName,
  emptyInstrumentDestinations,
  emptySetupDestinations,
  truncateImportedRecord,
  type MidiNoteEvent,
  type TransferCategory,
  type TransferDestination,
  type TransferRecord,
} from '../import-export';
import { decodeBackupFile } from '../backup-formats';
import { createBackupPage } from './backup-restore';
import { button, h, setMessage } from './components/dom';
import type { CaptureController } from './diagnostics/capture';

const CATEGORY_LABEL: Record<TransferCategory, string> = {
  master: 'Master parameters',
  setup: 'Setup',
  instrument: 'Instrument',
  'midi-list': 'MIDI List',
  'arp-list': 'Arpeggiator Note List',
};

function option(value: string, text: string): HTMLOptionElement {
  return h('option', { value }, text);
}

function addNumberOptions(select: HTMLSelectElement, min: number, max: number): void {
  select.replaceChildren();
  for (let number = min; number <= max; number++) {
    select.append(option(String(number), String(number)));
  }
}

function destinationLabel(record: TransferRecord): string {
  if (record.category === 'master') return 'Master parameters';
  return `${CATEGORY_LABEL[record.category]} ${record.bank ? `${record.bank} ` : ''}${record.number}`;
}

function offlineImportHistoryLabel(
  records: readonly TransferRecord[],
  destinations: ReadonlyMap<string, TransferDestination>,
  beforeImage: Uint8Array,
  afterImage: Uint8Array,
): string {
  const before = decodeDeviceMemory(beforeImage);
  const after = decodeDeviceMemory(afterImage);
  const categoryOrder: Record<TransferCategory, number> = {
    master: 0,
    setup: 1,
    instrument: 2,
    'midi-list': 3,
    'arp-list': 4,
  };
  const destinationFor = (record: TransferRecord): TransferDestination =>
    destinations.get(record.id) ?? { number: record.number, bank: record.bank };
  const orderedRecords = [...records].sort((left, right) => {
    const categoryDifference = categoryOrder[left.category] - categoryOrder[right.category];
    if (categoryDifference) return categoryDifference;
    const leftDestination = destinationFor(left);
    const rightDestination = destinationFor(right);
    const bankDifference = (leftDestination.bank === 'aux' ? 1 : 0) -
      (rightDestination.bank === 'aux' ? 1 : 0);
    return bankDifference || leftDestination.number - rightDestination.number;
  });
  const labels: string[] = [];
  const processed = new Set<string>();
  const listDetails = new Set<string>();
  for (const record of orderedRecords) {
    const destination = destinationFor(record);
    switch (record.category) {
      case 'master': {
        if (processed.has('master')) break;
        processed.add('master');
        labels.push(parameterHistoryLabel(
          'Master Parameters',
          changedParameterLabels(before.master.params, after.master.params, MASTER_DESCRIPTORS),
        ));
        break;
      }
      case 'setup': {
        const key = `setup:${destination.number}`;
        if (processed.has(key)) break;
        processed.add(key);
        const previous = before.setups.find(setup => setup.number === destination.number);
        const next = after.setups.find(setup => setup.number === destination.number);
        if (!previous || !next) throw new RangeError(`Setup ${destination.number} is unavailable.`);
        labels.push(parameterHistoryLabel(
          `Setup | Setup ${destination.number}`,
          changedParameterLabels(previous.params, next.params, SETUP_DESCRIPTORS),
        ));
        break;
      }
      case 'instrument': {
        const bank = destination.bank ?? record.bank ?? 'main';
        const key = `instrument:${bank}:${destination.number}`;
        if (processed.has(key)) break;
        processed.add(key);
        const previous = before.instruments.find(instrument =>
          instrument.bank === bank && instrument.number === destination.number);
        const next = after.instruments.find(instrument =>
          instrument.bank === bank && instrument.number === destination.number);
        if (!previous || !next) throw new RangeError(`Instrument ${destination.number} is unavailable.`);
        labels.push(parameterHistoryLabel(
          `Instrument | ${bank === 'aux' ? 'Aux Instrument ' : 'Instrument '}${destination.number}`,
          changedParameterLabels(previous.params, next.params, INSTRUMENT_DESCRIPTORS),
        ));
        break;
      }
      case 'midi-list':
        listDetails.add(`MIDI ${destination.bank === 'aux' ? 'Aux' : 'Main'} ${destination.number}`);
        break;
      case 'arp-list':
        listDetails.add(`Arp ${destination.bank === 'aux' ? 'Aux' : 'Main'} ${destination.number}`);
        break;
    }
  }
  if (listDetails.size) labels.push(`List | ${[...listDetails].sort().join(', ')}`);
  return labels.join('; ') || 'Import record';
}

function userEnteredList(text: string, category: TransferCategory): number[] {
  if (!text.trim()) return [];
  const pieces = text.trim().split(/[\s,]+/);
  if (category === 'midi-list') {
    return pieces.map((piece) => {
      const normalized = piece.toUpperCase().replace(/^0X/, '').replace(/H$/, '');
      if (!/^[0-9A-F]{1,2}$/.test(normalized)) throw new RangeError(`Invalid MIDI byte "${piece}". Use hex values such as 90H, 3CH.`);
      return Number.parseInt(normalized, 16);
    });
  }
  return pieces.map((piece) => {
    if (!/^(0|[1-9]\d*)$/.test(piece)) throw new RangeError(`Invalid note "${piece}". Use MIDI note numbers 0 or 21–108.`);
    return Number(piece);
  });
}

async function resolveOversizedRecord(record: TransferRecord): Promise<TransferRecord | null> {
  const category = record.category;
  const arp = category === 'arp-list';
  const limit = arp ? 16 : 28;
  const initialValues = arp
    ? Array.from(record.bytes.subarray(2, 18)).filter(note => note !== 0)
    : Array.from(record.bytes.subarray(2, 30));
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog';
  dialog.dataset.layout = 'padded';
  const heading = document.createElement('h2');
  heading.textContent = `${CATEGORY_LABEL[category]} exceeds its limit`;
  const description = document.createElement('p');
  description.textContent = arp
    ? `This file declares ${record.declaredCount} notes. The device stores at most 16. Use the first 16, edit the notes, or reject this import. Enter MIDI note numbers (0 means unused).`
    : `This file declares ${record.declaredCount} bytes. The device stores at most 28. Use the first 28, edit the bytes, or reject this import. Enter hex bytes such as 90H, 3CH.`;
  const values = document.createElement('textarea');
  values.setAttribute('aria-label', arp ? 'Arpeggiator note entries' : 'MIDI list bytes');
  values.rows = 4;
  values.cols = 60;
  values.value = arp ? initialValues.join(', ') : initialValues.map(value => `${value.toString(16).toUpperCase().padStart(2, '0')}H`).join(', ');
  const truncate = document.createElement('button');
  truncate.type = 'button';
  truncate.textContent = `Use first ${limit}`;
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.textContent = 'Edit and use';
  const reject = document.createElement('button');
  reject.type = 'button';
  reject.textContent = 'Reject import';
  dialog.append(heading, description, values, truncate, edit, reject);
  document.body.append(dialog);
  return new Promise((resolve) => {
    const cleanup = (): void => {
      if (dialog.open) dialog.close();
      dialog.remove();
    };
    truncate.addEventListener('click', () => {
      cleanup();
      resolve(truncateImportedRecord(record));
    });
    edit.addEventListener('click', () => {
      try {
        const selected = userEnteredList(values.value, category);
        if (selected.length > limit) throw new RangeError(`Enter no more than ${limit} entries.`);
        const normalized = normalizeImportedRecord(record, selected);
        cleanup();
        resolve(normalized);
      } catch (error) {
        description.textContent = error instanceof Error ? error.message : 'Invalid list data.';
      }
    });
    reject.addEventListener('click', () => {
      cleanup();
      resolve(null);
    }, { once: true });
    dialog.addEventListener('cancel', () => {
      cleanup();
      resolve(null);
    }, { once: true });
    dialog.showModal();
  });
}

async function resolveOversizedNotes(events: readonly MidiNoteEvent[]): Promise<MidiNoteEvent[] | null> {
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog';
  dialog.dataset.layout = 'padded';
  const heading = document.createElement('h2');
  heading.textContent = 'Arpeggiator MIDI file exceeds its limit';
  const description = document.createElement('p');
  description.textContent = `This file contains ${events.length} notes. The device stores at most 16. Use the first 16, edit the notes, or reject this import. Enter MIDI note numbers 21–108.`;
  const values = document.createElement('textarea');
  values.setAttribute('aria-label', 'Arpeggiator MIDI note numbers');
  values.rows = 4;
  values.cols = 60;
  values.value = events.map(event => event.note).join(', ');
  const truncate = document.createElement('button');
  truncate.type = 'button';
  truncate.textContent = 'Use first 16';
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.textContent = 'Edit and use';
  const reject = document.createElement('button');
  reject.type = 'button';
  reject.textContent = 'Reject import';
  dialog.append(heading, description, values, truncate, edit, reject);
  document.body.append(dialog);
  return new Promise((resolve) => {
    const cleanup = (): void => {
      if (dialog.open) dialog.close();
      dialog.remove();
    };
    truncate.addEventListener('click', () => {
      cleanup();
      resolve(events.slice(0, 16));
    }, { once: true });
    edit.addEventListener('click', () => {
      try {
        const notes = userEnteredList(values.value, 'arp-list');
        if (notes.length > 16 || notes.some(note => note < 21 || note > 108)) {
          throw new RangeError('Enter up to 16 notes from 21 to 108.');
        }
        cleanup();
        resolve(notes.map((note, index) => ({ note, velocity: events[index]?.velocity ?? 100 })));
      } catch (error) {
        description.textContent = error instanceof Error ? error.message : 'Invalid note list.';
      }
    });
    reject.addEventListener('click', () => {
      cleanup();
      resolve(null);
    }, { once: true });
    dialog.addEventListener('cancel', () => {
      cleanup();
      resolve(null);
    }, { once: true });
    dialog.showModal();
  });
}

/** Import module: one drop zone for full images, records and arp MIDI files. */
export function createImportPanel(controller: CaptureController, clearDrafts: () => void = () => {}): HTMLElement {
  const restore = createBackupPage(controller, clearDrafts);

  const importInput = h('input', {
    type: 'file', accept: '.syx,.mid,.bin,.json', class: 'visually-hidden', id: 'import-file',
    'aria-label': 'Import file',
  });
  const dropTitle = h('strong', {}, 'Drop a file here, or click to choose');
  const dropHint = h('span', { class: 'hint' }, 'Full images (.syx, .bin, .json), records (.syx) and arp notes (.mid) are detected automatically.');
  const drop = h('label', { class: 'dropzone', for: 'import-file' }, importInput, dropTitle, dropHint);
  const importStatus = h('p', { class: 'message', role: 'status' });

  const destinationMode = h('select', { class: 'select', 'aria-label': 'Import destination mode' },
    option('recommended', 'Recommend empty destinations'),
    option('source', 'Keep original record numbers'),
    option('individual', 'Choose each destination below'));
  const destinationModeLabel = h('label', { class: 'labelled' }, 'Destinations', destinationMode);
  const mappingBody = h('tbody');
  const mappingTable = h('div', { class: 'browser-scroll record-scroll' },
    h('table', { class: 'browser-table record-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'From file'), h('th', {}, 'To'), h('th', {}, 'Slot now'))),
      mappingBody));
  const mapping = h('div', { class: 'field-group' }, destinationModeLabel, mappingTable);

  const midiBank = h('select', { class: 'select', 'aria-label': 'Arpeggiator destination bank' },
    option('main', 'Main'), option('aux', 'Aux'));
  const midiNumber = h('select', { class: 'select', 'aria-label': 'Arpeggiator destination number' });
  addNumberOptions(midiNumber, 90, 99);
  const midiDestination = h('div', { class: 'row' },
    h('label', { class: 'labelled' }, 'Destination bank', midiBank),
    h('label', { class: 'labelled' }, 'List number', midiNumber));

  const status = h('p', { class: 'message', role: 'status' });
  const prepareButton = button('Apply import', () => onApply(), 'primary');
  const apply = h('div', { class: 'row' }, prepareButton);

  let pendingRecords: TransferRecord[] | null = null;
  let pendingMidiNotes: MidiNoteEvent[] | null = null;
  let pendingName = '';
  let pendingDestinations = new Map<string, TransferDestination>();
  let previousRaw = controller.snapshot.raw;

  const canMap = (): boolean => {
    const snapshot = controller.snapshot;
    return snapshot.raw !== null && (snapshot.workspaceMode === 'offline' ||
      (snapshot.rawCurrent && snapshot.transportState === 'ready'));
  };

  function destinationRow(record: TransferRecord, initial: TransferDestination): HTMLTableRowElement {
    let destBank: HTMLSelectElement | undefined;
    const label = destinationLabel(record);
    const cell = h('td');
    const state = h('td');
    if (record.category === 'instrument' || record.category === 'midi-list' || record.category === 'arp-list') {
      destBank = h('select', { class: 'select', 'aria-label': `Destination bank for ${label}` },
        option('main', 'Main'), option('aux', 'Aux'));
      destBank.value = initial.bank ?? record.bank ?? 'main';
      cell.append(destBank, ' ');
    }
    const destNumber = h('select', { class: 'select', 'aria-label': `Destination number for ${label}` });
    const isSetup = record.category === 'setup';
    const isInstrument = record.category === 'instrument';
    addNumberOptions(destNumber, isSetup || isInstrument ? 1 : 90, isSetup ? 99 : isInstrument ? 89 : 99);
    destNumber.value = String(initial.number);
    cell.append(destNumber);
    const save = (): void => {
      const number = Number(destNumber.value);
      const bank = destBank?.value as Bank | undefined;
      pendingDestinations.set(record.id, { number, ...(bank ? { bank } : {}) });
      const raw = controller.snapshot.raw;
      if (!raw || (!isSetup && !isInstrument)) {
        state.textContent = 'Replaced';
        return;
      }
      const memory = decodeDeviceMemory(raw);
      const empty = isSetup ? emptySetupDestinations(memory) : emptyInstrumentDestinations(memory, bank ?? 'main');
      state.textContent = empty.includes(number) ? (isSetup ? 'Empty' : 'Unassigned') : 'In use';
    };
    destNumber.addEventListener('change', save);
    destBank?.addEventListener('change', save);
    save();
    return h('tr', {}, h('td', {}, label), cell, state);
  }

  function renderMappings(records: readonly TransferRecord[]): void {
    mappingBody.replaceChildren();
    pendingDestinations = new Map();
    const raw = controller.snapshot.raw;
    mapping.hidden = !raw || !records.some(record => record.category !== 'master');
    if (!raw) return;
    const memory = decodeDeviceMemory(raw);
    const reserved = new Set<string>();
    for (const record of records) {
      if (record.category === 'master') continue;
      const target = destinationMode.value === 'source'
        ? { number: record.number, bank: record.bank }
        : recommendedDestination(memory, record, reserved);
      const key = `${record.category}:${target.bank ?? ''}:${target.number}`;
      if (record.category === 'setup' || record.category === 'instrument') reserved.add(key);
      mappingBody.append(destinationRow(record, target));
    }
  }

  function reset(): void {
    pendingRecords = null;
    pendingMidiNotes = null;
    mapping.hidden = true;
    midiDestination.hidden = true;
    apply.hidden = true;
    status.textContent = '';
  }

  function syncApply(): void {
    const snapshot = controller.snapshot;
    apply.hidden = pendingRecords === null && pendingMidiNotes === null;
    prepareButton.textContent = snapshot.workspaceMode === 'offline'
      ? 'Apply import to offline image'
      : 'Prepare import for guarded restore';
    prepareButton.disabled = snapshot.busy || !canMap() || apply.hidden;
  }

  async function load(file: File): Promise<void> {
    if (controller.snapshot.busy) {
      importStatus.textContent = 'Another operation is in progress.';
      return;
    }
    reset();
    setMessage(importStatus, '');
    controller.clearRestoreTarget();
    dropTitle.textContent = file.name;
    dropHint.textContent = 'Drop another file or click to replace.';
    const lower = file.name.toLowerCase();
    const fullImage = (image: Uint8Array): void => {
      if (!controller.importImage(image, file.name)) throw new Error('Another operation is in progress.');
      importStatus.textContent = '✓ Full device image detected. Choose a write destination below.';
    };
    try {
      if (lower.endsWith('.json')) {
        fullImage(decodeBackupFile('json', await file.text()));
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (lower.endsWith('.bin')) {
        fullImage(decodeBackupFile('bin', bytes));
        return;
      }
      if (lower.endsWith('.mid')) {
        let notes = parseArpMidi(bytes);
        if (notes.length > 16) {
          const resolved = await resolveOversizedNotes(notes);
          if (!resolved) {
            importStatus.textContent = 'Import rejected.';
            return;
          }
          notes = resolved;
        }
        if (notes.some(note => note.note < 21 || note.note > 108)) {
          throw new RangeError('Arpeggiator MIDI notes must be 21–108.');
        }
        pendingMidiNotes = notes;
        pendingName = file.name;
        midiBank.value = 'main';
        midiNumber.value = '90';
        midiDestination.hidden = false;
        syncApply();
        importStatus.textContent = canMap()
          ? `${notes.length} Arpeggiator MIDI note${notes.length === 1 ? '' : 's'} ready to map.`
          : 'Connect and read the current device memory, or open an offline image, before mapping an Arpeggiator MIDI import.';
        return;
      }
      const parsed = parseSysexTransfer(bytes);
      if (parsed.kind === 'full-memory') {
        fullImage(parsed.image);
        return;
      }
      if (!parsed.records.length) throw new RangeError('The SysEx file contains no records.');
      const records: TransferRecord[] = [];
      for (let record of parsed.records) {
        if (recordNeedsValidation(record)) {
          const normalized = await resolveOversizedRecord(record);
          if (!normalized) {
            importStatus.textContent = 'Import rejected.';
            return;
          }
          record = normalized;
        }
        records.push(record);
      }
      pendingRecords = records;
      pendingName = file.name;
      renderMappings(records);
      syncApply();
      const plural = records.length === 1 ? '' : 's';
      importStatus.textContent = !canMap()
        ? 'Connect and read the current device memory, or open an offline image, before mapping record imports.'
        : controller.snapshot.workspaceMode === 'offline'
          ? `${records.length} record${plural} ready. Review each destination before applying to the offline image.`
          : `${records.length} record${plural} ready. Review each destination before preparing the guarded restore.`;
    } catch (error) {
      setMessage(importStatus, error instanceof Error ? error.message : 'Could not read the import file.', 'danger');
    }
  }

  function onApply(): void {
    const snapshot = controller.snapshot;
    const offline = snapshot.workspaceMode === 'offline';
    if (!snapshot.raw || !canMap()) {
      status.textContent = 'Connect and read current device memory, or open an offline image, before preparing a record import.';
      return;
    }
    try {
      let image: Uint8Array;
      let historyLabel: string;
      if (pendingMidiNotes) {
        const destinationBank = midiBank.value as Bank;
        const destinationNumber = Number(midiNumber.value);
        image = mergeArpMidiNotes(snapshot.raw, destinationBank, destinationNumber, pendingMidiNotes);
        historyLabel = `List | Arp ${destinationBank === 'aux' ? 'Aux' : 'Main'} ${destinationNumber}`;
      } else if (pendingRecords) {
        const destinations = new Map(pendingDestinations);
        image = mergeImportedRecords(snapshot.raw, pendingRecords, destinations);
        historyLabel = offlineImportHistoryLabel(pendingRecords, destinations, snapshot.raw, image);
      } else {
        throw new RangeError('Choose an import file first.');
      }
      const modified = pendingRecords?.length ?? 1;
      const plural = modified === 1 ? '' : 's';
      const question = offline
        ? `Apply ${modified} imported record${plural} to the offline image? Existing destination records may be replaced. No device write will occur.`
        : `Prepare ${modified} imported record${plural} in the saved image? Existing destination records may be replaced. No device write occurs until you complete the write steps that appear below.`;
      if (!window.confirm(question)) return;
      if (offline) {
        if (!controller.applyOfflineImage(image, historyLabel)) throw new Error('Could not update the offline image.');
        status.textContent = 'Imported records applied to the offline image. Export it to keep the changes.';
      } else {
        const name = sanitizeExportName(pendingName, 'imported-records');
        if (!controller.importImage(image, name)) throw new Error('Another operation is in progress.');
        reset();
        status.textContent = 'Validated import image prepared. Save a fresh backup and confirm the write below.';
      }
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not prepare the import.';
    }
  }

  importInput.addEventListener('change', () => {
    const file = importInput.files?.[0];
    // Reset the value so choosing the same file again re-reads it.
    if (file) void load(file).finally(() => { importInput.value = ''; });
  });
  drop.addEventListener('dragover', (event) => {
    event.preventDefault();
    drop.dataset.drag = 'over';
  });
  drop.addEventListener('dragleave', () => { delete drop.dataset.drag; });
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    delete drop.dataset.drag;
    const file = event.dataTransfer?.files[0];
    if (file) void load(file);
  });
  destinationMode.addEventListener('change', () => {
    if (pendingRecords) renderMappings(pendingRecords);
  });

  controller.onChange((snapshot) => {
    if (pendingRecords && snapshot.raw !== previousRaw) renderMappings(pendingRecords);
    previousRaw = snapshot.raw;
    importInput.disabled = snapshot.busy;
    syncApply();
  });
  reset();
  syncApply();
  return h('div', { class: 'field-group import-panel' },
    drop, importStatus, mapping, midiDestination, apply, status, restore);
}
