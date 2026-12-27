import type { MidiTransportState } from '../transport';

export type ShellRoute = 'editor' | 'backup' | 'import-export' | 'diagnostics';

export interface ShellNavigationItem {
  readonly route: ShellRoute;
  readonly href: string;
  readonly label: string;
}

export const SHELL_NAVIGATION: readonly ShellNavigationItem[] = [
  { route: 'editor', href: '#/', label: 'Editor' },
  { route: 'import-export', href: '#/import-export', label: 'Import / export' },
  { route: 'backup', href: '#/backup', label: 'Backup & restore' },
  { route: 'diagnostics', href: '#/diagnostics', label: 'Hardware verification' },
];

export function shellRouteFromHash(hash: string): ShellRoute {
  if (hash === '#/backup') return 'backup';
  if (hash === '#/import-export') return 'import-export';
  if (hash === '#/diagnostics') return 'diagnostics';
  return 'editor';
}

export function shellConnectionStatus(
  state: MidiTransportState,
  unitId: number | null,
  busy: boolean,
): string {
  if (busy) return 'Working — controls are temporarily locked.';
  if (state === 'ready') {
    const unit = unitId === null ? 'unknown unit' : `$${unitId.toString(16).toUpperCase().padStart(2, '0')}`;
    return `Connected to ${unit}.`;
  }
  if (state === 'awaiting-ports' || state === 'probing') return 'MIDI connection in progress.';
  if (state === 'device-lost') return 'Device disconnected. Reconnect to continue.';
  if (state === 'denied') return 'MIDI access denied.';
  if (state === 'unsupported') return 'WebMIDI is not supported by this browser.';
  if (state === 'insecure') return 'WebMIDI requires a secure HTTPS origin.';
  return 'Not connected. Editing and backups may use a saved image.';
}

export interface ShellNavigationGuardDecision {
  readonly allowed: boolean;
  readonly replaceHash?: string;
  readonly reason: 'busy' | 'unsaved' | null;
}

export function shellNavigationGuard(
  activeRoute: ShellRoute,
  requestedRoute: ShellRoute,
  busy: boolean,
  hasUnsavedDrafts: boolean,
): ShellNavigationGuardDecision {
  if (activeRoute === requestedRoute) return { allowed: true, reason: null };
  if (!busy && !hasUnsavedDrafts) return { allowed: true, reason: null };
  const reason = busy ? 'busy' : 'unsaved';
  return {
    allowed: false,
    replaceHash: SHELL_NAVIGATION.find((item) => item.route === activeRoute)?.href,
    reason,
  };
}
