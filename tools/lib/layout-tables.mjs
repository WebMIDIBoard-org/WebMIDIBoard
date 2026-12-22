/**
 * Markdown table parser for the layout documentation (plain Node.js ESM, no
 * dependencies; imported, not executed directly).
 *
 * Step 30A turns `docs/memory-layout.md` into `docs/memory-layout.data.json`
 * (`tools/layout-data.mjs` drives this parser); step 36 reuses the same
 * parser for the wire-format doc. The doc's tables are the source of truth
 * for record layout and parameter encoding, so the parser is strict about
 * *shape* and lenient about *values*:
 *
 * - A table is a GitHub-flavored pipe table: a header row, an alignment row
 *   (`| --- | … |`), and zero or more data rows. Alignment rows are skipped;
 *   a stray alignment row between data rows is skipped, not an error.
 * - A data row whose cell count differs from its header row's means the table
 *   is malformed: `parseTables` throws, naming the section and carrying the
 *   raw row text, so the doc can be fixed in place (step 30A item 4).
 * - Headings (`#`–`######`) set section context for the tables below them.
 *   `section` is the nearest ancestor heading that starts with a
 *   dot-separated number (e.g. `2.4.26`), or `null`; `heading` is the nearest
 *   heading of any level (a table under `Rule A` inside `2.3.5` gets section
 *   `2.3.5`).
 * - Fenced code blocks are ignored entirely: lines inside a fence never count
 *   as headings or table rows.
 * - Cells are normalized only: trimmed, backtick (inline-code) markers
 *   removed, `\|` unescaped. Values are not interpreted — use `parseNumber`,
 *   `parseRange`, and `parseTags` for that.
 *
 * The value helpers are total: anything that does not parse returns `null`
 * (or `[]`) instead of throwing, so a generator can degrade one odd row to
 * `unparsed` instead of crashing on it.
 */

/** A heading line: 1–6 `#`, whitespace, then text (trailing ATX `#`s dropped). */
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

/**
 * A section number at the start of a heading text, e.g. `2.4.26 Consolidated
 * encoding table` → `2.4.26`. Unnumbered headings (`Rule A — …`) → `null`.
 */
const SECTION_NUMBER = /^(\d+(?:\.\d+)+|\d+)(?:\s|$)/;

/** A fenced code block delimiter (three or more backticks or tildes). */
const FENCE = /^\s*(`{3,}|~{3,})/;

/** Characters allowed in a table alignment row. */
const ALIGNMENT_CHARS = /^[|\s:-]+$/;

/**
 * Whether `line` is a GitHub table alignment row (`| --- | :---: |` style):
 * only pipes, colons, dashes, and whitespace, with at least one of each.
 */
export function isAlignmentRow(line) {
  const t = String(line).trim();
  return t !== '' && t.includes('|') && t.includes('-') && ALIGNMENT_CHARS.test(t);
}

/**
 * Split a pipe-table row into normalized cells (trimmed, backticks removed,
 * `\|` unescaped). Handles optional leading and trailing pipes.
 */
function splitRow(line) {
  let t = String(line).trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  const cells = [];
  let current = '';
  for (let i = 0; i < t.length; i += 1) {
    const ch = t[i];
    if (ch === '\\' && t[i + 1] === '|') {
      current += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(cleanCell(current));
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(cleanCell(current));
  return cells;
}

/** Trim a cell and remove inline-code (backtick) markers. */
function cleanCell(text) {
  return text.replace(/`/g, '').trim();
}

/**
 * Every pipe table in `markdown`, in document order.
 *
 * Each entry has `section` (nearest numbered ancestor heading, e.g. `2.4.26`,
 * or `null`), `heading` (nearest heading of any level, or `null`), `headers`
 * (normalized header cells), and `rows` (data rows, alignment rows excluded).
 *
 * @param {string} markdown
 * @returns {{ section: string | null, heading: string | null, headers: string[], rows: string[][] }[]}
 * @throws {Error} when a data row's cell count differs from its header
 *   row's; the message names the section and carries the raw row text.
 */
