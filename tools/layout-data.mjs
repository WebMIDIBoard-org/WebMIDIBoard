import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseTables, parseNumber, parseRange } from './lib/layout-tables.mjs';

const root = new URL('../', import.meta.url);
const path = 'docs/memory-layout.md';
const markdown = readFileSync(new URL(path, root), 'utf8');
const tables = parseTables(markdown).filter(t => /^(1|2)(\.|$)/.test(t.section ?? ''));
const source = {
  path,
  sha256: createHash('sha256').update(markdown).digest('hex'),
  firmwareCommit: markdown.match(/commit `?([a-f0-9]{7,40})`?/i)?.[1] ?? null,
};
const unparsed = [];
function number(cell) {
  return parseNumber(cell) ?? parseNumber(cell?.match(/^(\$[\da-f]+|0x[\da-f]+|\d+)(?:\s|,|$)/i)?.[1]);
}
const regionRows = tables.find(t => t.section === '1.2').rows;
const regions = regionRows.map(([name, start, absolute, size, evidence], index) => {
  const dimensions = name.match(/\((\d+) records of (\d+) bytes\)/);
  const bank = name.match(/\((\d+) setup numbers\)|\((\d+)\)$/) ?? (name.match(/^Bin bank (?:2|3)$/) ? regionRows[0][0].match(/\((\d+) setup numbers\)/) : null);
  const baseOffset = number(start);
  const next = regionRows.slice(index + 1).map(r => number(r[1])).find(n => n !== null);
  const span = next !== undefined && baseOffset !== null ? next - baseOffset : number(size);
  const recordSize = dimensions ? parseNumber(dimensions[2]) :
    bank ? span / parseNumber(bank[1] ?? bank[2]) : number(size);
  const count = dimensions ? parseNumber(dimensions[1]) : bank ? parseNumber(bank[1] ?? bank[2]) :
    recordSize ? 1 : null;
  return { id: name, baseOffset,
    absoluteStart: number(absolute), recordSize, count,
    stride: recordSize, bankRule: /bank|variant/i.test(name) ? name : null, evidence, section: '1.2' };
});
// Resolve the specialized arp variant from the list bank's documented start.
const arp = regions.find(r => r.id.startsWith('Arpeggiator'));
const list = regions.find(r => r.id.startsWith('MIDI lists, main'));
arp.baseOffset = list.baseOffset;
arp.absoluteStart = list.absoluteStart;
arp.recordSize = list.recordSize;
arp.stride = list.stride;
arp.count = list.count;

