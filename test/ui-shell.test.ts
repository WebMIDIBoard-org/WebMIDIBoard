import { describe, expect, it } from 'vitest';
import {
  SHELL_NAVIGATION,
  shellConnectionStatus,
  shellRouteFromHash,
} from '../src/ui/shell';

describe('UI shell navigation', () => {
  it('uses predictable routes and keyboard-friendly anchor labels', () => {
    expect(SHELL_NAVIGATION.map((item) => item.route)).toEqual([
      'editor',
      'backup',
      'diagnostics',
    ]);
    expect(SHELL_NAVIGATION.every((item) => item.label.length > 0)).toBe(true);
  });

  it('defaults unknown hashes to the editor', () => {
    expect(shellRouteFromHash('#/')).toBe('editor');
    expect(shellRouteFromHash('#/unknown')).toBe('editor');
    expect(shellRouteFromHash('#/backup')).toBe('backup');
    expect(shellRouteFromHash('#/diagnostics')).toBe('diagnostics');
  });

  it('reports connection and busy state', () => {
    expect(shellConnectionStatus('ready', 0x10, false)).toContain('$10');
    expect(shellConnectionStatus('ready', 0x10, true)).toContain('locked');
    expect(shellConnectionStatus('idle', null, false)).toContain('Not connected');
  });
});
