// Minimal Node.js type shims for build tooling.
//
// The approved dev dependencies (Vite, TypeScript, Vitest) do not include
// `@types/node` (it is an optional peer dependency and stays uninstalled), so
// the Node APIs used by `vite.config.ts` and the `test/` files are declared
// here. Do not use them from app code in src/ (browser-only).

interface ImportMeta {
  url: string;
}

declare module 'node:fs' {
  export function existsSync(path: string | URL): boolean;
  export function mkdtempSync(prefix: string): string;
  export function mkdirSync(
    path: string,
    options?: { recursive?: boolean }
  ): string | undefined;
  export function readFileSync(path: string | URL, encoding: 'utf8'): string;
  export function readdirSync(
    path: string,
    options?: { withFileTypes?: boolean }
  ): Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>;
  export function realpathSync(path: string): string;
  export function rmSync(
    path: string,
    options?: { force?: boolean; recursive?: boolean }
  ): void;
  export function statSync(
    path: string | URL
  ): { isDirectory(): boolean; isFile(): boolean };
  export function writeFileSync(path: string, data: string): void;
}

declare module 'node:os' {
  export function tmpdir(): string;
}

declare module 'node:path' {
  export function basename(p: string): string;
  export function dirname(p: string): string;
  export function isAbsolute(p: string): boolean;
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
}
