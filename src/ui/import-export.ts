import { decodeDeviceMemory } from '../codec/memory';
import type { Bank } from '../model/models';
import { INSTRUMENT_DESCRIPTORS } from '../schema/instrument-b';
import { MASTER_DESCRIPTORS } from '../schema/master-list';
import { SETUP_DESCRIPTORS } from '../schema/setup';
import { changedParameterLabels, parameterHistoryLabel } from './history-labels';
import {
  exportArpMidi,
  exportFullMemory,
  exportRecordSysex,
  mergeArpMidiNotes,
  mergeImportedRecords,
  normalizeImportedRecord,
  parseArpMidi,
  parseSysexTransfer,
  recordNeedsValidation,
  recommendedDestination,
  sanitizeExportName,
  truncateImportedRecord,
  type MidiNoteEvent,
  type TransferCategory,
  type TransferDestination,
  type TransferRecord,
} from '../import-export';
import type { CaptureSnapshot } from './diagnostics/capture/controller';

export interface ImportExportController {
  readonly snapshot: CaptureSnapshot;
  onChange(callback: (snapshot: CaptureSnapshot) => void): () => void;
  importImage(image: Uint8Array, name: string): boolean;
  applyOfflineImage(image: Uint8Array, label?: string): boolean;
}

type ExportKind = 'full-memory' | TransferCategory;

const CATEGORY_LABEL: Record<TransferCategory, string> = {
  master: 'Master parameters',
  setup: 'Setup',
  instrument: 'Instrument',
  'midi-list': 'MIDI List',
  'arp-list': 'Arpeggiator Note List',
};

function option(value: string, text: string): HTMLOptionElement {
  const node = document.createElement('option');
  node.value = value;
  node.textContent = text;
  return node;
}

function labeledControl(text: string, control: HTMLElement): HTMLLabelElement {
  const label = document.createElement('label');
  label.append(document.createTextNode(`${text} `), control);
  return label;
}

function addNumberOptions(select: HTMLSelectElement, min: number, max: number): void {
  select.replaceChildren();
  for (let number = min; number <= max; number++) {
    select.append(option(String(number), String(number)));
  }
}

function selectedNumbers(select: HTMLSelectElement): number[] {
  return Array.from(select.selectedOptions, item => Number(item.value));
}