const layouts = tables.filter(t => t.section === '1.5');
function byteLocation(table, label, index = 0) {
  const row = table.rows.find(r => r[1]?.split(', ').includes(label) || r[1]?.replace(/ \(\d+\)$/, '') === label);
  if (!row) return null;
  const offset = parseNumber(row[0].match(/^\+\d+/)?.[0]);
  return offset === null ? null : offset + index;
}
// Each entry describes the firmware label and, for arrays, the element
// position in the documented field list.
const setup = [
  'SLOSPLT','SHISPLT',null,null,null,null,null,null,null,
  'SATKREL','SATKREL','STOUPRS','STOUPRS','SNSSRTG',
  null,null,null,null,null,'SREGLCM','SREGLCM','SREGLCM',
  'SNSAGAS','SNSAGAS','SNSSRTG','SATEMPO','SDURVEL','SDURVEL','SSHFLMT','SNSSRTG',
];
const instrument = [
  'IMCHAN','IPROG','ITRANSP','IMCHAN','ILWHLPD','ILWHLSD','ISLDRB','ISLDRA','IRWHLSD',
  'IVELWMD','IFXDVEL','IMONOPD','IVELWMD','ILWHLPD','IVELWMD','IRWHLPD',
  'ISLDRA','ISLDRB','IGASA','IGASB',
  'IBOFVAL','IBDEST','IBONVAL','IBOFVAL','IBOFVAL','IBDEST','IBONVAL','IBOFVAL',
  'IBOFVAL','IBDEST','IBONVAL','IBOFVAL','IBOFVAL','IBDEST','IBONVAL','IBOFVAL',
  'IRPDEST','IRPVONP','IRPVOFP','ILPDEST','ILPVONV','ILPVOFV','ILWHLSD','IRWHLSD',
  'ILPVOFV','IRPVOFP','IFXDVEL','IMONOPD',
];
function expandId(text) {
  const m = text.match(/^((?:MP|P)\d+)(?:[–-](P\d+))?/);
  if (!m) return [];
  if (!m[2]) return [m[1]];
  const prefix = m[1].match(/^\D+/)[0];
  const start = Number(m[1].match(/\d+/)[0]);
  const end = Number(m[2].slice(1));
  return Array.from({ length: end - start + 1 }, (_, i) => prefix + (start + i));
}
const fields = [];
for (const table of tables.filter(t => ['2.4.26','2.4.27','2.4.28'].includes(t.section))) {
  for (const [parameter, description, reference] of table.rows) {
    const ids = expandId(parameter.replace(/^(List|Arp) /, ''));
    if (!ids.length) { unparsed.push({ section: table.section, text: parameter }); continue; }
    for (const id of ids) {
      const kind = table.section === '2.4.26' ? 'setup' : table.section === '2.4.27' ? 'instrument' :
        parameter.startsWith('List') ? 'list' : parameter.startsWith('Arp') ? 'arp' : 'master';
      const n = Number(id.match(/\d+/)[0]);
      const label = kind === 'setup' ? setup[n - 1] : kind === 'instrument' ? instrument[n - 1] : null;
      const tableLayout = layouts.find(t => t.headers[1] === 'Field (firmware label)' &&
        t.rows.some(r => r[1] === (kind === 'setup' ? 'SINSTRS' : 'IMCHAN')));
      let offset = label ? byteLocation(tableLayout, label) : null;
      if (kind === 'instrument' && ['IBDEST','IBOFVAL','IBONVAL'].includes(label)) {
        const button = Math.floor((n - Number(instrument.indexOf(label) + 1)) / 4);
        offset = byteLocation(tableLayout, label, button);
      }
      if (kind === 'instrument' && ['ILWHLPD','IRWHLPD','ILWHLSD','IRWHLSD','ISLDRA','ISLDRB','IGASA','IGASB',
        'IRPDEST','IRPVONP','IRPVOFP','ILPDEST','ILPVONV','ILPVOFV'].includes(label)) {
        const row = tableLayout.rows.find(r => r[1].split(', ').includes(label));
        if (row && row[1].includes(', ')) offset = byteLocation(tableLayout, row[1].split(', ')[0], row[1].split(', ').indexOf(label));
      }
      if (kind === 'master') {
        const row = regionRows.find(r => r[0].startsWith('Master param ' + id));
        offset = row ? number(row[1]) - number(regionRows.find(r => r[0].startsWith('Master param MP1'))[1]) : null;
      }
      if (kind === 'list' || kind === 'arp') {
        const layout = kind === 'list' ? layouts.find(t => t.rows.some(r => r[1] === 'MLCOUNT')) :
          layouts.find(t => t.headers.length === 2);
        const row = layout.rows.find(r => {
          const range = parseRange(r[0].replace(/\+/g, ''));
          return range && n + (kind === 'list' ? 0 : 0) >= range.min + 1 && n <= range.max + 1;
        });
        if (row) {
          const bounds = parseRange(row[0].replace(/\+/g, ''));
          const firstId = bounds.min + 1;
          const width = bounds.max - bounds.min + 1;
          // Arp P20–P27 name bytes containing two velocity nibbles each.
          const packed = kind !== 'arp' && /nibble/.test(row[1]);
          offset = bounds.min + (packed ? Math.floor((n - firstId) / 2) : width === 1 ? 0 : n - firstId);
        }
      }
      const encoding = description.match(/\*\*(raw|offset|scaled|other)\*\*/)?.[1] ?? null;
      const range = description.match(/(?:\(|, |= )(\d+[–…-]\d+)/)?.[1];
      fields.push({ id, recordType: kind, offset, size: null,
        encoding, range: range ? parseRange(range) : { text: description }, evidence: 'src', section: table.section,
        description, reference, label, stored: !description.includes('not stored') });
      // Packed fields occupy a byte; derive its size from the adjacent byte offsets.
      const field = fields.at(-1);
      if (offset !== null) field.size = kind === 'master' ? number(regionRows.find(r => r[0].startsWith('Master param ' + id))[3]) :
        parseNumber(layouts.find(t => t.rows.some(r => r[1] === 'IMCHAN')).rows[1][0]) -
        parseNumber(layouts.find(t => t.rows.some(r => r[1] === 'IMCHAN')).rows[0][0]);
    }
  }
}
const roundtrips = tables.filter(t => /^2\./.test(t.section) && t.headers[0].startsWith('Panel'))
  .map(({ section, heading, headers, rows }) => ({ section, heading, headers, rows }));
for (const field of fields.filter(f => !f.stored)) {
  unparsed.push({ section: field.section, text: field.id + ' ' + field.description });
}
for (const table of roundtrips) {
  for (const row of table.rows) {
    if (!/\d/.test(row[1])) unparsed.push({ section: table.section, text: row.join(' | ') });
  }
}
const serialized = JSON.stringify({ source, regions, fields, roundtrips, unparsed }, null, 2) + '\n';
const output = new URL('docs/memory-layout.data.json', root);
if (process.argv.includes('--check')) {
  let existing;
  try { existing = readFileSync(output, 'utf8'); } catch { existing = ''; }
  if (existing !== serialized) { console.error('Layout data is stale. Run node tools/layout-data.mjs.'); process.exitCode = 1; }
} else writeFileSync(output, serialized);
