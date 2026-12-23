import type { MidiTransport } from '../transport';
import { REGION_START } from '../sysex';
import { readAll, readChunk } from '../sync/read-all';
import { SyncError } from '../sync/errors';
import { writeMemory } from './transport';
import { ComparisonError, traceVerification, type FailureTrace } from './trace';
import { PROBES, type Group } from './catalog';
import { MASTER_SAMPLES, readMasterImage, recoverMaster, validateMasterBackup, writeMasterByte } from './master';
import { diagnosticRunId } from './report-name';
import type { WriteGate } from '../sync/write-gate';

export interface ScratchSlots {
  setup: number;
  instrument: number;
  list: number;
  arp: number;
}
export interface TestResult {
  id: string;
  name: string;
  status: 'pass' | 'fail' | 'skipped';
  sample?: number;
  detail?: string;
  trace?: FailureTrace;
}
export interface VerificationReport {
  format: 'webmidiboard-verification-v2';
  runId: string;
  backupFile?: string;
  masterRecovery: 'not-needed' | 'verified' | 'required';
  started: string;
  finished: string;
  appVersion: string;
  appCommit: string;
  firmwareVersion: string | null;
  mode: 'hardware' | 'mock';
  slots: ScratchSlots;
  outcome: 'passed-with-limitations' | 'failed';
  scope: string;
  limitations: string[];
  results: TestResult[];
}

export function scratchOffsets(slots: ScratchSlots): Record<Group, number> {
  for (const [key, max] of Object.entries({ setup: 99, instrument: 89, list: 10, arp: 10 })) {
    const value = slots[key as Group];
    if (!Number.isInteger(value) || value < 1 || value > max) {
      throw new RangeError('Invalid scratch slot: ' + key);
    }
  }
  if (slots.list === slots.arp) throw new RangeError('Choose different MIDI and arpeggiator list slots.');
  return {
    setup: 0x20 + (slots.setup - 1) * 18,
    instrument: 0x96e + (slots.instrument - 1) * 32,
    list: 0x716 + (slots.list - 1) * 30,
    arp: 0x716 + (slots.arp - 1) * 30,
  };
}

const GROUPS: readonly Group[] = ['setup', 'instrument', 'list', 'arp'];
const SIZES: Record<Group, number> = { setup: 18, instrument: 32, list: 30, arp: 30 };

function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

function template(group: Group, baseline: Uint8Array, offset: number): Uint8Array {
  const record = baseline.slice(offset, offset + SIZES[group]);
  // Use valid list headers and populated arp slots for field probes.
  if (group === 'list') { record[0] = 28; record[1] = 0; }
  if (group === 'arp') {
    record.fill(0);
    record[0] = 16; record[1] = 99;
    record.fill(60, 2, 18);
    record[18] = 64;
    record.fill(0x88, 19, 27);
  }
  return record;
}

/**
 * Probe each source-derived field by writing a scratch record, reading it back,
 * and comparing every record byte. Stop all writes on any failure. Restore
 * each record after its group, then test and restore the master bytes. Verify
 * the complete image at the end.
 */
