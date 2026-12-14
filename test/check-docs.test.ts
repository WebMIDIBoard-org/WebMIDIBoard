import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  checkLinks,
  checkRepo,
  checkScriptMentions,
  classifyLinkTarget,
  extractNpmScripts,
  extractRelativeLinks,
  readPackageScripts,
} from '../tools/check-docs.mjs';

/**
 * Build a sample repository tree under a fresh temp dir and register it for
 * cleanup. Keys are relative paths, values are file contents.
 */
function sampleTree(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'webmidiboard-check-docs-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  createdDirs.push(dir);
  return dir;
}

const createdDirs: string[] = [];
afterEach(() => {
  for (const dir of createdDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('classifyLinkTarget', () => {
  it('classifies relative paths (including fragment and <…> forms)', () => {
    expect(classifyLinkTarget('editing-capabilities.md')).toBe('relative');
    expect(classifyLinkTarget('docs/memory-layout.md#l1')).toBe('relative');
    expect(classifyLinkTarget('./memory-layout.md')).toBe('relative');
    expect(classifyLinkTarget('<x.md>')).toBe('relative');
  });

  it('classifies external URLs and in-page anchors', () => {
    expect(classifyLinkTarget('https://example.com/x')).toBe('external');
    expect(classifyLinkTarget('http://a/b')).toBe('external');
    expect(classifyLinkTarget('mailto:me@example.com')).toBe('external');
    expect(classifyLinkTarget('#section')).toBe('anchor');
  });
});

describe('extractRelativeLinks', () => {
  const md = [
    '# heading',
    'good: [a](editing-capabilities.md)',
    'external: [b](https://example.com/x)',
    'mailto: [c](mailto:me@example.com)',
    'anchor: [d](#section)',
    'fragment: [e](docs/memory-layout.md#l1)',
    '```',
    'in-fence: [skip](does/not/exist.md)',
    '```',
    'inline: `[skip2](also/bad.md)`',
    'relative-again: [keep](./memory-layout.md)',
  ].join('\n');

  it('keeps only relative links, stripping fragments', () => {
    expect(extractRelativeLinks(md)).toEqual([
      { line: 2, target: 'editing-capabilities.md' },
      { line: 6, target: 'docs/memory-layout.md' },
      { line: 11, target: './memory-layout.md' },
    ]);
  });

  it('skips links inside fenced code blocks and inline code spans', () => {
    const targets = extractRelativeLinks(md).map((l) => l.target);
    expect(targets).not.toContain('does/not/exist.md');
    expect(targets).not.toContain('also/bad.md');
  });

  it('ignores external URLs, mailto links, and pure anchors', () => {
    const kinds = [
      classifyLinkTarget('https://example.com/x'),
      classifyLinkTarget('mailto:me@example.com'),
      classifyLinkTarget('#section'),
    ];
    expect(kinds).not.toContain('relative');
  });
});

describe('extractNpmScripts', () => {
  it('captures the script name after `npm run`', () => {
    expect(extractNpmScripts('npm run typecheck')).toEqual(['typecheck']);
    expect(extractNpmScripts('npm run test:watch')).toEqual(['test:watch']);
  });

  it('skips flags between `run` and the script', () => {
    expect(extractNpmScripts('npm run -s dev')).toEqual(['dev']);
    expect(extractNpmScripts('npm run build -- --flag')).toEqual(['build']);
  });

  it('ignores non-`run` commands and prose without `npm`', () => {
    expect(extractNpmScripts('npm test')).toEqual([]);
    expect(extractNpmScripts('npm ci')).toEqual([]);
    expect(extractNpmScripts('run typecheck (not npm)')).toEqual([]);
  });

  it('collects multiple mentions in order', () => {
    expect(extractNpmScripts('npm run a; then npm run b')).toEqual(['a', 'b']);
  });
});

describe('checkLinks', () => {
  const links = [
    { line: 1, target: 'exists.md' },
    { line: 2, target: 'missing.md' },
  ];

  it('reports only links whose resolved path does not exist', () => {
    const errors = checkLinks(links, '/base', (p) => p.endsWith('exists.md'));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('missing.md');
    expect(errors[0]).toContain('line 2');
  });

  it('reports nothing when every link resolves', () => {
    const errors = checkLinks(links, '/base', () => true);
    expect(errors).toEqual([]);
  });
});

describe('checkScriptMentions', () => {
  it('reports missing scripts, deduplicated, in first-seen order', () => {
    const errors = checkScriptMentions(['typecheck', 'nope', 'typecheck'], [
      'typecheck',
      'build',
    ]);
    expect(errors).toEqual([
      '"npm run nope" references a script not defined in package.json',
    ]);
  });

  it('reports nothing when every script is defined', () => {
    expect(checkScriptMentions(['typecheck', 'build'], ['typecheck', 'build'])).toEqual([]);
  });
});

describe('readPackageScripts', () => {
  it('reads the keys of package.json scripts', () => {
    const dir = sampleTree({ 'package.json': JSON.stringify({ scripts: { build: 'x', test: 'y' } }) });
    expect(readPackageScripts(dir)).toEqual(['build', 'test']);
  });
});

describe('checkRepo', () => {
  it('passes a clean tree and ignores node_modules', () => {
    const root = sampleTree({
      'package.json': JSON.stringify({ scripts: { build: 'vite build', test: 'vitest run' } }),
      'docs/index.md': 'See [guide](./guide.md) and [ext](https://example.com/x).\n',
      'docs/guide.md': '# guide\n',
      '.github/workflows/ci.yml': 'run: npm run build\n',
      'node_modules/dep/skip.md': 'bad [link](./nope.md)\n',
    });
    const result = checkRepo(root);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    // index.md, guide.md, ci.yml — node_modules is skipped, so 3 files.
    expect(result.files).toBe(3);
  });

  it('fails a tree with a broken relative link', () => {
    const root = sampleTree({
      'package.json': JSON.stringify({ scripts: { build: 'x' } }),
      'docs/index.md': 'See [missing](./missing.md) and [ok](./guide.md).\n',
      'docs/guide.md': '# guide\n',
    });
    const result = checkRepo(root);
    expect(result.ok).toBe(false);
    const broken = result.errors.find((e) => e.file === 'docs/index.md');
    expect(broken).toBeDefined();
    expect(broken?.message).toContain('missing.md');
  });

  it('fails a tree that mentions an undefined npm script', () => {
    const root = sampleTree({
      'package.json': JSON.stringify({ scripts: { build: 'x' } }),
      'docs/index.md': 'Run `npm run nosuch` then `npm run build`.\n',
    });
    const result = checkRepo(root);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.file === 'docs/index.md' && e.message.includes('nosuch'))).toBe(
      true,
    );
    // `build` is defined, so it must not be flagged.
    expect(result.errors.some((e) => e.message.includes('build'))).toBe(false);
  });

  it('reports problems for multiple files', () => {
    const root = sampleTree({
      'package.json': JSON.stringify({ scripts: { build: 'x' } }),
      'docs/a.md': '[x](./nope.md)\n',
      '.github/workflows/ci.yml': 'run: npm run nosuch\n',
    });
    const result = checkRepo(root);
    expect(result.ok).toBe(false);
    expect(result.errors.map((e) => e.file).sort()).toEqual([
      '.github/workflows/ci.yml',
      'docs/a.md',
    ]);
  });

  it('does not script-scan source (test-fixture `npm run` strings are ignored)', () => {
    const root = sampleTree({
      'package.json': JSON.stringify({ scripts: { build: 'x' } }),
      'src/app.ts': 'const cmd = "npm run notarealscript";\n',
    });
    const result = checkRepo(root);
    expect(result.ok).toBe(true);
    expect(result.files).toBe(0);
  });
});
