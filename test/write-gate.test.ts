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
  const device = 'device-a';

  it('fails closed for missing, invalid and unacknowledged backups', () => {
    const gate = new WriteGate(null);

    expectGateError(() => gate.reviewBackup(device, 'ordinary-save', null, true), 'backup-missing');
    expectGateError(() => gate.reviewBackup(device, 'ordinary-save', new Uint8Array(8191), true), 'backup-missing');
    expectGateError(() => gate.reviewBackup(device, 'ordinary-save', new Uint8Array(REGION_SIZE), true), 'backup-invalid');
    expectGateError(() => gate.reviewBackup(device, 'ordinary-save', validBackup(), false), 'acknowledgment-missing');
    expectGateError(() => gate.assertCanWrite(device, 'ordinary-save'), 'scope-unreviewed');
  });

  it('tracks reviewed eligibility by scope and cannot let diagnostics enable ordinary saves', () => {
    const gate = new WriteGate(null);
    const backup = validBackup();

    gate.reviewBackup(device, 'diagnostic-scratch', backup, true);
    gate.assertCanWrite(device, 'diagnostic-scratch', backup);
    expectGateError(() => gate.assertCanWrite(device, 'ordinary-save', backup), 'scope-unreviewed');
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
    gate.reviewBackup(device, 'ordinary-save', first, true);

    expectGateError(() => gate.assertCanWrite(device, 'ordinary-save', changed), 'scope-unreviewed');

    const reloaded = new WriteGate(storage);
    reloaded.assertCanWrite(device, 'ordinary-save', first);
    expect(values.has(WRITE_GATE_STORAGE_KEY)).toBe(true);
    expect(backupHash(first)).not.toBe(backupHash(changed));

    const unavailable = new WriteGate(null);
    expect(unavailable.state.storageAvailable).toBe(false);
    expectGateError(() => unavailable.assertCanWrite(device, 'ordinary-save'), 'scope-unreviewed');
  });

  it('blocks ordinary writes after an uncertain write and permits only recovery state', () => {
    const gate = new WriteGate(null);
    const backup = validBackup();
    gate.reviewBackup(device, 'diagnostic-scratch', backup, true);
    gate.beginWrite(device, 'diagnostic-scratch', backup);
    gate.markUncertain(device, 'diagnostic-scratch');

    expect(gate.state.devices[device]?.recoveryRequired).toBe(true);
    expectGateError(() => gate.assertCanWrite(device, 'diagnostic-scratch', backup), 'recovery-required');
    expectGateError(() => gate.clearRecovery(device, backup), 'scope-unreviewed');

    gate.reviewBackup(device, 'master-recovery', backup, true);
    expectGateError(() => gate.clearRecovery(device, backup), 'recovery-not-in-progress');
    gate.beginWrite(device, 'master-recovery', backup);
    gate.clearRecovery(device, backup);
    expect(gate.state.devices[device]?.recoveryRequired).toBe(false);
    gate.assertCanWrite(device, 'diagnostic-scratch', backup);
  });

  it('allows only the separately reviewed diagnostic recovery scope after uncertainty', () => {
    const gate = new WriteGate(null);
    const backup = validBackup();
    gate.reviewBackup(device, 'diagnostic-scratch', backup, true);
    gate.beginWrite(device, 'diagnostic-scratch', backup);
    gate.markUncertain(device, 'diagnostic-scratch');

    expectGateError(() => gate.assertCanWrite(device, 'diagnostic-scratch', backup), 'recovery-required');
    gate.reviewBackup(device, 'diagnostic-recovery', backup, true);
    gate.assertCanWrite(device, 'diagnostic-recovery', backup);
    expectGateError(() => gate.assertCanWrite(device, 'ordinary-save', backup), 'recovery-required');
    gate.beginWrite(device, 'diagnostic-recovery', backup);
    gate.clearRecovery(device, backup);

    expect(gate.state.devices[device]?.recoveryRequired).toBe(false);
    expect(gate.state.devices[device]?.scopes['diagnostic-recovery']?.inProgress).toBe(false);
  });

  it('keeps recovery requirements isolated by device identity', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    };
    const gate = new WriteGate(storage);
    const backupA = validBackup();
    const backupB = Uint8Array.from(backupA);
    gate.reviewBackup('device-a', 'ordinary-save', backupA, true);
    gate.beginWrite('device-a', 'ordinary-save', backupA);
    gate.markUncertain('device-a', 'ordinary-save');

    gate.reviewBackup('device-b', 'ordinary-save', backupB, true);
    gate.beginWrite('device-b', 'ordinary-save', backupB);
    gate.markUncertain('device-b', 'ordinary-save');
    gate.reviewBackup('device-b', 'master-recovery', backupB, true);
    gate.beginWrite('device-b', 'master-recovery', backupB);
    gate.clearRecovery('device-b', backupB);

    expect(gate.state.devices['device-a']?.recoveryRequired).toBe(true);
    expect(gate.state.devices['device-b']?.recoveryRequired).toBe(false);
    expect(gate.state.devices['device-a']?.recoveryRequired).toBe(true);
    expectGateError(
      () => gate.assertCanWrite('device-a', 'ordinary-save', backupA),
      'recovery-required',
    );
    const afterDeviceBRecovery = new WriteGate(storage);
    expect(afterDeviceBRecovery.state.devices['device-a']?.recoveryRequired).toBe(true);
    expect(afterDeviceBRecovery.state.devices['device-b']?.recoveryRequired).toBe(false);
    gate.reviewBackup('device-a', 'master-recovery', backupA, true);
    gate.beginWrite('device-a', 'master-recovery', backupA);
    gate.clearRecovery('device-a', backupA);
    expect(gate.state.devices['device-a']?.recoveryRequired).toBe(false);
    expect(gate.state.devices['device-b']?.recoveryRequired).toBe(false);

    const reloaded = new WriteGate(storage);
    expect(reloaded.state.devices['device-a']?.recoveryRequired).toBe(false);
    expect(reloaded.state.devices['device-b']?.recoveryRequired).toBe(false);
  });

  it('rejects concurrent writes across reviewed scopes', () => {
    const gate = new WriteGate(null);
    const backup = validBackup();
    gate.reviewBackup(device, 'ordinary-save', backup, true);
    gate.reviewBackup(device, 'diagnostic-scratch', backup, true);
    gate.beginWrite(device, 'ordinary-save', backup);

    expectGateError(() => gate.beginWrite(device, 'diagnostic-scratch', backup), 'write-in-progress');
    expectGateError(() => gate.reviewBackup(device, 'diagnostic-scratch', backup, true), 'write-in-progress');
    expect(gate.state.devices[device]?.scopes['ordinary-save']?.inProgress).toBe(true);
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
    gate.reviewBackup(device, 'ordinary-save', backup, true);
    gate.beginWrite(device, 'ordinary-save', backup);

    const reloaded = new WriteGate(storage);
    expect(reloaded.state.devices[device]?.recoveryRequired).toBe(true);
    expectGateError(() => reloaded.assertCanWrite(device, 'ordinary-save', backup), 'recovery-required');

  });

  it('keeps a diagnostic run recovery-required between writes and after reload', () => {
    const backup = validBackup();
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    };
    const gate = new WriteGate(storage);
    gate.reviewBackup(device, 'diagnostic-scratch', backup, true);
    gate.reviewBackup(device, 'master-recovery', backup, true);

    gate.beginDiagnosticRun(device, backup);
    gate.beginWrite(device, 'diagnostic-scratch', backup);
    gate.finishWrite(device, 'diagnostic-scratch');
    expect(gate.state.devices[device]?.recoveryRequired).toBe(true);

    const reloaded = new WriteGate(storage);
    expect(reloaded.state.devices[device]?.recoveryRequired).toBe(true);
    expectGateError(
      () => reloaded.assertCanWrite(device, 'diagnostic-scratch', backup),
      'recovery-required',
    );
    expectGateError(
      () => reloaded.assertCanWrite(device, 'ordinary-save', backup),
      'recovery-required',
    );
    reloaded.reviewBackup(device, 'master-recovery', backup, true);
    reloaded.beginWrite(device, 'master-recovery', backup);
    reloaded.clearRecovery(device, backup);
    expect(reloaded.state.devices[device]?.recoveryRequired).toBe(false);
    expect(() => reloaded.assertCanWrite(device, 'diagnostic-scratch', backup)).not.toThrow();

    gate.completeDiagnosticRun(device, backup);
    expect(gate.state.devices[device]?.recoveryRequired).toBe(false);
    expect(new WriteGate(storage).state.devices[device]?.recoveryRequired).toBe(false);
  });

  it('refuses a hardware diagnostic run when its recovery marker cannot be persisted', () => {
    const backup = validBackup();
    const storage = {
      getItem: () => null,
      setItem: () => { throw new Error('storage unavailable'); },
      removeItem: () => {},
    };
    const gate = new WriteGate(storage);
    gate.reviewBackup(device, 'diagnostic-scratch', backup, true);

    expectGateError(
      () => gate.beginDiagnosticRun(device, backup, true),
      'persistence-unavailable',
    );
    expect(gate.state.devices[device]?.recoveryRequired).toBe(false);
  });

  it('migrates older interrupted state only when its reviewed backup matches', () => {
    const backup = validBackup();
    const values = new Map<string, string>([[
      WRITE_GATE_STORAGE_KEY,
      JSON.stringify({
        scopes: {
          'diagnostic-scratch': {
            backupHash: backupHash(backup),
            reviewedAt: '2026-01-01T00:00:00.000Z',
            inProgress: true,
            recoveryRequired: false,
          },
        },
        recoveryRequired: true,
      }),
    ]]);
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    };
    const gate = new WriteGate(storage);

    expectGateError(
      () => gate.assertCanWrite('device-a', 'diagnostic-scratch', backup),
      'recovery-required',
    );
    expect(gate.state.devices['device-a']?.recoveryRequired).toBe(true);
    expect(new WriteGate(storage).state.devices['device-a']?.recoveryRequired).toBe(true);
    expect(new WriteGate(storage).state.devices['device-b']).toBeUndefined();
  });

  it('exports a typed gate error', () => {
    expect(new WriteGateError('backup-missing', 'missing').code).toBe('backup-missing');
  });
});
