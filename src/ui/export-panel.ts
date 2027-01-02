// Export module: full backup, or a checklist of records (any mix) in one file.
import { decodeDeviceMemory } from '../codec/memory';
import type { Bank, DeviceMemory } from '../model/models';
import {
  exportArpMidi,
  exportFullMemory,
  exportRecordSysex,
  type TransferCategory,
} from '../import-export';
import { button, h, segmented, selectBox, setChoices } from './components/dom';
import type { CaptureSnapshot } from './diagnostics/capture/controller';
import { downloadFile } from './download';

export interface ExportController {
  readonly snapshot: CaptureSnapshot;
  onChange(callback: (snapshot: CaptureSnapshot) => void): () => void;
}

interface Row {
  readonly key: string;
  readonly category: TransferCategory;
  readonly bank?: Bank;
  readonly number: number;
  readonly name: string;
  readonly type: string;
}

const bankName = (bank?: Bank): string => bank === 'aux' ? 'Aux' : bank === 'main' ? 'Main' : '—';

function recordRows(memory: DeviceMemory): Row[] {
  const row = (category: TransferCategory, number: number, name: string, type: string, bank?: Bank): Row =>
    ({ key: `${category}:${bank ?? ''}:${number}`, category, number, name, type, bank });
  return [
    row('master', 1, 'Master parameters', 'Master'),
    ...memory.setups.map(s => row('setup', s.number, `Setup ${s.number}`, 'Setup')),
    ...memory.instruments.map(i => row('instrument', i.number, `Instrument ${i.number}`, 'Instrument', i.bank)),
    ...memory.lists.map(l => l.kind === 'arp'
      ? row('arp-list', l.number, `List ${l.number}`, 'Arp notes', l.bank)
      : row('midi-list', l.number, `List ${l.number}`, 'MIDI list', l.bank)),
  ];
}