export function parseTables(markdown) {
  const lines = String(markdown).split(/\r?\n/);
  const tables = [];
  /** Open headings, innermost last: `{ level, text, number }`. */
  const headingStack = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (FENCE.test(raw)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const heading = HEADING.exec(trimmed);
    if (heading) {
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= heading[1].length) {
        headingStack.pop();
      }
      const text = heading[2].trim();
      const num = SECTION_NUMBER.exec(text.replace(/`/g, ''));
      headingStack.push({ level: heading[1].length, text, number: num ? num[1] : null });
      continue;
    }

    if (!trimmed.startsWith('|') || trimmed === '|') continue;

    const next = lines[i + 1];
    if (!next || !isAlignmentRow(next)) continue; // pipe-led prose, not a table

    const headingText = headingStack.length > 0 ? headingStack[headingStack.length - 1].text : null;
    let section = null;
    for (let h = headingStack.length - 1; h >= 0; h -= 1) {
      if (headingStack[h].number !== null) {
        section = headingStack[h].number;
        break;
      }
    }

    const headers = splitRow(raw);
    const rows = [];
    let j = i + 2;
    while (j < lines.length) {
      const rowRaw = lines[j];
      const rowTrimmed = rowRaw.trim();
      if (!rowTrimmed.startsWith('|') || rowTrimmed === '|') break; // table ends
      if (isAlignmentRow(rowRaw)) {
        j += 1; // stray alignment row: skip
        continue;
      }
      const cells = splitRow(rowRaw);
      if (cells.length !== headers.length) {
        const where = section !== null ? `section ${section}` : 'before any numbered section';
        throw new Error(
          `parseTables: malformed table row in ${where} under "${headingText ?? '(no heading)'}": ` +
            `expected ${headers.length} cell(s), got ${cells.length}; row: ${rowRaw}`,
        );
      }
      rows.push(cells);
      j += 1;
    }

    tables.push({ section, heading: headingText, headers, rows });
    i = j - 1; // the loop increment lands on j
  }

  return tables;
}

/**
 * Parse a single number from a table cell.
 *
 * Accepts decimal (`20`), hex (`$2000`, `0x14`, `0X14`), and signed forms
 * (`-21`, `+9`, U+2212 minus). Thousands separators and backticks are
 * ignored. Returns `null` for anything that is not exactly one number (prose,
 * ranges, `—`, empty) — callers must not treat `null` as zero.
 */
export function parseNumber(raw) {
  if (raw === null || raw === undefined) return null;
  let t = String(raw).replace(/`/g, '').replace(/,/g, '').trim();
  if (t === '') return null;
  let sign = 1;
  if (t.startsWith('+')) {
    t = t.slice(1);
  } else if (t.startsWith('-') || t.startsWith('\u2212')) {
    sign = -1;
    t = t.slice(1);
  }
  let radix = 10;
  if (t.startsWith('$')) {
    radix = 16;
    t = t.slice(1);
  } else if (t.startsWith('0x') || t.startsWith('0X')) {
    radix = 16;
    t = t.slice(2);
  }
  if (t === '') return null;
  const ok = radix === 16 ? /^[0-9a-fA-F]+$/.test(t) : /^[0-9]+$/.test(t);
  if (!ok) return null;
  return sign * parseInt(t, radix);
}

/** Range separators in priority order (specific before general). */
const RANGE_SEPARATORS = ['\u2026', '..', '\u2013', '\u2014', '-'];

/**
 * Parse a numeric range from a cell: `A–B`, `A-B`, `A..B`, `A…B` (hex or
 * decimal, signed or not), or a single number (degenerate range, `min = max`).
 * The whole cell text must be the range; a range buried in prose returns
 * `null` (extract it first if needed). Returns `{ min, max }` with
 * `min <= max`, or `null`.
 */
export function parseRange(raw) {
  if (raw === null || raw === undefined) return null;
  const t = String(raw).replace(/`/g, '').trim();
  if (t === '') return null;
  const single = parseNumber(t);
  if (single !== null) return { min: single, max: single };
  for (const sep of RANGE_SEPARATORS) {
    const idx = t.indexOf(sep);
    if (idx <= 0) continue;
    const a = parseNumber(t.slice(0, idx));
    const b = parseNumber(t.slice(idx + sep.length));
    if (a !== null && b !== null) {
      return a <= b ? { min: a, max: b } : { min: b, max: a };
    }
  }
  return null;
}

/**
 * Evidence tags in a cell: backticks and bold markers are stripped, and the
 * text is split on `+` and the word `over` (`` `src`+`doc` `` →
 * `['src', 'doc']`). Parts are returned as written and non-empty; the caller
 * decides which parts are tags and which are prose.
 */
export function parseTags(raw) {
  if (raw === null || raw === undefined) return [];
  const t = String(raw).replace(/`/g, '').replace(/\*/g, '').trim();
  if (t === '') return [];
  return t
    .split(/\+|over/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}
