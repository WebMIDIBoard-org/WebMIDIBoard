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
      'master',
      'setups',
      'instruments',
      'midi-lists',
      'arp-lists',
      'import-export',
      'diagnostics',
    ]);
    expect(SHELL_NAVIGATION.every((item) => item.label.length > 0)).toBe(true);
  });

  it('defaults unknown hashes to Master Parameters', () => {
    expect(shellRouteFromHash('#/')).toBe('master');
    expect(shellRouteFromHash('#/unknown')).toBe('master');
    expect(shellRouteFromHash('#/backup')).toBe('import-export');
    expect(shellRouteFromHash('#/diagnostics')).toBe('diagnostics');
  });

  it('reports connection and busy state', () => {
    expect(shellConnectionStatus('ready', 0x10, false)).toContain('SysEx ID: 16');
    expect(shellConnectionStatus('ready', 0x10, true)).toContain('locked');
    expect(shellConnectionStatus('idle', null, false)).toContain('Not connected');
  });

  it('blocks navigation for busy operations or unsaved drafts', () => {
    expect(shellNavigationGuard('master', 'master', true, true)).toEqual({
      allowed: true,
      reason: null,
    });
    expect(shellNavigationGuard('master', 'import-export', true, false)).toMatchObject({
      allowed: false,
      replaceHash: '#/',
      reason: 'busy',
    });
    expect(shellNavigationGuard('master', 'diagnostics', false, true)).toMatchObject({
      allowed: false,
      replaceHash: '#/',
      reason: 'unsaved',
    });
    expect(shellNavigationGuard('master', 'import-export', false, false).allowed).toBe(true);
  });
});
