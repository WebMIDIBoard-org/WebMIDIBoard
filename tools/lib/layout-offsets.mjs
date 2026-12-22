// Indices are zero-based within the selected record kind.
const prefixes = {
  setup: 'Setups (',
  instrument: 'Instruments, main bank',
  instrumentAux: 'Instruments, auxiliary',
  list: 'MIDI lists, main bank',
  listAux: 'MIDI lists, auxiliary',
  arp: 'Arpeggiator note lists',
  arpAux: 'MIDI lists, auxiliary',
  master: 'Master param MP1',
};
const fieldKinds = { instrumentAux: 'instrument', listAux: 'list', arpAux: 'arp' };

export function recordRange(data, kind, index) {
  const prefix = prefixes[kind];
  const region = prefix && data.regions.find(r => r.id.startsWith(prefix));
  if (!region) throw new RangeError('Unknown record kind: ' + kind);
  const count = kind === 'master' ? data.regions.filter(r => r.id.startsWith('Master param ')).length : region.count;
  if (!Number.isInteger(index) || index < 0 || index >= count) throw new RangeError('Invalid record index');
  const start = region.baseOffset + index * region.stride;
  return { start, end: start + region.recordSize };
}

export function absoluteOffset(data, kind, index, fieldId) {
  const range = recordRange(data, kind, index);
  const field = data.fields.find(f => f.recordType === (fieldKinds[kind] ?? kind) && f.id === fieldId);
  if (!field || field.offset === null || field.size === null) throw new RangeError('Field has no stored offset: ' + fieldId);
  if (kind === 'master' && field.offset !== index) throw new RangeError('Field belongs to another master record');
  const offset = range.start + (kind === 'master' ? 0 : field.offset);
  if (offset < range.start || offset + field.size > range.end) throw new RangeError('Field exceeds record');
  return offset;
}
