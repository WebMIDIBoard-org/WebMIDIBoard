/**
 * Type declarations for `./layout-tables.mjs` (plain Node.js ESM, no type
 * metadata). Mirrors the runtime exports so tests and step-36 consumers can
 * import them without a runtime dependency on Node's own typings.
 */

/** One pipe table parsed from Markdown, with its section context. */
export interface LayoutTable {
  /** Nearest ancestor heading that starts with a dot-separated number (e.g. `2.4.26`), or `null`. */
  section: string | null;
  /** Text of the nearest heading of any level (e.g. `Rule A — …`), or `null` before the first heading. */
  heading: string | null;
  /** Header cells, normalized (trimmed, inline-code markers removed). */
  headers: string[];
  /** Data rows as normalized cell arrays; alignment rows are not rows. */
  rows: string[][];
}

/**
 * Whether `line` is a GitHub table alignment row (`| --- | :---: |` style).
 */
export function isAlignmentRow(line: string): boolean;

/**
 * Every pipe table in `markdown`, in document order.
 *
 * @throws an `Error` naming the section and carrying the raw row text when a
 *   data row's cell count differs from its header row's.
 */
export function parseTables(markdown: string): LayoutTable[];

/**
 * A single number from a cell: decimal, hex (`$…` / `0x…`), signed (`-`, `+`,
 * U+2212), with thousands separators and backticks ignored. Returns `null`
 * when the cell is not exactly one number.
 */
export function parseNumber(raw: string | null | undefined): number | null;

/**
 * A numeric range (`A–B`, `A-B`, `A..B`, `A…B`) or a single number from a
 * cell, returned as `{ min, max }` with `min <= max`. The whole cell must be
 * the range. Returns `null` otherwise.
 */
export function parseRange(
  raw: string | null | undefined,
): { min: number; max: number } | null;

/**
 * Evidence-tag parts of a cell: backticks/bold stripped, split on `+` and
 * `over`, non-empty parts returned as written.
 */
export function parseTags(raw: string | null | undefined): string[];
