import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('checks generated data and detects changes to the source document', () => {
  const root = mkdtempSync(join(tmpdir(), 'layout-data-'));
  try {
    mkdirSync(join(root, 'docs'));
    cpSync('tools', join(root, 'tools'), { recursive: true });
    for (const path of ['docs/memory-layout.md', 'docs/memory-layout.data.json']) {
      cpSync(path, join(root, path));
    }
    const check = () => spawnSync(process.execPath, ['tools/layout-data.mjs', '--check'], { cwd: root, encoding: 'utf8' });
    expect(check().status).toBe(0);
    appendFileSync(join(root, 'docs/memory-layout.md'), '\n');
    expect(check().status).not.toBe(0);
    expect(readFileSync(join(root, 'docs/memory-layout.data.json'), 'utf8')).toBe(readFileSync('docs/memory-layout.data.json', 'utf8'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
