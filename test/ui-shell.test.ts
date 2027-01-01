import { describe, expect, it } from 'vitest';
import {
  SHELL_NAVIGATION,
  isShellConnected,
  isShellSessionActive,
  shellConnectionStatus,
  shellIndicatorState,
  shellNavigationGuard,
  shellRouteFromHash,
  legacyListMode,
} from '../src/ui/shell';

describe('UI shell navigation', () => {
  it('uses predictable routes and keyboard-friendly anchor labels', () => {
    expect(SHELL_NAVIGATION.map((item) => item.route)).toEqual([
      'master',
      'setups',
      'instruments',
      'lists',
      'import-export',
      'diagnostics',
    ]);
    expect(SHELL_NAVIGATION.every((item) => item.label.length > 0)).toBe(true);
    expect(SHELL_NAVIGATION.find((item) => item.route === 'diagnostics')?.label).toBe('Diagnostic');
  });

  it('classifies active MIDI session states for the Connect/Disconnect toggle', () => {
    expect(isShellSessionActive('idle')).toBe(false);
    expect(isShellSessionActive('requesting')).toBe(false);
    expect(isShellSessionActive('denied')).toBe(false);
    expect(isShellSessionActive('closed')).toBe(false);
    expect(isShellSessionActive('awaiting-ports')).toBe(true);
    expect(isShellSessionActive('probing')).toBe(true);
    expect(isShellSessionActive('ready')).toBe(true);
    expect(isShellSessionActive('device-lost')).toBe(true);
  });

  it('only considers a ready device connected for the button label', () => {
    expect(isShellConnected('awaiting-ports')).toBe(false);
    expect(isShellConnected('probing')).toBe(false);
    expect(isShellConnected('ready')).toBe(true);
    expect(isShellConnected('device-lost')).toBe(false);
  });

  it('defaults unknown hashes to Master Parameters', () => {
    expect(shellRouteFromHash('#/')).toBe('master');
    expect(shellRouteFromHash('#/unknown')).toBe('master');
    expect(shellRouteFromHash('#/backup')).toBe('import-export');
    expect(shellRouteFromHash('#/diagnostics')).toBe('diagnostics');
  });

  it('sends bookmarks of the former list pages to the Lists page', () => {
    expect(shellRouteFromHash('#/lists')).toBe('lists');
    expect(shellRouteFromHash('#/midi-lists')).toBe('lists');
    expect(shellRouteFromHash('#/arp-lists')).toBe('lists');
    expect(legacyListMode('#/midi-lists')).toBe('midi');
    expect(legacyListMode('#/arp-lists')).toBe('arp');
    expect(legacyListMode('#/lists')).toBeNull();
  });

  it('reports connection and busy state', () => {
    expect(shellConnectionStatus('ready', 0x10, false)).toContain('SysEx ID: 16');
    expect(shellConnectionStatus('ready', 0x10, true)).toContain('locked');
    expect(shellConnectionStatus('idle', null, false)).toContain('Not connected');
    expect(shellConnectionStatus('idle', null, false, true)).toBe('Offline memory image');
    expect(shellIndicatorState('idle', false, true)).toBe('offline');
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
