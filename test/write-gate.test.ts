import { describe, expect, it } from 'vitest';
import {
  backupHash,
  WRITE_GATE_STORAGE_KEY,
  WriteGate,
  WriteGateError,
} from '../src/sync';
import { CHECKSUM_COVERED, CHECKSUM_OFFSET, computeNvrsumRange, REGION_SIZE } from '../src/sysex';

function validBackup(seed = 0): Uint8Array {
  const backup = new Uint8Array(REGION_SIZE);
  for (let i = 0; i < CHECKSUM_COVERED; i++) backup[i] = (i + seed) & 0xff;
  backup[0x1f] = 0x32;
  backup.set([0x4b, 0x4d, 0x53, 0x49], 8110);
  const checksum = computeNvrsumRange(backup, 0, CHECKSUM_COVERED);
  backup[CHECKSUM_OFFSET] = checksum & 0xff;
  backup[CHECKSUM_OFFSET + 1] = checksum >> 8;
  return backup;
}

function expectGateError(action: () => void, code: string): void {
  try {
    action();
    throw new Error('Expected WriteGateError');
  } catch (error) {
    expect(error).toBeInstanceOf(WriteGateError);
    expect((error as WriteGateError).code).toBe(code);
  }
}

describe('write gates', () => {
  it('fails closed for missing, invalid and unacknowledged backups', () => {
    const gate = new WriteGate(null);

    expectGateError(() => gate.reviewBackup('ordinary-save', null, true), 'backup-missing');
    expectGateError(() => gate.reviewBackup('ordinary-save', new Uint8Array(8191), true), 'backup-missing');
    expectGateError(() => gate.reviewBackup('ordinary-save', new Uint8Array(REGION_SIZE), true), 'backup-invalid');
    expectGateError(() => gate.reviewBackup('ordinary-save', validBackup(), false), 'acknowledgment-missing');
    expectGateError(() => gate.assertCanWrite('ordinary-save'), 'scope-unreviewed');
  });

  it('tracks reviewed eligibility by scope and cannot let diagnostics enable ordinary saves', () => {
    const gate = new WriteGate(null);
    const backup = validBackup();

    gate.reviewBackup('diagnostic-scratch', backup, true);
    gate.assertCanWrite('diagnostic-scratch', backup);
    expectGateError(() => gate.assertCanWrite('ordinary-save', backup), 'scope-unreviewed');
  });

  it('matches backups and rejects unavailable or changed storage state safely', () => {
    const first = validBackup();
    const changed = validBackup(1);
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    };
    const gate = new WriteGate(storage);
    gate.reviewBackup('ordinary-save', first, true);

    expectGateError(() => gate.assertCanWrite('ordinary-save', changed), 'scope-unreviewed');

    const reloaded = new WriteGate(storage);
    reloaded.assertCanWrite('ordinary-save', first);
    expect(values.has(WRITE_GATE_STORAGE_KEY)).toBe(true);
    expect(backupHash(first)).not.toBe(backupHash(changed));

    const unavailable = new WriteGate(null);
    expect(unavailable.state.storageAvailable).toBe(false);
    expectGateError(() => unavailable.assertCanWrite('ordinary-save'), 'scope-unreviewed');
  });

  it('blocks ordinary writes after an uncertain write and permits only recovery state', () => {
    const gate = new WriteGate(null);
    const backup = validBackup();
    gate.reviewBackup('diagnostic-scratch', backup, true);
    gate.beginWrite('diagnostic-scratch', backup);
    gate.markUncertain('diagnostic-scratch');

    expect(gate.state.recoveryRequired).toBe(true);
    expectGateError(() => gate.assertCanWrite('diagnostic-scratch', backup), 'recovery-required');
    expectGateError(() => gate.clearRecovery(backup), 'scope-unreviewed');

    gate.reviewBackup('master-recovery', backup, true);
    expectGateError(() => gate.clearRecovery(backup), 'recovery-not-in-progress');
    gate.beginWrite('master-recovery', backup);
    gate.clearRecovery(backup);
    expect(gate.state.recoveryRequired).toBe(false);
    gate.assertCanWrite('diagnostic-scratch', backup);
  });

  it('rejects concurrent writes across reviewed scopes', () => {
    const gate = new WriteGate(null);
    const backup = validBackup();
    gate.reviewBackup('ordinary-save', backup, true);
    gate.reviewBackup('diagnostic-scratch', backup, true);
    gate.beginWrite('ordinary-save', backup);

    expectGateError(() => gate.beginWrite('diagnostic-scratch', backup), 'write-in-progress');
    expectGateError(() => gate.reviewBackup('diagnostic-scratch', backup, true), 'write-in-progress');
    expect(gate.state.scopes['ordinary-save']?.inProgress).toBe(true);
  });

  it('requires recovery after an interrupted persisted write and restores the global flag', () => {
    const backup = validBackup();
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    };
    const gate = new WriteGate(storage);
    gate.reviewBackup('ordinary-save', backup, true);
    gate.beginWrite('ordinary-save', backup);

    const reloaded = new WriteGate(storage);
    expect(reloaded.state.recoveryRequired).toBe(true);
    expectGateError(() => reloaded.assertCanWrite('ordinary-save', backup), 'recovery-required');

    values.set(WRITE_GATE_STORAGE_KEY, JSON.stringify({
      scopes: {},
      recoveryRequired: true,
    }));
    expect(new WriteGate(storage).state.recoveryRequired).toBe(true);
  });

  it('exports a typed gate error', () => {
    expect(new WriteGateError('backup-missing', 'missing').code).toBe('backup-missing');
  });
});
