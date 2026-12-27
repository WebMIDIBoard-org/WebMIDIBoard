// Backup and write eligibility for live device operations.
// Eligibility is scoped: a diagnostic opt-in never enables ordinary saves.

import { siteStorageKey } from '../site-storage-key';
import { nvrsumMatches, REGION_SIZE } from '../sysex';
import { V3_KMSI_OFFSET } from './read-all';

export type WriteScope =
  | 'ordinary-save'
  | 'saved-image-restore'
  | 'diagnostic-scratch'
  | 'diagnostic-recovery'
  | 'master-recovery';

export type WriteGateErrorCode =
  | 'backup-missing'
  | 'backup-invalid'
  | 'acknowledgment-missing'
  | 'scope-unreviewed'
  | 'recovery-required'
  | 'write-in-progress'
  | 'recovery-not-in-progress'
  | 'persistence-unavailable';

export class WriteGateError extends Error {
  readonly code: WriteGateErrorCode;

  constructor(code: WriteGateErrorCode, message: string) {
    super(message);
    this.name = 'WriteGateError';
    this.code = code;
  }
}

export interface WriteGateStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface ReviewedScope {
  backupHash: string;
  reviewedAt: string;
  inProgress: boolean;
  recoveryRequired: boolean;
}

export interface WriteGateState {
  devices: Readonly<Record<string, Readonly<{
    scopes: Partial<Record<WriteScope, Readonly<ReviewedScope>>>;
    recoveryRequired: boolean;
  }>>>;
  storageAvailable: boolean;
}

export const WRITE_GATE_STORAGE_KEY = siteStorageKey('webmidiboard.write-gate.v1');

function isStorage(value: unknown): value is WriteGateStorage {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<WriteGateStorage>;
  return typeof candidate.getItem === 'function'
    && typeof candidate.setItem === 'function'
    && typeof candidate.removeItem === 'function';
}

export function localStorageWriteGateStorage(): WriteGateStorage | null {
  try {
    const storage: unknown = globalThis.localStorage;
    return isStorage(storage) ? storage : null;
  } catch {
    return null;
  }
}