function defaultExportName(kind: ExportKind, number: number | null, bank: Bank): string {
  if (kind === 'full-memory') return 'midiboard-memory';
  if (kind === 'master') return 'midiboard-master';
  return `${bank}-${kind.replace('-list', '')}-${number ?? 'records'}`;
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

export function createImportExportPage(
  controller: ImportExportController,
  onPrepared: () => void,
): HTMLElement {
  const section = document.createElement('section');
  section.className = 'legacy';
  const title = document.createElement('h1');
  title.textContent = 'Import / export';
  const intro = document.createElement('p');
  intro.textContent = 'Export full memory or individual records as SysEx files. Import records into an open offline image, or prepare them for the guarded device-restore flow.';

  const exportKind = document.createElement('select');
  exportKind.setAttribute('aria-label', 'Export type');
  exportKind.append(option('full-memory', 'Full memory'));
  for (const [value, label] of Object.entries(CATEGORY_LABEL)) exportKind.append(option(value, label));
  const bank = document.createElement('select');
  bank.setAttribute('aria-label', 'Record bank');
  bank.append(option('main', 'Main'), option('aux', 'Aux'));
  const number = document.createElement('select');
  number.setAttribute('aria-label', 'Record number');
  number.multiple = true;
  number.size = 6;
  const format = document.createElement('select');
  format.setAttribute('aria-label', 'Export file format');
  const includeInstruments = document.createElement('input');
  includeInstruments.type = 'checkbox';
  includeInstruments.id = 'export-setup-instruments';
  const includeInstrumentsLabel = document.createElement('label');
  includeInstrumentsLabel.htmlFor = includeInstruments.id;
  includeInstrumentsLabel.textContent = 'Include assigned Instruments with exported Setups';
  const exportName = document.createElement('input');
  exportName.type = 'text';
  exportName.setAttribute('aria-label', 'Export filename');
  const exportButton = document.createElement('button');
  exportButton.type = 'button';
  exportButton.textContent = 'Export';

  const importInput = document.createElement('input');
  importInput.type = 'file';
  importInput.accept = '.syx,.mid';
  importInput.setAttribute('aria-label', 'Import SysEx or MIDI file');
  const importStatus = document.createElement('p');
  importStatus.setAttribute('role', 'status');
  const mapping = document.createElement('div');
  const destinationMode = document.createElement('select');
  destinationMode.setAttribute('aria-label', 'Import destination mode');
  destinationMode.append(
    option('recommended', 'Recommend empty destinations'),
    option('source', 'Keep original record numbers'),
    option('individual', 'Choose each destination below'),
  );
  const midiDestination = document.createElement('div');
  const midiBank = document.createElement('select');
  midiBank.setAttribute('aria-label', 'Arpeggiator destination bank');
  midiBank.append(option('main', 'Main'), option('aux', 'Aux'));
  const midiNumber = document.createElement('select');
  midiNumber.setAttribute('aria-label', 'Arpeggiator destination number');
  addNumberOptions(midiNumber, 90, 99);
  const midiBankLabel = document.createElement('label');
  midiBankLabel.textContent = 'Destination bank ';
  midiBankLabel.append(midiBank);
  const midiNumberLabel = document.createElement('label');
  midiNumberLabel.textContent = ' list number ';
  midiNumberLabel.append(midiNumber);
  midiDestination.append(midiBankLabel, midiNumberLabel);
  midiDestination.hidden = true;
  const prepareButton = document.createElement('button');
  prepareButton.type = 'button';
  prepareButton.textContent = 'Prepare import for guarded restore';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  let pendingRecords: TransferRecord[] | null = null;
  let pendingMidiNotes: MidiNoteEvent[] | null = null;
  let pendingName = '';
  let pendingDestinations = new Map<string, TransferDestination>();
  let previousRaw = controller.snapshot.raw;
  const importFileLabel = labeledControl('Import SysEx or MIDI file', importInput);
  const exportNameLabel = labeledControl('Filename', exportName);
  const exportKindLabel = labeledControl('Export type', exportKind);
  const bankLabel = labeledControl('Bank', bank);
  const numberLabel = labeledControl('Record number(s)', number);
  const formatLabel = labeledControl('File format', format);
  const destinationModeLabel = labeledControl('Destination mode', destinationMode);

  function renderNumberPicker(kind: ExportKind): void {
    number.replaceChildren();
    number.hidden = kind === 'full-memory' || kind === 'master';
    bank.hidden = kind === 'full-memory' || kind === 'master' || kind === 'setup';
    bankLabel.hidden = bank.hidden;
    numberLabel.hidden = number.hidden;
    includeInstrumentsLabel.hidden = kind !== 'setup';
    includeInstruments.hidden = kind !== 'setup';
    format.replaceChildren();
    if (kind === 'full-memory') {
      format.append(option('syx', '.syx SysEx dump'), option('bin', '.bin raw image'), option('json', '.json backup'));
    } else if (kind === 'arp-list') {
      format.append(option('mid', '.mid MIDI file'), option('syx', '.syx SysEx record'));
    } else {
      format.append(option('syx', '.syx SysEx records'));
    }
    if (kind === 'setup' || kind === 'full-memory' || kind === 'master') {
      addNumberOptions(number, kind === 'setup' ? 1 : 1, kind === 'setup' ? 99 : 1);
    } else if (kind === 'instrument') {
      addNumberOptions(number, 1, 89);
    } else {
      addNumberOptions(number, 90, 99);
    }
    if (kind !== 'full-memory' && kind !== 'master') {
      number.multiple = true;
      number.size = number.multiple ? 6 : 1;
      if (kind === 'setup' || number.multiple) number.options[0].selected = true;
    }
    const one = kind === 'setup' || kind === 'master' || kind === 'full-memory';
    exportName.value = defaultExportName(kind, one ? (kind === 'setup' ? Number(number.value) : null) : null, bank.value as Bank);
    if (kind === 'master') exportName.value = 'midiboard-master';
  }

  function destinationSelect(record: TransferRecord, initial: TransferDestination): HTMLElement {
    const row = document.createElement('p');
    const label = document.createElement('label');
    label.textContent = `${destinationLabel(record)} → `;
    let destBank: HTMLSelectElement | undefined;
    if (record.category === 'instrument' || record.category === 'midi-list' || record.category === 'arp-list') {
      destBank = document.createElement('select');
      destBank.setAttribute('aria-label', `Destination bank for ${destinationLabel(record)}`);
      destBank.append(option('main', 'Main'), option('aux', 'Aux'));
      destBank.value = initial.bank ?? record.bank ?? 'main';
      label.append(destBank, document.createTextNode(' '));
    }
    const destNumber = document.createElement('select');
    destNumber.setAttribute('aria-label', `Destination number for ${destinationLabel(record)}`);
    const isSetup = record.category === 'setup';
    const isInstrument = record.category === 'instrument';
    addNumberOptions(destNumber, isSetup ? 1 : isInstrument ? 1 : 90, isSetup ? 99 : isInstrument ? 89 : 99);
    destNumber.value = String(initial.number);
    label.append(destNumber);
    const save = (): void => {
      pendingDestinations.set(record.id, {
        number: Number(destNumber.value),
        ...(destBank ? { bank: destBank.value as Bank } : {}),
      });
    };
    destNumber.addEventListener('change', save);
    destBank?.addEventListener('change', save);
    save();
    row.append(label);
    return row;
  }

  function renderMappings(records: readonly TransferRecord[]): void {
    mapping.replaceChildren();
    midiDestination.hidden = true;
    const hasMappableRecords = records.some(record => record.category !== 'master');
    destinationModeLabel.hidden = !hasMappableRecords;
    pendingDestinations = new Map();
    const memory = controller.snapshot.raw ? decodeDeviceMemory(controller.snapshot.raw) : null;
    if (!memory) return;
    const reserved = new Set<string>();
    for (const record of records) {
      if (record.category === 'master') continue;
      const target = destinationMode.value === 'source'
        ? { number: record.number, bank: record.bank }
        : recommendedDestination(memory, record, reserved);
      const key = `${record.category}:${target.bank ?? ''}:${target.number}`;
      if (record.category === 'setup' || record.category === 'instrument') reserved.add(key);
      mapping.append(destinationSelect(record, target));
    }
    if (hasMappableRecords) mapping.prepend(destinationModeLabel);
    if (pendingMidiNotes) {
      midiDestination.hidden = false;
      midiBank.value = 'main';
      midiNumber.value = '90';
    }
  }

  function currentRecordsDestinations(): Map<string, TransferDestination> {
    return new Map(pendingDestinations);
  }

  exportKind.addEventListener('change', () => renderNumberPicker(exportKind.value as ExportKind));
  bank.addEventListener('change', () => renderNumberPicker(exportKind.value as ExportKind));
  number.addEventListener('change', () => {
    if (!number.multiple) exportName.value = defaultExportName(exportKind.value as ExportKind, Number(number.value), bank.value as Bank);
  });
  destinationMode.addEventListener('change', () => {
    if (pendingRecords) renderMappings(pendingRecords);
  });
  exportButton.addEventListener('click', () => {
    const snapshot = controller.snapshot;
    if (!snapshot.raw) {
      status.textContent = 'Read the device or open an image before exporting records.';
      return;
    }
    try {
      const kind = exportKind.value as ExportKind;
      let file: { name: string; mime: string; data: Uint8Array | string };
      const exportUnitId = snapshot.workspaceMode === 'offline'
        ? decodeDeviceMemory(snapshot.raw).master.params.MP2
        : snapshot.unitId ?? 0;
      if (kind === 'full-memory') {
        file = exportFullMemory(snapshot.raw, format.value as 'syx' | 'bin' | 'json', exportName.value, exportUnitId);
      } else if (kind === 'arp-list' && format.value === 'mid') {
        const chosen = selectedNumbers(number);
        if (chosen.length !== 1) throw new RangeError('Choose exactly one Arpeggiator Note List for MIDI export.');
        const memory = decodeDeviceMemory(snapshot.raw);
        const list = memory.lists.find(candidate =>
          candidate.bank === bank.value && candidate.number === chosen[0]);
        if (!list || list.kind !== 'arp') throw new RangeError('The selected slot is not an Arpeggiator Note List.');
        file = exportArpMidi(list, exportName.value);
      } else {
        const chosen = kind === 'master' ? [1] : selectedNumbers(number);
        if (kind !== 'master' && chosen.length === 0) throw new RangeError('Choose at least one record to export.');
        if (kind === 'midi-list' || kind === 'arp-list') {
          const memory = decodeDeviceMemory(snapshot.raw);
          const expected = kind === 'arp-list' ? 'arp' : 'midi';
          if (chosen.some(recordNumber => memory.lists.find(candidate =>
            candidate.bank === bank.value && candidate.number === recordNumber)?.kind !== expected)) {
            throw new RangeError(`Select only ${kind === 'arp-list' ? 'Arpeggiator Note Lists' : 'MIDI Lists'}.`);
          }
        }
        const selected: Array<{ category: TransferCategory; bank?: Bank; number: number }> =
          chosen.map(recordNumber => ({ category: kind as TransferCategory, bank: bank.hidden ? undefined : bank.value as Bank, number: recordNumber }));
        if (kind === 'setup' && includeInstruments.checked) {
          const memory = decodeDeviceMemory(snapshot.raw);
          const related = new Map<string, { category: TransferCategory; bank: Bank; number: number }>();
          for (const setupNumber of chosen) {
            const setup = memory.setups.find(candidate => candidate.number === setupNumber);
            for (const item of setup?.items ?? []) {
              if (item?.kind !== 'instrument') continue;
              related.set(`${item.bank}:${item.number}`, { category: 'instrument', bank: item.bank, number: item.number });
            }
          }
          selected.push(...related.values());
          selected.sort((left, right) => left.category === 'instrument' && right.category === 'setup' ? -1 :
            left.category === 'setup' && right.category === 'instrument' ? 1 : 0);
        }
        file = exportRecordSysex(snapshot.raw, selected, exportName.value, exportUnitId);
      }
      triggerDownload(file);
      status.textContent = `Exported ${file.name}.`;
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not export the selected data.';
    }
  });

  importInput.addEventListener('change', () => {
    pendingRecords = null;
    pendingMidiNotes = null;
    mapping.replaceChildren();
    midiDestination.hidden = true;
    prepareButton.disabled = true;
    void (async () => {
      const file = importInput.files?.[0];
      if (!file) return;
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (file.name.toLowerCase().endsWith('.mid')) {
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
          if (controller.snapshot.raw) renderMappings([]);
          midiDestination.hidden = false;
          const current = controller.snapshot.workspaceMode === 'offline' ||
            (controller.snapshot.rawCurrent && controller.snapshot.transportState === 'ready');
          prepareButton.disabled = !current;
          importStatus.textContent = current
            ? `${notes.length} Arpeggiator MIDI note${notes.length === 1 ? '' : 's'} ready to map.`
            : 'Connect and read the current device memory, or open an offline image, before mapping an Arpeggiator MIDI import.';
          return;
        }
        const parsed = parseSysexTransfer(bytes);
        if (parsed.kind === 'full-memory') {
          if (!controller.importImage(parsed.image, file.name)) throw new Error('Another operation is in progress.');
          importStatus.textContent = `Full memory image ${file.name} is ready. Review it under Full device backup and restore above.`;
          onPrepared();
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
        if (controller.snapshot.workspaceMode !== 'offline' &&
            (!controller.snapshot.rawCurrent || controller.snapshot.transportState !== 'ready')) {
          importStatus.textContent = 'Connect and read the current device memory, or open an offline image, before mapping record imports.';
          prepareButton.disabled = true;
          return;
        }
        prepareButton.disabled = false;
        importStatus.textContent = controller.snapshot.workspaceMode === 'offline'
          ? `${records.length} record${records.length === 1 ? '' : 's'} ready. Review each destination before applying to the offline image.`
          : `${records.length} record${records.length === 1 ? '' : 's'} ready. Review each destination before preparing the guarded restore.`;
      } catch (error) {
        importStatus.textContent = error instanceof Error ? error.message : 'Could not read the import file.';
      }
    })();
  });

  prepareButton.addEventListener('click', () => {
    const snapshot = controller.snapshot;
    const offline = snapshot.workspaceMode === 'offline';
    if (!snapshot.raw || (!offline && (!snapshot.rawCurrent || snapshot.transportState !== 'ready'))) {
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
        const destinations = currentRecordsDestinations();
        image = mergeImportedRecords(snapshot.raw, pendingRecords, destinations);
        historyLabel = offlineImportHistoryLabel(pendingRecords, destinations, snapshot.raw, image);
      } else {
        throw new RangeError('Choose an import file first.');
      }
      const modified = pendingRecords?.length ?? 1;
      const question = offline
        ? `Apply ${modified} imported record${modified === 1 ? '' : 's'} to the offline image? Existing destination records may be replaced. No device write will occur.`
        : `Prepare ${modified} imported record${modified === 1 ? '' : 's'} in the saved image? Existing destination records may be replaced. No device write occurs until you continue through Full device backup and restore.`;
      if (!window.confirm(question)) return;
      if (offline) {
        if (!controller.applyOfflineImage(image, historyLabel)) throw new Error('Could not update the offline image.');
        status.textContent = 'Imported records applied to the offline image. Export it to keep the changes.';
      } else {
        const name = sanitizeExportName(pendingName, 'imported-records');
        if (!controller.importImage(image, name)) throw new Error('Another operation is in progress.');
        status.textContent = 'Validated import image prepared. Continue under Full device backup and restore to save a fresh backup and confirm the guarded restore.';
        onPrepared();
      }
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not prepare the import.';
    }
  });

  const updateControls = (snapshot: CaptureSnapshot): void => {
    if (pendingRecords && snapshot.raw && snapshot.raw !== previousRaw) {
      renderMappings(pendingRecords);
    }
    previousRaw = snapshot.raw;
    exportButton.disabled = snapshot.raw === null || snapshot.busy;
    prepareButton.textContent = snapshot.workspaceMode === 'offline'
      ? 'Apply import to offline image'
      : 'Prepare import for guarded restore';
    prepareButton.disabled = !snapshot.raw ||
      (snapshot.workspaceMode !== 'offline' && (!snapshot.rawCurrent || snapshot.transportState !== 'ready')) ||
      (pendingRecords === null && pendingMidiNotes === null);
  };
  controller.onChange(updateControls);

  renderNumberPicker('full-memory');
  const heading = (label: string): HTMLHeadingElement => {
    const node = document.createElement('h3');
    node.textContent = label;
    return node;
  };
  section.append(
    intro,
    heading('Export records'),
    exportKindLabel, bankLabel, numberLabel, formatLabel, includeInstruments, includeInstrumentsLabel,
    exportNameLabel, exportButton,
    heading('Import records'),
    importFileLabel, importStatus, mapping, midiDestination, prepareButton, status,
  );
  for (const node of section.querySelectorAll('button')) node.className = 'button';
  updateControls(controller.snapshot);
  return section;
}

function triggerDownload(file: { name: string; mime: string; data: Uint8Array | string }): void {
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
