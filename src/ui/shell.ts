import type { MidiTransportState } from '../transport';

export type ShellRoute = 'master' | 'setups' | 'instruments' | 'lists'
  | 'import-export' | 'diagnostics';

export interface ShellNavigationItem {
  readonly route: ShellRoute;
  readonly href: string;
  readonly label: string;
}

export const SHELL_NAVIGATION: readonly ShellNavigationItem[] = [
  { route: 'master', href: '#/', label: 'Master Parameters' },
  { route: 'setups', href: '#/setups', label: 'Setups' },
  { route: 'instruments', href: '#/instruments', label: 'Instruments' },
  { route: 'lists', href: '#/lists', label: 'Lists' },
  { route: 'import-export', href: '#/import-export', label: 'Import/Export' },
  { route: 'diagnostics', href: '#/diagnostics', label: 'Diagnostic' },
];

export type ListMode = 'midi' | 'arp';

/** The list type named by a bookmark of one of the two former list pages, else null. */
export function legacyListMode(hash: string): ListMode | null {
  if (hash === '#/midi-lists') return 'midi';
  return hash === '#/arp-lists' ? 'arp' : null;
}

export function shellRouteFromHash(hash: string): ShellRoute {
  if (hash === '#/backup') return 'import-export';
  if (legacyListMode(hash)) return 'lists';
  return SHELL_NAVIGATION.find(item => item.href === hash)?.route ?? 'master';
}

export type IndicatorState = 'idle' | 'loading' | 'ready' | 'offline' | 'error';

export function isShellSessionActive(state: MidiTransportState): boolean {
  return (
    state === 'awaiting-ports' ||
    state === 'probing' ||
    state === 'ready' ||
    state === 'device-lost'
  );
}

export function isShellConnected(state: MidiTransportState): boolean {
  return state === 'ready';
}

export function shellIndicatorState(state: MidiTransportState, busy: boolean, offline = false): IndicatorState {
  if (busy || state === 'requesting' || state === 'awaiting-ports' || state === 'probing') return 'loading';
  if (offline) return 'offline';
  if (state === 'ready') return 'ready';
  return state === 'idle' || state === 'closed' ? 'idle' : 'error';
}

export function shellConnectionStatus(
  state: MidiTransportState,
  unitId: number | null,
  busy: boolean,
  offline = false,
): string {
  if (busy) return 'Working. Controls are locked.';
  if (offline) return 'Offline memory image';
  if (state === 'ready') return `Connected (SysEx ID: ${unitId ?? 'unknown'})`;
  if (state === 'requesting' || state === 'awaiting-ports') return 'Select MIDI devices';
  if (state === 'probing') return 'Looking for the MIDIBoard';
  if (state === 'device-lost') return 'Device disconnected';
  if (state === 'denied') return 'MIDI access denied';
  if (state === 'unsupported') return 'WebMIDI is not supported by this browser';
  if (state === 'insecure') return 'WebMIDI needs a secure HTTPS page';
  return 'Not connected';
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

export function shouldPreventUnload(snapshot: {
  readonly busy: boolean;
  readonly offlineChanged: boolean;
  readonly hasPendingChanges?: boolean;
}): boolean {
  return snapshot.busy || snapshot.offlineChanged || snapshot.hasPendingChanges === true;
}