export function backupHash(backup: ArrayLike<number>): string {
  if (backup.length !== REGION_SIZE) {
    throw new WriteGateError('backup-missing', 'A complete 8192-byte backup is required.');
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < backup.length; i++) {
    const byte = backup[i];
    if (!Number.isInteger(byte) || byte < 0 || byte > 0xff) {
      throw new WriteGateError('backup-invalid', 'The backup contains invalid byte data.');
    }
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function validateWriteBackup(backup: ArrayLike<number>): void {
  if (backup.length !== REGION_SIZE) {
    throw new WriteGateError('backup-missing', 'A complete 8192-byte backup is required.');
  }
  const bytes = Uint8Array.from(backup);
  if (!nvrsumMatches(bytes) ||
      String.fromCharCode(...bytes.subarray(V3_KMSI_OFFSET, V3_KMSI_OFFSET + 4)) !== 'KMSI') {
    throw new WriteGateError('backup-invalid', 'A valid v3 backup with a matching NVRCSUM is required.');
  }
}

interface DeviceGateRecord {
  scopes: Partial<Record<WriteScope, ReviewedScope>>;
  recoveryRequired: boolean;
  diagnosticRunInProgress?: boolean;
}

interface LegacyGateRecord {
  scopes: Partial<Record<WriteScope, ReviewedScope>>;
  recoveryRequired: boolean;
}

type PersistedGateRecord = {
  devices?: Record<string, DeviceGateRecord>;
  legacy?: LegacyGateRecord;
  scopes?: Partial<Record<WriteScope, ReviewedScope>>;
  recoveryRequired?: boolean;
};

const SCOPES: readonly WriteScope[] = [
  'ordinary-save', 'saved-image-restore', 'diagnostic-scratch', 'diagnostic-recovery', 'master-recovery',
];

export class WriteGate {
  private readonly storage: WriteGateStorage | null;
  private readonly devices = Object.create(null) as Record<string, DeviceGateRecord>;
  private legacy: LegacyGateRecord | null = null;

  constructor(storage: WriteGateStorage | null = localStorageWriteGateStorage()) {
    this.storage = storage;
    if (!storage) return;
    try {
      const saved = JSON.parse(storage.getItem(WRITE_GATE_STORAGE_KEY) ?? '{}') as PersistedGateRecord;
      if (saved.devices && typeof saved.devices === 'object') {
        for (const [deviceKey, record] of Object.entries(saved.devices)) {
          if (!record || typeof record !== 'object') continue;
          const restored = this.restoreScopes(record.scopes);
          const diagnosticRunInProgress = Boolean(record.diagnosticRunInProgress);
          this.devices[deviceKey] = {
            scopes: restored.scopes,
            recoveryRequired: Boolean(record.recoveryRequired) || restored.recoveryRequired ||
              diagnosticRunInProgress,
            diagnosticRunInProgress: false,
          };
        }
      }
      const legacy = saved.legacy ?? (saved.scopes
        ? { scopes: saved.scopes, recoveryRequired: Boolean(saved.recoveryRequired) }
        : null);
      if (legacy) {
        const restored = this.restoreScopes(legacy.scopes);
        this.legacy = {
          scopes: restored.scopes,
          recoveryRequired: Boolean(legacy.recoveryRequired) || restored.recoveryRequired,
        };
      }
    } catch {
      // Corrupt storage is fail-safe and leaves no persisted eligibility.
    }
  }

  get state(): WriteGateState {
    const devices = Object.fromEntries(
      Object.entries(this.devices).map(([key, record]) => [key, {
        scopes: Object.fromEntries(
          Object.entries(record.scopes).map(([scope, review]) => [scope, { ...review }]),
        ),
        recoveryRequired: record.recoveryRequired,
      }]),
    );
    return {
      devices,
      storageAvailable: this.storage !== null,
    };
  }

  reviewBackup(
    deviceKey: string,
    scope: WriteScope,
    backup: ArrayLike<number> | null | undefined,
    acknowledged: boolean,
  ): void {
    if (!backup) {
      throw new WriteGateError('backup-missing', 'A validated full backup is required.');
    }
    validateWriteBackup(backup);
    this.migrateLegacy(deviceKey, backup);
    const device = this.ensureDevice(deviceKey);
    if (Object.values(device.scopes).some((review) => review?.inProgress)) {
      throw new WriteGateError('write-in-progress', 'A backup cannot be reviewed during an active device write.');
    }
    if (device.recoveryRequired && scope !== 'master-recovery' && scope !== 'diagnostic-recovery') {
      throw new WriteGateError(
        'recovery-required',
        'Recovery is required after an uncertain write for this device.',
      );
    }
    if (!acknowledged) {
      throw new WriteGateError(
        'acknowledgment-missing',
        'Explicitly acknowledge the saved backup before writes.',
      );
    }
    device.scopes[scope] = {
      backupHash: backupHash(backup),
      reviewedAt: new Date().toISOString(),
      inProgress: false,
      recoveryRequired: false,
    };
    this.persist();
  }

  assertCanWrite(deviceKey: string, scope: WriteScope, backup?: ArrayLike<number>): void {
    if (backup) {
      validateWriteBackup(backup);
      this.migrateLegacy(deviceKey, backup);
    }
    const device = this.devices[this.validateDeviceKey(deviceKey)];
    if (device?.recoveryRequired && scope !== 'master-recovery' && scope !== 'diagnostic-recovery' &&
        !(scope === 'diagnostic-scratch' && device.diagnosticRunInProgress)) {
      throw new WriteGateError('recovery-required', 'Recovery is required after an uncertain write for this device.');
    }
    const review = device?.scopes[scope];
    if (!review) {
      throw new WriteGateError('scope-unreviewed', `The ${scope} write scope has not been reviewed for this device.`);
    }
    if (backup) {
      if (review.backupHash !== backupHash(backup)) {
        throw new WriteGateError('scope-unreviewed', 'The reviewed backup does not match this image.');
      }
    }
  }

  beginWrite(deviceKey: string, scope: WriteScope, backup?: ArrayLike<number>): void {
    this.assertCanWrite(deviceKey, scope, backup);
    const device = this.devices[this.validateDeviceKey(deviceKey)];
    if (Object.values(device.scopes).some((review) => review?.inProgress)) {
      throw new WriteGateError('write-in-progress', 'Another device write is already in progress.');
    }
    const review = device.scopes[scope];
    if (!review) return;
    review.inProgress = true;
    this.persist();
  }

  finishWrite(deviceKey: string, scope: WriteScope): void {
    const device = this.devices[this.validateDeviceKey(deviceKey)];
    const review = device?.scopes[scope];
    if (!review) return;
    review.inProgress = false;
    this.persist();
  }

  markUncertain(deviceKey: string, scope: WriteScope): void {
    const device = this.ensureDevice(deviceKey);
    const review = device.scopes[scope];
    if (review) {
      review.inProgress = false;
      review.recoveryRequired = true;
    }
    device.recoveryRequired = true;
    this.persist();
  }

  beginDiagnosticRun(
    deviceKey: string,
    backup: ArrayLike<number>,
    requirePersistence = false,
  ): void {
    this.assertCanWrite(deviceKey, 'diagnostic-scratch', backup);
    const device = this.ensureDevice(deviceKey);
    if (Object.values(device.scopes).some((review) => review?.inProgress)) {
      throw new WriteGateError('write-in-progress', 'A diagnostic run cannot begin during an active device write.');
    }
    if (device.recoveryRequired) {
      throw new WriteGateError('recovery-required', 'Recovery is required before starting another diagnostic run.');
    }
    device.diagnosticRunInProgress = true;
    device.recoveryRequired = true;
    if (!this.persist() && requirePersistence) {
      device.diagnosticRunInProgress = false;
      device.recoveryRequired = false;
      throw new WriteGateError(
        'persistence-unavailable',
        'Persistent diagnostic recovery state is unavailable. No writes were sent.',
      );
    }
  }

  completeDiagnosticRun(
    deviceKey: string,
    backup: ArrayLike<number>,
    requirePersistence = false,
  ): void {
    const key = this.validateDeviceKey(deviceKey);
    validateWriteBackup(backup);
    const device = this.devices[key];
    if (!device?.diagnosticRunInProgress) {
      throw new WriteGateError('recovery-not-in-progress', 'A diagnostic run must be active before it can be completed.');
    }
    if (Object.values(device.scopes).some((review) => review?.inProgress)) {
      throw new WriteGateError('write-in-progress', 'A diagnostic run cannot complete during an active device write.');
    }
    if (device.scopes['diagnostic-scratch']?.backupHash !== backupHash(backup)) {
      throw new WriteGateError('scope-unreviewed', 'The diagnostic run backup does not match the reviewed image.');
    }
    const previousScopes = Object.fromEntries(
      Object.entries(device.scopes).map(([scope, review]) => [scope, review ? { ...review } : review]),
    ) as typeof device.scopes;
    device.diagnosticRunInProgress = false;
    device.recoveryRequired = false;
    for (const candidate of Object.values(device.scopes)) {
      if (candidate) {
        candidate.inProgress = false;
        candidate.recoveryRequired = false;
      }
    }
    if (!this.persist() && requirePersistence) {
      device.diagnosticRunInProgress = true;
      device.recoveryRequired = true;
      device.scopes = previousScopes;
      throw new WriteGateError(
        'persistence-unavailable',
        'Persistent recovery state could not be cleared. Recovery remains required.',
      );
    }
  }

  clearRecovery(deviceKey: string, backup: ArrayLike<number>): void {
    const device = this.devices[this.validateDeviceKey(deviceKey)];
    const recoveryScope: WriteScope = device?.scopes['diagnostic-recovery']?.inProgress
      ? 'diagnostic-recovery'
      : 'master-recovery';
    this.assertCanWrite(deviceKey, recoveryScope, backup);
    const recoveryReview = device.scopes[recoveryScope];
    if (!recoveryReview?.inProgress) {
      throw new WriteGateError(
        'recovery-not-in-progress',
        'A reviewed master-recovery write must be in progress before recovery can be cleared.',
      );
    }
    device.recoveryRequired = false;
    device.diagnosticRunInProgress = false;
    for (const candidate of Object.values(device.scopes)) {
      if (candidate) {
        candidate.inProgress = false;
        candidate.recoveryRequired = false;
      }
    }
    this.persist();
  }

  /** Admits a write while recovery is required, only after an interrupted restore. */
  beginRestoreRecovery(deviceKey: string, backup: ArrayLike<number>): void {
    validateWriteBackup(backup);
    const device = this.devices[this.validateDeviceKey(deviceKey)];
    const review = device?.scopes['saved-image-restore'];
    if (!review?.recoveryRequired) {
      throw new WriteGateError('recovery-not-in-progress', 'No interrupted restore is recorded for this device.');
    }
    if (review.backupHash !== backupHash(backup)) {
      throw new WriteGateError('scope-unreviewed', 'The backup is not the pre-restore image.');
    }
    if (Object.entries(device.scopes).some(([scope, other]) =>
      other?.inProgress || (scope !== 'saved-image-restore' && other?.recoveryRequired))) {
      throw new WriteGateError('recovery-required', 'Another write or recovery is outstanding.');
    }
    review.inProgress = true;
    this.persist();
  }

  completeRestoreRecovery(deviceKey: string): void {
    const device = this.devices[this.validateDeviceKey(deviceKey)];
    const review = device?.scopes['saved-image-restore'];
    if (!review?.inProgress || !review.recoveryRequired) {
      throw new WriteGateError('recovery-not-in-progress', 'No restore recovery is in progress.');
    }
    review.inProgress = false;
    review.recoveryRequired = false;
    device.recoveryRequired = false;
    this.persist();
  }

  revoke(deviceKey: string, scope: WriteScope): void {
    const device = this.devices[this.validateDeviceKey(deviceKey)];
    if (!device) return;
    delete device.scopes[scope];
    this.persist();
  }

  private ensureDevice(deviceKey: string): DeviceGateRecord {
    const key = this.validateDeviceKey(deviceKey);
    return this.devices[key] ??= { scopes: {}, recoveryRequired: false };
  }

  private validateDeviceKey(deviceKey: string): string {
    if (typeof deviceKey !== 'string' || deviceKey.trim().length === 0) {
      throw new WriteGateError('scope-unreviewed', 'A stable device key is required for write eligibility.');
    }
    return deviceKey;
  }

  private migrateLegacy(deviceKey: string, backup: ArrayLike<number>): void {
    if (!this.legacy) return;
    const key = this.validateDeviceKey(deviceKey);
    const hash = backupHash(backup);
    const matching = SCOPES.filter((scope) => this.legacy?.scopes[scope]?.backupHash === hash);
    if (matching.length === 0) return;
    const device = this.ensureDevice(key);
    for (const scope of matching) {
      const old = this.legacy.scopes[scope];
      if (!old) continue;
      const interrupted = this.legacy.recoveryRequired || old.inProgress || old.recoveryRequired;
      const existing = device.scopes[scope];
      device.scopes[scope] = existing
        ? { ...existing, recoveryRequired: existing.recoveryRequired || interrupted }
        : { ...old, inProgress: false, recoveryRequired: interrupted };
      if (interrupted) device.recoveryRequired = true;
      delete this.legacy.scopes[scope];
    }
    if (Object.values(this.legacy.scopes).every((record) => !record)) {
      this.legacy = null;
    }
    this.persist();
  }

  private restoreScopes(
    scopes: Partial<Record<WriteScope, ReviewedScope>> | undefined,
  ): { scopes: Partial<Record<WriteScope, ReviewedScope>>; recoveryRequired: boolean } {
    const restored: Partial<Record<WriteScope, ReviewedScope>> = {};
    let recoveryRequired = false;
    for (const scope of SCOPES) {
      const record = scopes?.[scope];
      if (record && typeof record.backupHash === 'string' && typeof record.reviewedAt === 'string') {
        restored[scope] = {
          backupHash: record.backupHash,
          reviewedAt: record.reviewedAt,
          inProgress: false,
          recoveryRequired: Boolean(record.recoveryRequired || record.inProgress),
        };
        if (record.recoveryRequired || record.inProgress) recoveryRequired = true;
      }
    }
    return { scopes: restored, recoveryRequired };
  }

  private persist(): boolean {
    if (!this.storage) return false;
    try {
      this.storage.setItem(WRITE_GATE_STORAGE_KEY, JSON.stringify({
        devices: this.devices,
        ...(this.legacy ? { legacy: this.legacy } : {}),
      }));
      return true;
    } catch {
      return false;
    }
  }
}