export async function runVerification(
  inputTransport: MidiTransport, mp2: number, slots: ScratchSlots, backup: Uint8Array,
  identity: { appVersion: string; appCommit: string; mode: 'hardware' | 'mock'; firmwareVersion?: string | null; backupFile?: string },
  gate: WriteGate,
  deviceKey: string,
  progress?: (message: string) => void,
): Promise<VerificationReport> {
  const trace = traceVerification(inputTransport);
  const transport = trace.transport;
  const started = new Date().toISOString();
  const results: TestResult[] = [];
  const report: VerificationReport = {
    format: 'webmidiboard-verification-v2', runId: diagnosticRunId(started), masterRecovery: 'not-needed', started, finished: '',
    appVersion: identity.appVersion, appCommit: identity.appCommit, mode: identity.mode,
    ...(identity.backupFile ? { backupFile: identity.backupFile } : {}),
    firmwareVersion: identity.firmwareVersion && /^\d{1,3}(?:\.\d{1,3}){0,2}$/.test(identity.firmwareVersion)
      ? identity.firmwareVersion : null,
    slots: { ...slots }, outcome: 'failed', results,
    scope: 'Source-derived scratch-record storage and MIDI read-back, using sampled values.',
    limitations: [
      'Does not observe the panel, runtime MIDI output, or editor codecs.',
      'Setup positions P3–P9 and P15–P19 have no stored fields.',
      'Master checks verify stored bytes. The active SysEx ID may change at panel save or power-up.',
      'A disconnected master test requires guarded recovery on the same isolated unit.',

      'Only main-bank scratch records are exercised. Auxiliary banks and all slots are not tested.',
      'List capture, item operations, protect switch behavior and physical controls require separate checks.',
      'A failed or interrupted run may leave a scratch record changed. Keep the saved backup.',
    ],
  };
  const pending: TestResult[] = [];
  for (const p of PROBES) {
    if (p.unavailable) {
      pending.push({ id: p.group + '.' + p.id, name: p.name, status: 'skipped', detail: p.unavailable });
    } else {
      for (const sample of p.samples) {
        pending.push({ id: p.group + '.' + p.id, name: p.name, sample, status: 'skipped' });
      }
    }
  }
  for (const group of GROUPS) pending.push({
    id: group + '.restore', name: 'Restore ' + group + ' scratch record', status: 'skipped',
  });
  pending.push({ id: 'scratch.image', name: 'Full image after scratch restoration', status: 'skipped' });
  for (const key of ['MP1', 'MP2'] as const) {
    for (const sample of MASTER_SAMPLES[key]) {
      pending.push({ id: 'master.' + key, name: key + ' stored value', sample, status: 'skipped' });
    }
  }
  pending.push({ id: 'master.restore', name: 'Restore master settings', status: 'skipped' });
  pending.push({ id: 'image.restore', name: 'Full image restoration', status: 'skipped' });
  results.push(...pending);
  let active: TestResult | undefined;
  let masterStarted = false;
  let writeStarted = false;
  let gateStarted = false;
  let phase: 'write' | 'read' | undefined;
  const baseline = Uint8Array.from(backup);
  try {
    const offsets = scratchOffsets(slots);
    validateMasterBackup(baseline);
    gate.beginWrite(deviceKey, 'diagnostic-scratch', baseline);
    gateStarted = true;
    progress?.('Checking the prepared baseline…');
    const current = await readAll(transport, { mp2 });
    if (!equal(current, baseline)) throw new Error('Memory changed since preparation. No writes sent.');
    for (const group of GROUPS) {
      const offset = offsets[group], address = REGION_START + offset;
      const original = baseline.slice(offset, offset + SIZES[group]);
      for (const p of PROBES.filter((candidate) => candidate.group === group && candidate.apply)) {
        for (const sample of p.samples) {
          active = results.find((r) => r.id === group + '.' + p.id && r.sample === sample);
          if (!active) throw new Error('Missing test result.');
          progress?.('Testing ' + active.id + ' (' + sample + ')');
          const expected = template(group, baseline, offset);
          p.apply!(expected, sample);
          phase = 'write';
          writeStarted = true;
          await writeMemory(transport, address, expected, mp2);
          phase = 'read';
          const actual = await readChunk(transport, address, expected.length, mp2, 2000);
          if (!equal(expected, actual)) throw new ComparisonError('Scratch record read-back differs.', expected, actual);
          active.status = 'pass';
          phase = undefined;
          active = undefined;
        }
      }
      active = results.find((r) => r.id === group + '.restore');
      progress?.('Restoring ' + group + ' scratch record…');
      phase = 'write';
      writeStarted = true;
      await writeMemory(transport, address, original, mp2);
      phase = 'read';
      const restored = await readChunk(transport, address, original.length, mp2, 2000);
      if (!equal(original, restored)) throw new ComparisonError('Scratch record restoration differs.', original, restored);
      active!.status = 'pass';
      phase = undefined;
      active = undefined;
    }
    active = results.find((r) => r.id === 'scratch.image');
    progress?.('Verifying the restored scratch image…');
    const scratchImage = await readAll(transport, { mp2 });
    if (!equal(baseline, scratchImage)) {
      throw new ComparisonError('Full memory image differs from the backup.', baseline, scratchImage);
    }
    active!.status = 'pass';
    active = undefined;
    let expected: Uint8Array = Uint8Array.from(baseline);
    for (const key of ['MP1', 'MP2'] as const) {
      for (const sample of MASTER_SAMPLES[key]) {
        active = results.find((r) => r.id === 'master.' + key && r.sample === sample);
        if (!active) throw new Error('Missing master result.');
        progress?.('Testing ' + key + ' (' + sample + ')');
        masterStarted = true;
        writeStarted = true;
        report.masterRecovery = 'required';
        expected = await writeMasterByte(transport, mp2, baseline, expected, key === 'MP1' ? 30 : 31, sample);
        active.status = 'pass';
        active = undefined;
      }
    }
    active = results.find((r) => r.id === 'master.restore');
    progress?.('Restoring master settings…');
    gate.finishWrite(deviceKey, 'diagnostic-scratch');
    gate.reviewBackup(deviceKey, 'master-recovery', baseline, true);
    gate.beginWrite(deviceKey, 'master-recovery', baseline);
    try {
      await recoverMaster(transport, mp2, baseline);
      gate.finishWrite(deviceKey, 'master-recovery');
    } catch (error) {
      gate.markUncertain(deviceKey, 'master-recovery');
      throw error;
    }
    active!.status = 'pass';
    active = undefined;
    report.masterRecovery = 'verified';
    active = results.find((r) => r.id === 'image.restore');
    const finalImage = await readMasterImage(transport, mp2, baseline);
    if (!equal(baseline, finalImage)) {
      throw new ComparisonError('Full memory image differs from the backup.', baseline, finalImage);
    }
    active!.status = 'pass';
    report.outcome = 'passed-with-limitations';
    gate.finishWrite(deviceKey, 'diagnostic-scratch');
  } catch (error) {
    if (writeStarted) gate.markUncertain(deviceKey, 'diagnostic-scratch');
    else if (gateStarted) gate.finishWrite(deviceKey, 'diagnostic-scratch');
    const message = error instanceof Error ? error.message : '';
    const detail = message === 'A valid v3 backup with legal master settings is required.' ||
      message === 'Memory changed since preparation. No writes sent.' ||
      message === 'Scratch record read-back differs.' ||
      message === 'Scratch record restoration differs.' ||
      message === 'Full memory image differs from the backup.'
      ? message : phase === 'write' && message === 'Write acknowledgement timed out.'
        ? 'Write acknowledgement timed out. The write may have reached the device.'
        : phase === 'write' && message === 'Unexpected device reply during write.'
          ? 'Unexpected device reply while waiting for the write acknowledgement. The write may have reached the device.'
        : phase === 'read' && error instanceof SyncError && error.code === 'timeout'
          ? 'Read-back timed out after the write acknowledgement.'
          : 'Communication or verification failed. Inspect the device before recovery.';
    const failureTrace = trace.failure(error, (active?.id ?? 'preflight') + (phase ? ' / ' + phase : ''));
    if (active) { active.status = 'fail'; active.detail = detail; active.trace = failureTrace; }
    else results.unshift({ id: 'preflight', name: 'Verification setup', status: 'fail', detail, trace: failureTrace });
    // An ACK may be lost after the device has written. Attempt recovery only
    // after a fresh complete image proves a master-only, allowed transition.
    if (masterStarted && transport.state === 'ready') {
      try {
        progress?.('Checking whether guarded master restoration is possible…');
        gate.reviewBackup(deviceKey, 'master-recovery', baseline, true);
        gate.beginWrite(deviceKey, 'master-recovery', baseline);
        await recoverMaster(transport, mp2, baseline);
        report.masterRecovery = 'verified';
        gate.clearRecovery(deviceKey, baseline);
        for (const id of ['master.restore', 'image.restore']) {
          const result = results.find((r) => r.id === id)!;
          if (result.status !== 'fail') result.status = 'pass';
        }
      } catch {
        gate.markUncertain(deviceKey, 'master-recovery');
        report.masterRecovery = 'required';
      }
    }
    for (const result of results) {
      if (result.status === 'skipped' && !result.detail) result.detail = 'Run stopped before this test.';
    }
  } finally {
    trace.stop();
  }
  report.finished = new Date().toISOString();
  return report;
}

export function reportFile(report: VerificationReport): string {
  return JSON.stringify(report, null, 2) + '\n';
}
