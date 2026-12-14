/**
 * Type declarations for `./check-docs.mjs` (plain Node.js ESM, no type
 * metadata). Mirrors the runtime exports so `test/check-docs.test.ts` can import
 * them without a runtime dependency on Node's own typings.
 */

/** A relative Markdown link target and the 1-indexed line it appears on. */
export interface RelativeLink {
  line: number;
  target: string;
}

/** The kind of a link target: `empty`, `external`, `anchor`, or `relative`. */
export type LinkTargetKind = 'empty' | 'external' | 'anchor' | 'relative';

/** Classify a raw link target as `empty`, `external`, `anchor`, or `relative`. */
export function classifyLinkTarget(target: string): LinkTargetKind;

/** Relative link targets in `content`, skipping code blocks/spans and `#` fragments. */
export function extractRelativeLinks(content: string): RelativeLink[];

/** The `<script>` name of every `npm run <script>` mention in `text`. */
export function extractNpmScripts(text: string): string[];

/** Messages for links in `links` whose path resolved from `baseDir` does not `exists()`. */
export function checkLinks(
  links: RelativeLink[],
  baseDir: string,
  exists: (path: string) => boolean,
): string[];

/** Messages for `npm run` script names in `mentions` missing from `scripts` (deduped). */
export function checkScriptMentions(mentions: string[], scripts: string[]): string[];

/** The names of every script defined in `<rootDir>/package.json`. */
export function readPackageScripts(rootDir: string): string[];

/** Check one file; returns its path relative to `rootDir` and any problem messages. */
export function checkFile(
  filePath: string,
  options?: {
    rootDir?: string;
    exists?: (path: string) => boolean;
    scripts?: string[];
  },
): { file: string; errors: string[] };

/** Sorted paths of every inspectable file under `dir`, skipping node_modules/.git/dist. */
export function walkFiles(dir: string): string[];

/** Check the whole repository; returns whether it is clean plus any problem messages. */
export function checkRepo(
  rootDir?: string,
  options?: {
    exists?: (path: string) => boolean;
    scripts?: string[];
  },
): {
  ok: boolean;
  files: number;
  errors: Array<{ file: string; message: string }>;
};

/** CLI entry: check the repository root, exit 1 on any problem. */
export function main(): void;
