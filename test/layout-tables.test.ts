import { describe, expect, it } from 'vitest';
import {
  isAlignmentRow,
  parseNumber,
  parseRange,
  parseTables,
  parseTags,
} from '../tools/lib/layout-tables.mjs';

const sample = [
  '# 1 Memory layout',
  '',
  '## 1.2 Bank map',
  '',
  '| Item | Base | Size |',
  '| --- | --- | --- |',
  '| Bin bank 1 | `$2000` | `10` |',
  '| Bin bank 2 | `$200A` | `10` |',
  '',
  '#### 1.2.1 Splits',
  '',
  '| One | Two |',
  '| --- | --- |',
  '| a | b |',
  '| c | --- |',
  '',
  '```text',
  '| fake | row | inside fence |',
  '```',
  '',
  '## 2 Encoding',
  '',
  '### 2.1 Tempo (P26)',
  '',
  '##### Rule A — detail (0-7)',
  '',
  '| Panel | Stored |',
  '| --- | --- |',
  '| 1 | $00 |',
].join('\n');

describe('parseTables', () => {
  it('parses tables with section context from numbered ancestor headings', () => {
    const tables = parseTables(sample);
    expect(tables).toHaveLength(3);
    expect(tables[0].section).toBe('1.2');
    expect(tables[0].heading).toBe('1.2 Bank map');
    expect(tables[0].headers).toEqual(['Item', 'Base', 'Size']);
    expect(tables[0].rows).toEqual([
      ['Bin bank 1', '$2000', '10'],
      ['Bin bank 2', '$200A', '10'],
    ]);
  });

  it('strips inline-code markers and keeps alignment-shaped data cells as data', () => {
    const tables = parseTables(sample);
    expect(tables[1].section).toBe('1.2.1');
    expect(tables[1].heading).toBe('1.2.1 Splits');
    expect(tables[1].rows).toEqual([
      ['a', 'b'],
      ['c', '---'],
    ]);
  });

  it('falls back to the nearest numbered ancestor for unnumbered headings', () => {
    const tables = parseTables(sample);
    expect(tables[2].section).toBe('2.1');
    expect(tables[2].heading).toBe('Rule A — detail (0-7)');
    expect(tables[2].rows).toEqual([['1', '$00']]);
  });

  it('ignores pipe tables inside fenced code blocks', () => {
    const fenced = [
      '### 4.1 Fenced',
      '',
      '```',
      '| fake | row |',
      '```',
      '',
      '| Real | Row |',
      '| --- | --- |',
      '| a | b |',
    ].join('\n');
    const tables = parseTables(fenced);
    expect(tables).toHaveLength(1);
    expect(tables[0].section).toBe('4.1');
    expect(tables[0].rows).toEqual([['a', 'b']]);
  });

  it('reports tables before any heading with null section and heading', () => {
    const tables = parseTables('| A |\n| --- |\n| 1 |\n');
    expect(tables).toHaveLength(1);
    expect(tables[0].section).toBeNull();
    expect(tables[0].heading).toBeNull();
    expect(tables[0].rows).toEqual([['1']]);
  });

  it('throws with the section and the raw row text on a malformed row', () => {
    const broken = [
      '## 3.4 Something',
      '',
      '| A | B |',
      '| --- | --- |',
      '| one | two | three |',
    ].join('\n');
    expect(() => parseTables(broken)).toThrow(/section 3\.4/);
    expect(() => parseTables(broken)).toThrow(/expected 2 cell\(s\), got 3/);
    expect(() => parseTables(broken)).toThrow(/one \| two \| three/);
  });

  it('handles CRLF line endings', () => {
    const crlf = '### 5.2 X\r\n\r\n| A | B |\r\n| --- | --- |\r\n| 1 | 2 |\r\n';
    const tables = parseTables(crlf);
    expect(tables).toHaveLength(1);
    expect(tables[0].section).toBe('5.2');
    expect(tables[0].rows).toEqual([['1', '2']]);
  });
});

describe('isAlignmentRow', () => {
  it('accepts alignment rows and rejects data rows', () => {
    expect(isAlignmentRow('| --- | --- |')).toBe(true);
    expect(isAlignmentRow('|:---|---:|')).toBe(true);
    expect(isAlignmentRow('| a | b |')).toBe(false);
    expect(isAlignmentRow('|')).toBe(false);
    expect(isAlignmentRow('')).toBe(false);
  });
});

describe('parseNumber', () => {
  it('parses decimal, hex, and signed forms (including U+2212 minus)', () => {
    expect(parseNumber('20')).toBe(20);
    expect(parseNumber('$2000')).toBe(0x2000);
    expect(parseNumber('$FF')).toBe(255);
    expect(parseNumber('0x14')).toBe(20);
    expect(parseNumber('0X14')).toBe(20);
    expect(parseNumber('-21')).toBe(-21);
    expect(parseNumber('\u221221')).toBe(-21);
    expect(parseNumber('+9')).toBe(9);
    expect(parseNumber('1,782')).toBe(1782);
    expect(parseNumber('`$1B`')).toBe(27);
  });

  it('returns null for prose, ranges, and empties', () => {
    expect(parseNumber('8192 bytes')).toBeNull();
    expect(parseNumber('14–19')).toBeNull();
    expect(parseNumber('—')).toBeNull();
    expect(parseNumber('-')).toBeNull();
    expect(parseNumber('two words')).toBeNull();
    expect(parseNumber('')).toBeNull();
    expect(parseNumber(null)).toBeNull();
  });
});

describe('parseRange', () => {
  it('parses ranges written with any of the separator styles', () => {
    expect(parseRange('14–19')).toEqual({ min: 14, max: 19 });
    expect(parseRange('0-7')).toEqual({ min: 0, max: 7 });
    expect(parseRange('$0E–$13')).toEqual({ min: 14, max: 19 });
    expect(parseRange('20..255')).toEqual({ min: 20, max: 255 });
    expect(parseRange('\u221212…+12')).toEqual({ min: -12, max: 12 });
  });

  it('normalizes inverted ranges so min <= max', () => {
    expect(parseRange('19–14')).toEqual({ min: 14, max: 19 });
  });

  it('treats a single number as a degenerate range', () => {
    expect(parseRange('40')).toEqual({ min: 40, max: 40 });
  });

  it('returns null when the whole cell is not a range', () => {
    expect(parseRange('bits 0–2')).toBeNull();
    expect(parseRange('—')).toBeNull();
    expect(parseRange('P23/P24…P35/P36')).toBeNull();
    expect(parseRange('8190 bytes')).toBeNull();
    expect(parseRange(null)).toBeNull();
  });
});

describe('parseTags', () => {
  it('splits on + and "over", stripping backticks and bold markers', () => {
    expect(parseTags('`src`+`doc`')).toEqual(['src', 'doc']);
    expect(parseTags('`src` over `doc`')).toEqual(['src', 'doc']);
    expect(parseTags('`hw`')).toEqual(['hw']);
    expect(parseTags('src + doc over hw')).toEqual(['src', 'doc', 'hw']);
  });

  it('returns an empty list for empty input', () => {
    expect(parseTags('')).toEqual([]);
    expect(parseTags(null)).toEqual([]);
  });
});
