import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseTables, parseNumber, parseRange } from './lib/layout-tables.mjs';

const root = new URL('../', import.meta.url);
const docPath = 'docs/memory-layout.md';
const outputPath = 'docs/memory-layout.data.json';
const markdown = readFileSync(new URL(docPath, root), 'utf8');
// The layout tables belong to the memory map and parameter encodings sections.
const tables = parseTables(markdown).filter(t => /^(1|2)(\.|$)/.test(t.section ?? ''));
const source = {
  path: docPath,
  sha256: createHash('sha256').update(markdown).digest('hex'),
  firmwareCommit: markdown.match(/firmware (?:commit|source)[^\n]*?\b([a-f0-9]{40})\b/i)?.[1]
    ?? markdown.match(/commit ([a-f0-9]{7,40})/i)?.[1] ?? null,
};

function numberCell(cell) {
  const direct = parseNumber(cell);
  if (direct !== null) return direct;
  const match = cell.match(/^\s*(\$[\da-f]+|0x[\da-f]+|\d+)\s*(?:\(|,|$)/i);
  return match ? parseNumber(match[1]) : null;
}

function regionsFrom(table, base) {
  return table.rows.map(([name, start, absolute, size, tag]) => {
    const dimensions = name.match(/\((\d+) records of (\d+) bytes\)/);
    const bankCount = name.match(/\((\d+) setup numbers\)|\((\d+)\)$/);
    const count = dimensions ? parseNumber(dimensions[1]) : bankCount ? parseNumber(bankCount[1] ?? bankCount[2]) : null;
    const stride = dimensions ? parseNumber(dimensions[2]) : null;
    const offset = numberCell(start);
    return {
      id: name, baseOffset: offset, absoluteStart: numberCell(absolute),
      recordSize: stride ?? numberCell(size), count: count ?? (offset === null ? null : numberCell('1')),
      stride, bankRule: /bank|variant/i.test(name) ? name : null, evidence: tag,
      section: table.section, sizeText: size, regionBase: base,
    };
  });
}

const regionTable = tables.find(t => t.section === '1.2' && t.headers[0] === 'Item');
const baseTable = tables.find(t => t.section === '1.1' && t.headers[0] === 'Fact');
const base = numberCell(baseTable.rows.find(r => r[0].startsWith('Region base'))[1]);
const regions = regionsFrom(regionTable, base);
const fields = [];
const roundtrips = [];
const unparsed = [];

// Parameter rows are indexed by the consolidated tables, which retain the
// source encoding and references even for packed or non-editable values.
for (const table of tables) {
  if (!['2.4.26', '2.4.27', '2.4.28'].includes(table.section)) continue;
  const kind = { '2.4.26': 'setup', '2.4.27': 'instrument', '2.4.28': 'master/list/arp' }[table.section];
  for (const [parameter, encoding, reference] of table.rows) {
    const id = parameter.match(/^(?:List |Arp )?((?:MP|P)\d+(?:–P\d+)?)/)?.[1];
    if (!id) {
      unparsed.push({ section: table.section, text: parameter });
      continue;
    }
    fields.push({ id, recordType: kind, offset: null, size: null, encoding, range: null,
      evidence: 'src', section: table.section, reference });
  }
}

for (const table of tables) {
  if (!/^2\./.test(table.section ?? '') || !table.headers[0].startsWith('Panel')) continue;
  roundtrips.push({ section: table.section, heading: table.heading, headers: table.headers, rows: table.rows });
}

const data = { source, regions, fields, roundtrips, unparsed };
const serialized = JSON.stringify(data, null, 2) + '\n';
const output = new URL(outputPath, root);
if (process.argv.includes('--check')) {
  let existing;
  try { existing = readFileSync(output, 'utf8'); } catch { existing = ''; }
  if (existing !== serialized) {
    console.error('Layout data is stale. Run node tools/layout-data.mjs.');
    process.exitCode = 1;
  }
} else if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(output, serialized);
}