export function createExportPanel(controller: ExportController): HTMLElement {
  const selected = new Set<string>();
  let rows: Row[] = [];
  let lastRaw: Uint8Array | null | undefined;
  let nameEdited = false;

  const mode = segmented('export-mode', 'What to export', [
    { value: 'full', label: 'Full backup' },
    { value: 'records', label: 'Records' },
  ], () => sync(true));
  const filter = segmented('export-filter', 'Record type shown', [
    { value: 'all', label: 'All' },
    { value: 'setup', label: 'Setups' },
    { value: 'instrument', label: 'Instruments' },
    { value: 'midi-list', label: 'MIDI lists' },
    { value: 'arp-list', label: 'Arp lists' },
  ], () => renderRows());

  const tbody = h('tbody');
  const table = h('table', { class: 'browser-table record-table' },
    h('thead', {}, h('tr', {},
      h('th', {}, h('span', { class: 'visually-hidden' }, 'Selected')),
      h('th', {}, 'Record'), h('th', {}, 'Bank'), h('th', {}, 'Type'))),
    tbody);
  const scroller = h('div', { class: 'browser-scroll record-scroll' }, table);
  const count = h('span', { class: 'hint', id: 'export-count' });
  const clear = button('Clear selection', () => {
    selected.clear();
    renderRows();
    sync(true);
  });

  const format = selectBox('Export file format', [], () => sync(false));
  const include = h('input', { type: 'checkbox', id: 'export-setup-instruments' });
  const includeLabel = h('label', { class: 'check' }, include, 'Include assigned Instruments with exported Setups');
  const name = h('input', { type: 'text', class: 'input', 'aria-label': 'Export filename' });
  name.addEventListener('input', () => { nameEdited = name.value.trim() !== ''; });
  const exportButton = button('Download backup', () => onExport(), 'primary');
  const status = h('p', { class: 'message', role: 'status' });

  const records = h('div', { class: 'field-group' },
    filter.element, scroller, h('div', { class: 'row' }, count, clear));
  const element = h('div', { class: 'field-group export-panel' },
    mode.element, records,
    h('label', { class: 'labelled' }, 'Format', format),
    includeLabel,
    h('label', { class: 'labelled' }, 'Filename', name),
    h('div', { class: 'row' }, exportButton),
    status);

  const chosen = (): Row[] => rows.filter(row => selected.has(row.key));

  function renderRows(): void {
    const shown = rows.filter(row => filter.value === 'all' || row.category === filter.value);
    tbody.replaceChildren(...shown.map((row) => {
      const box = h('input', { type: 'checkbox', 'aria-label': `Select ${bankName(row.bank)} ${row.name}`.replace('— ', '') });
      box.dataset.key = row.key;
      box.checked = selected.has(row.key);
      box.addEventListener('change', () => {
        if (box.checked) selected.add(row.key);
        else selected.delete(row.key);
        sync(true);
      });
      return h('tr', {}, h('td', {}, box), h('td', {}, row.name), h('td', {}, bankName(row.bank)), h('td', {}, row.type));
    }));
    if (!rows.length) {
      tbody.append(h('tr', {}, h('td', { colspan: '4' }, 'Refresh from device, or open an image, to list records.')));
    }
  }

  function defaultName(picks: readonly Row[]): string {
    if (mode.value === 'full') return 'midiboard-memory';
    if (picks.length !== 1) return 'midiboard-records';
    const only = picks[0]!;
    if (only.category === 'master') return 'midiboard-master';
    return `${only.bank ?? 'midiboard'}-${only.category.replace('-list', '')}-${only.number}`;
  }

  function sync(selectionChanged: boolean): void {
    const snapshot = controller.snapshot;
    const full = mode.value === 'full';
    const picks = chosen();
    records.hidden = full;
    const midiAllowed = !full && picks.length === 1 && picks[0]!.category === 'arp-list';
    const formats = full
      ? [{ value: 'json', label: '.json backup' }, { value: 'syx', label: '.syx SysEx dump' }, { value: 'bin', label: '.bin raw image' }]
      : [{ value: 'syx', label: '.syx SysEx records' }, ...(midiAllowed ? [{ value: 'mid', label: '.mid MIDI file' }] : [])];
    const previous = format.dataset.mode === mode.value ? format.value : '';
    format.dataset.mode = mode.value;
    setChoices(format, formats);
    if (formats.some(choice => choice.value === previous)) format.value = previous;
    includeLabel.hidden = full || !picks.some(row => row.category === 'setup');
    if (selectionChanged && !nameEdited) name.value = defaultName(picks);
    count.textContent = `${picks.length} selected`;
    clear.disabled = picks.length === 0;
    exportButton.textContent = full ? 'Download backup' : `Export ${picks.length} record${picks.length === 1 ? '' : 's'}`;
    exportButton.disabled = snapshot.raw === null || snapshot.busy || (!full && picks.length === 0);
  }

  function onExport(): void {
    const snapshot = controller.snapshot;
    if (!snapshot.raw) {
      status.textContent = 'Read the device or open an image before exporting.';
      return;
    }
    try {
      const memory = decodeDeviceMemory(snapshot.raw);
      const unitId = snapshot.workspaceMode === 'offline' ? memory.master.params.MP2 : snapshot.unitId ?? 0;
      const picks = chosen();
      let file: { name: string; mime: string; data: Uint8Array | string };
      if (mode.value === 'full') {
        file = exportFullMemory(snapshot.raw, format.value as 'syx' | 'bin' | 'json', name.value, unitId);
      } else if (format.value === 'mid') {
        const pick = picks[0];
        const list = memory.lists.find(l => l.bank === pick?.bank && l.number === pick?.number);
        if (!list || list.kind !== 'arp') throw new RangeError('Choose exactly one Arpeggiator Note List for MIDI export.');
        file = exportArpMidi(list, name.value);
      } else {
        if (!picks.length) throw new RangeError('Choose at least one record to export.');
        const wanted = new Map(picks.map(p => [p.key, { category: p.category, bank: p.bank, number: p.number }]));
        if (include.checked) {
          for (const pick of picks.filter(p => p.category === 'setup')) {
            const setup = memory.setups.find(s => s.number === pick.number);
            for (const item of setup?.items ?? []) {
              if (item?.kind !== 'instrument') continue;
              wanted.set(`instrument:${item.bank}:${item.number}`,
                { category: 'instrument', bank: item.bank, number: item.number });
            }
          }
        }
        // Setups go last so the Instruments they refer to are written first.
        const ordered = [...wanted.values()].sort((a, b) =>
          Number(a.category === 'setup') - Number(b.category === 'setup'));
        file = exportRecordSysex(snapshot.raw, ordered, name.value, unitId);
      }
      downloadFile(file);
      status.textContent = `Exported ${file.name}.`;
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not export the selected data.';
    }
  }

  function update(snapshot: CaptureSnapshot): void {
    if (snapshot.raw !== lastRaw) {
      lastRaw = snapshot.raw;
      rows = snapshot.raw ? recordRows(decodeDeviceMemory(snapshot.raw)) : [];
      const known = new Set(rows.map(row => row.key));
      for (const key of selected) if (!known.has(key)) selected.delete(key);
      renderRows();
    }
    sync(false);
  }
  controller.onChange(update);
  name.value = 'midiboard-memory';
  update(controller.snapshot);
  return element;
}
