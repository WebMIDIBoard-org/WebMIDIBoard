import { describe, expect, it } from 'vitest';
import {
  SHELL_NAVIGATION,
  shellConnectionStatus,
  shellNavigationGuard,
  shellRouteFromHash,
} from '../src/ui/shell';

describe('UI shell navigation', () => {
  it('uses predictable routes and keyboard-friendly anchor labels', () => {
    expect(SHELL_NAVIGATION.map((item) => item.route)).toEqual([
      'editor',
      'import-export',
      'backup',
      'diagnostics',
    ]);
    expect(SHELL_NAVIGATION.every((item) => item.label.length > 0)).toBe(true);
  });

  it('defaults unknown hashes to the editor', () => {
    expect(shellRouteFromHash('#/')).toBe('editor');
    expect(shellRouteFromHash('#/unknown')).toBe('editor');
    expect(shellRouteFromHash('#/backup')).toBe('backup');
    expect(shellRouteFromHash('#/import-export')).toBe('import-export');
    expect(shellRouteFromHash('#/diagnostics')).toBe('diagnostics');
  });

  it('reports connection and busy state', () => {
    expect(shellConnectionStatus('ready', 0x10, false)).toContain('$10');
    expect(shellConnectionStatus('ready', 0x10, true)).toContain('locked');
    expect(shellConnectionStatus('idle', null, false)).toContain('Not connected');
  });

  it('blocks navigation for busy operations or unsaved drafts', () => {
    expect(shellNavigationGuard('editor', 'editor', true, true)).toEqual({
      allowed: true,
      reason: null,
    });
    expect(shellNavigationGuard('editor', 'backup', true, false)).toMatchObject({
      allowed: false,
      replaceHash: '#/',
      reason: 'busy',
    });
    expect(shellNavigationGuard('editor', 'diagnostics', false, true)).toMatchObject({
      allowed: false,
      replaceHash: '#/',
      reason: 'unsaved',
    });
    expect(shellNavigationGuard('editor', 'backup', false, false).allowed).toBe(true);
  });
});
