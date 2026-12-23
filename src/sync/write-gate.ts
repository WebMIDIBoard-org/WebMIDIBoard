// Backup and write eligibility for live device operations.
// Eligibility is scoped: a diagnostic opt-in never enables ordinary saves.

import { nvrsumMatches, REGION_SIZE } from '../sysex';
import { V3_KMSI_OFFSET } from './read-all';

export type WriteScope =
  | 'ordinary-save'
  | 'diagnostic-scratch'
  | 'master-recovery';

export type WriteGateErrorCode =
  | 'backup-missing'
  | 'backup-invalid'
  | 'acknowledgment-missing'
  | 'scope-unreviewed'
  | 'recovery-required'
  | 'write-in-progress'
  | 'recovery-not-in-progress';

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
  scopes: Partial<Record<WriteScope, Readonly<ReviewedScope>>>;
  storageAvailable: boolean;
  recoveryRequired: boolean;
}

export const WRITE_GATE_STORAGE_KEY = 'webmidiboard.write-gate.v1';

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

export class WriteGate {
  private readonly storage: WriteGateStorage | null;
  private readonly scopes: Partial<Record<WriteScope, ReviewedScope>> = {};
  private recoveryRequired = false;

  constructor(storage: WriteGateStorage | null = localStorageWriteGateStorage()) {
    this.storage = storage;
    if (!storage) return;
    try {
      const saved = JSON.parse(storage.getItem(WRITE_GATE_STORAGE_KEY) ?? '{}') as {
        scopes?: Partial<Record<WriteScope, ReviewedScope>>;
        recoveryRequired?: boolean;
      };
      this.recoveryRequired = Boolean(saved.recoveryRequired);
      for (const scope of ['ordinary-save', 'diagnostic-scratch', 'master-recovery'] as const) {
        const record = saved.scopes?.[scope];
        if (record && typeof record.backupHash === 'string'
            && typeof record.reviewedAt === 'string') {
          this.scopes[scope] = {
            backupHash: record.backupHash,
            reviewedAt: record.reviewedAt,
            inProgress: false,
            recoveryRequired: Boolean(record.recoveryRequired),
          };
          if (record.inProgress || record.recoveryRequired) this.recoveryRequired = true;
        }
      }
    } catch {
      // Corrupt storage is fail-safe and leaves no persisted eligibility.
    }
  }

  get state(): WriteGateState {
    return {
      scopes: Object.fromEntries(
        Object.entries(this.scopes).map(([scope, record]) => [scope, { ...record }]),
      ),
      storageAvailable: this.storage !== null,
      recoveryRequired: this.recoveryRequired,
    };
  }

  reviewBackup(
    scope: WriteScope,
    backup: ArrayLike<number> | null | undefined,
    acknowledged: boolean,
  ): void {
    if (Object.values(this.scopes).some((review) => review?.inProgress)) {
      throw new WriteGateError('write-in-progress', 'A backup cannot be reviewed during an active device write.');
    }
    if (this.recoveryRequired && scope !== 'master-recovery') {
      throw new WriteGateError(
        'recovery-required',
        'Recovery is required after an uncertain write before ordinary or other diagnostic writes.',
      );
    }
    if (!backup) {
      throw new WriteGateError('backup-missing', 'A validated full backup is required.');
    }
    validateWriteBackup(backup);
    if (!acknowledged) {
      throw new WriteGateError(
        'acknowledgment-missing',
        'Explicitly acknowledge the saved backup before writes.',
      );
    }
    this.scopes[scope] = {
      backupHash: backupHash(backup),
      reviewedAt: new Date().toISOString(),
      inProgress: false,
      recoveryRequired: false,
    };
    this.persist();
  }

  assertCanWrite(scope: WriteScope, backup?: ArrayLike<number>): void {
    if (this.recoveryRequired && scope !== 'master-recovery') {
      throw new WriteGateError('recovery-required', 'Recovery is required after an uncertain write.');
    }
    const review = this.scopes[scope];
    if (!review) {
      throw new WriteGateError('scope-unreviewed', `The ${scope} write scope has not been reviewed.`);
    }
    if (backup) {
      validateWriteBackup(backup);
      if (review.backupHash !== backupHash(backup)) {
        throw new WriteGateError('scope-unreviewed', 'The reviewed backup does not match this image.');
      }
    }
  }

  beginWrite(scope: WriteScope, backup?: ArrayLike<number>): void {
    this.assertCanWrite(scope, backup);
    if (Object.values(this.scopes).some((review) => review?.inProgress)) {
      throw new WriteGateError('write-in-progress', 'Another device write is already in progress.');
    }
    const review = this.scopes[scope];
    if (!review) return;
    review.inProgress = true;
    this.persist();
  }

  finishWrite(scope: WriteScope): void {
    const review = this.scopes[scope];
    if (!review) return;
    review.inProgress = false;
    review.recoveryRequired = false;
    this.persist();
  }

  markUncertain(scope: WriteScope): void {
    const review = this.scopes[scope];
    if (review) {
      review.inProgress = false;
      review.recoveryRequired = true;
    }
    this.recoveryRequired = true;
    this.persist();
  }

  clearRecovery(backup: ArrayLike<number>): void {
    this.assertCanWrite('master-recovery', backup);
    const recoveryReview = this.scopes['master-recovery'];
    if (!recoveryReview?.inProgress) {
      throw new WriteGateError(
        'recovery-not-in-progress',
        'A reviewed master-recovery write must be in progress before recovery can be cleared.',
      );
    }
    this.recoveryRequired = false;
    for (const candidate of Object.values(this.scopes)) {
      if (candidate) {
        candidate.inProgress = false;
        candidate.recoveryRequired = false;
      }
    }
    this.persist();
  }

  revoke(scope: WriteScope): void {
    delete this.scopes[scope];
    this.persist();
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(WRITE_GATE_STORAGE_KEY, JSON.stringify({
        scopes: this.scopes,
        recoveryRequired: this.recoveryRequired,
      }));
    } catch {
      // Storage failure leaves only the current in-memory state.
    }
  }
}
