import type { MidiTransport } from '../transport';
import { REGION_START, CHECKSUM_OFFSET, computeNvrsumRange, nvrsumMatches } from '../sysex';
import { readAll, VERIFICATION_READ_CHUNK_SIZE } from '../sync/read-all';
import { RegionWriteError, writeRegion } from '../sync/write-region';
import type { WriteGate } from '../sync/write-gate';
import { ComparisonError, traceVerification, type FailureTrace } from './trace';
import { PROBES, type Group, type Probe } from './catalog';
import { MASTER_SAMPLES, readMasterImage, recoverMaster, validateMasterBackup, writeMasterByte } from './master';
import { diagnosticRunId } from './report-name';
import { encodeProbeModel } from './codec-check';

export interface ScratchSlots {
  setup: number;
  instrument: number;
  list: number;
  arp: number;
}

export type DiagnosticCheck = 'codec' | 'production-write';
export type VerificationPhase = 'codec' | 'write' | 'read-back' | 'restore';
export type VerificationCoverage = 'boundaries' | 'all';

export interface VerificationOptions {
  checks?: readonly DiagnosticCheck[];
  coverage?: VerificationCoverage;
}

export interface TestResult {
  id: string;
  name: string;
  status: 'pass' | 'fail' | 'skipped';
  check: DiagnosticCheck;
  phase: VerificationPhase;
  sample?: number;
  detail?: string;
  trace?: FailureTrace;
}

export interface VerificationReport {
  format: 'webmidiboard-verification-v3';
  runId: string;
  backupFile?: string;
  checks: DiagnosticCheck[];
  coverage: VerificationCoverage;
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
const DEFAULT_OPTIONS: Required<VerificationOptions> = {
  checks: ['codec', 'production-write'],
  coverage: 'boundaries',
};

function equal(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function template(
  group: Group,
  baseline: Uint8Array,
  offset: number,
  codecSafe = false,
): Uint8Array {
  const record = baseline.slice(offset, offset + SIZES[group]);
  if (codecSafe) {
    record.fill(0x55);
    if (group === 'setup') {
      record.set([2, 3, 4, 5, 6, 7, 8, 9], 0);
      record[8] = 39;
      record[9] = 51;
      record[15] = 0x55;
      record[16] = 0x4f;
      record[17] = 85;
    }
    if (group === 'instrument') record[3] = 0x05;
    if (group === 'list') { record[0] = 28; record[1] = 5; }
  }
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

function withRecord(image: Uint8Array, offset: number, record: Uint8Array): Uint8Array {
  const next = Uint8Array.from(image);
  next.set(record, offset);
  const checksum = computeNvrsumRange(next, 0, CHECKSUM_OFFSET);
  next[CHECKSUM_OFFSET] = checksum & 0xff;
  next[CHECKSUM_OFFSET + 1] = checksum >> 8;
  return next;
}

function result(
  check: DiagnosticCheck,
  id: string,
  name: string,
  phase: VerificationPhase,
  sample?: number,
  status: TestResult['status'] = 'skipped',
  detail?: string,
): TestResult {
  return {
    check, id, name, phase, status,
    ...(sample === undefined ? {} : { sample }),
    ...(detail ? { detail } : {}),
  };
}

function findResult(
  results: TestResult[],
  check: DiagnosticCheck,
  id: string,
  sample?: number,
): TestResult {
  const found = results.find(item =>
    item.check === check && item.id === id && item.sample === sample,
  );
  if (!found) throw new Error(`Missing ${check} result ${id}${sample === undefined ? '' : `:${sample}`}.`);
  return found;
}

function boundarySamples(probe: Probe, coverage: VerificationCoverage): readonly number[] {
  return coverage === 'all'
    ? probe.samples
    : [...new Set([probe.samples[0], probe.samples.at(-1)!])];
}

function writeFailurePhase(error: unknown, fallback: VerificationPhase): VerificationPhase {
  if (error instanceof RegionWriteError && error.code === 'preflight') return 'write';
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('Read-back mismatch') || message.startsWith('Read timed out')) return 'read-back';
  return fallback;
}

function validateCodecImage(image: Uint8Array): void {
  if (image.length !== 8192 || !nvrsumMatches(image) ||
      String.fromCharCode(...image.subarray(8110, 8114)) !== 'KMSI') {
    throw new Error('A valid v3 8192-byte backup is required.');
  }
}

function appendFailure(
  trace: ReturnType<typeof traceVerification>,
  target: TestResult,
  error: unknown,
  phase: VerificationPhase,
  detail?: string,
): void {
  target.status = 'fail';
  target.phase = phase;
  target.detail = detail ?? (error instanceof Error ? error.message : String(error));
  target.trace = trace.failure(error, `${target.id} / ${phase}`);
}

/**
 * Run the selected offline codec comparisons and guarded production-write
 * checks. Codec expectations come from the independent probe catalog.
 */
export async function runVerification(
  inputTransport: MidiTransport,
  mp2: number,
  slots: ScratchSlots,
  backup: Uint8Array,
  identity: {
    appVersion: string;
    appCommit: string;
    mode: 'hardware' | 'mock';
    firmwareVersion?: string | null;
    backupFile?: string;
  },
  gate: WriteGate,
  deviceKey: string,
  progress?: (message: string) => void,
  requestedOptions: VerificationOptions = {},
): Promise<VerificationReport> {
  const trace = traceVerification(inputTransport);
  const transport = trace.transport;
  const started = new Date().toISOString();
  const checks = [...new Set(requestedOptions.checks ?? DEFAULT_OPTIONS.checks)];
  const coverage = requestedOptions.coverage ?? DEFAULT_OPTIONS.coverage;
  const baseline = Uint8Array.from(backup);
  const results: TestResult[] = [];
  const report: VerificationReport = {
    format: 'webmidiboard-verification-v3',
    runId: diagnosticRunId(started),
    ...(identity.backupFile ? { backupFile: identity.backupFile } : {}),
    checks,
    coverage,
    masterRecovery: 'not-needed',
    started,
    finished: '',
    appVersion: identity.appVersion,
    appCommit: identity.appCommit,
    firmwareVersion: identity.firmwareVersion && /^\d{1,3}(?:\.\d{1,3}){0,2}$/.test(identity.firmwareVersion)
      ? identity.firmwareVersion : null,
    mode: identity.mode,
    slots: { ...slots },
    outcome: 'failed',
    scope: checks.includes('production-write')
      ? `Independent codec comparisons and ${coverage}-coverage production writes on selected scratch records.`
      : 'Independent codec comparisons on selected scratch-record templates; no device writes.',
    limitations: [
      'Does not observe the panel, runtime MIDI output, or physical controls.',
      'Setup positions P3–P9 and P15–P19 have no stored fields.',
      'Only selected main-bank scratch records are exercised. Auxiliary banks and all slots are not tested.',
      'A failed or interrupted live write requires inspection and recovery before further checks.',
      ...(checks.includes('production-write') ? [
        'Master checks verify stored bytes. The active SysEx ID may change at panel save or power-up.',
        'A disconnected master test requires guarded recovery on the same isolated unit.',
      ] : []),
    ],
    results,
  };

  for (const probe of PROBES) {
    if (probe.group === 'master') continue;
    if (checks.includes('codec')) {
      if (probe.unavailable) {
        results.push(result('codec', `${probe.group}.${probe.id}`, probe.name, 'codec',
          undefined, 'skipped', probe.unavailable));
      } else {
        for (const sample of probe.samples) {
          results.push(result('codec', `${probe.group}.${probe.id}`, probe.name, 'codec', sample));
        }
      }
    }
    if (checks.includes('production-write')) {
      if (probe.unavailable) {
        results.push(result('production-write', `${probe.group}.${probe.id}`, probe.name, 'write',
          undefined, 'skipped', probe.unavailable));
      } else if (probe.apply) {
        for (const sample of boundarySamples(probe, coverage)) {
          results.push(result('production-write', `${probe.group}.${probe.id}`, probe.name, 'write', sample));
        }
      }
    }
  }
  if (checks.includes('production-write')) {
    for (const group of GROUPS) {
      results.push(result('production-write', `${group}.restore`, `Restore ${group} scratch record`, 'restore'));
    }
    results.push(result('production-write', 'scratch.image', 'Full image after scratch restoration', 'read-back'));
    for (const key of ['MP1', 'MP2'] as const) {
      for (const sample of MASTER_SAMPLES[key]) {
        results.push(result('production-write', `master.${key}`, `${key} stored value`, 'write', sample));
      }
    }
    results.push(result('production-write', 'master.restore', 'Restore master settings', 'restore'));
    results.push(result('production-write', 'image.restore', 'Full image restoration', 'read-back'));
  }

  let offsets: Record<Group, number> | undefined;
  let active: TestResult | undefined;
  let currentImage: Uint8Array = Uint8Array.from(baseline);
  let attemptedImage: Uint8Array | undefined;
  const touchedGroups = new Set<Group>();
  let writeStarted = false;
  let masterStarted = false;
  let diagnosticRunStarted = false;

  try {
    if (checks.length === 0 || checks.some(check => check !== 'codec' && check !== 'production-write')) {
      throw new Error('Select at least one supported diagnostic check.');
    }
    if (coverage !== 'boundaries' && coverage !== 'all') throw new Error('Invalid production-write coverage.');
    validateCodecImage(baseline);
    offsets = scratchOffsets(slots);

    if (checks.includes('codec')) {
      for (const probe of PROBES) {
        const group = probe.group;
        if (group === 'master') continue;
        const samples = probe.unavailable ? [undefined] : probe.samples;
        for (const sample of samples) {
          const item = findResult(results, 'codec', `${group}.${probe.id}`, sample);
          if (sample === undefined || !probe.apply) continue;
          active = item;
          try {
            const original = template(group, baseline, offsets[group], true);
            const expected = Uint8Array.from(original);
            probe.apply(expected, sample);
            const actual = encodeProbeModel(group, probe, sample, original);
            if (!equal(expected, actual)) {
              throw new ComparisonError('Codec output differs from independent expected bytes.', expected, actual);
            }
            item.status = 'pass';
          } catch (error) {
            appendFailure(trace, item, error, 'codec',
              error instanceof Error ? error.message : String(error));
          }
          active = undefined;
        }
      }
    }

    if (checks.includes('production-write')) {
      validateMasterBackup(baseline);
      gate.assertCanWrite(deviceKey, 'diagnostic-scratch', baseline);
      gate.assertCanWrite(deviceKey, 'master-recovery', baseline);
      progress?.('Checking the prepared baseline…');
      const live = await readAll(transport, { mp2, chunkSize: VERIFICATION_READ_CHUNK_SIZE });
      if (!equal(live, baseline)) {
        throw new Error('Memory changed since preparation. No writes sent.');
      }

      for (const group of GROUPS) {
        const offset = offsets[group];
        const address = REGION_START + offset;
        const original = baseline.slice(offset, offset + SIZES[group]);
        const probes = PROBES.filter(candidate => candidate.group === group && candidate.apply);
        for (const probe of probes) {
          for (const sample of boundarySamples(probe, coverage)) {
            active = findResult(results, 'production-write', `${group}.${probe.id}`, sample);
            progress?.(`Writing ${active.id} (${sample})`);
            const expectedRecord = template(group, baseline, offset);
            probe.apply!(expectedRecord, sample);
            const nextImage = withRecord(currentImage, offset, expectedRecord);
            if (!diagnosticRunStarted) {
              gate.beginDiagnosticRun(deviceKey, baseline, identity.mode === 'hardware');
              diagnosticRunStarted = true;
            }
            touchedGroups.add(group);
            attemptedImage = nextImage;
            writeStarted = true;
            try {
              await writeRegion(transport, address, expectedRecord, mp2, {
                backup: baseline,
                expectedImage: currentImage,
                gate,
                deviceKey,
                scope: 'diagnostic-scratch',
                allowedReplyIds: [mp2],
              });
            } catch (error) {
              active.phase = writeFailurePhase(error, 'write');
              throw error;
            }
            currentImage = nextImage;
            attemptedImage = undefined;
            active.phase = 'read-back';
            active.status = 'pass';
            active = undefined;
          }
        }

        active = findResult(results, 'production-write', `${group}.restore`);
        progress?.(`Restoring ${group} scratch record…`);
        const restoredImage = withRecord(currentImage, offset, original);
        attemptedImage = restoredImage;
        writeStarted = true;
        try {
          await writeRegion(transport, address, original, mp2, {
            backup: baseline,
            expectedImage: currentImage,
            gate,
            deviceKey,
            scope: 'diagnostic-scratch',
            allowedReplyIds: [mp2],
          });
        } catch (error) {
          active.phase = 'restore';
          throw error;
        }
        currentImage = restoredImage;
        attemptedImage = undefined;
        active.status = 'pass';
        active = undefined;
      }

      active = findResult(results, 'production-write', 'scratch.image');
      const scratchImage = await readAll(transport, { mp2, chunkSize: VERIFICATION_READ_CHUNK_SIZE });
      if (!equal(baseline, scratchImage)) {
        throw new ComparisonError('Full memory image differs from the backup after scratch restoration.', baseline, scratchImage);
      }
      currentImage = Uint8Array.from(scratchImage);
      active.status = 'pass';
      active = undefined;

      let expectedMaster: Uint8Array = Uint8Array.from(baseline);
      for (const key of ['MP1', 'MP2'] as const) {
        for (const sample of MASTER_SAMPLES[key]) {
          active = findResult(results, 'production-write', `master.${key}`, sample);
          progress?.(`Testing ${key} (${sample})`);
          masterStarted = true;
          writeStarted = true;
          report.masterRecovery = 'required';
          gate.beginWrite(deviceKey, 'master-recovery', baseline);
          try {
            expectedMaster = await writeMasterByte(
              transport,
              mp2,
              baseline,
              expectedMaster,
              key === 'MP1' ? 30 : 31,
              sample,
            );
            gate.finishWrite(deviceKey, 'master-recovery');
          } catch (error) {
            gate.markUncertain(deviceKey, 'master-recovery');
            active.phase = writeFailurePhase(error, 'write');
            throw error;
          }
          active.phase = 'read-back';
          active.status = 'pass';
          active = undefined;
        }
      }

      active = findResult(results, 'production-write', 'master.restore');
      progress?.('Restoring master settings…');
      gate.beginWrite(deviceKey, 'master-recovery', baseline);
      try {
        await recoverMaster(transport, mp2, baseline);
        gate.finishWrite(deviceKey, 'master-recovery');
      } catch (error) {
        gate.markUncertain(deviceKey, 'master-recovery');
        throw error;
      }
      active.status = 'pass';
      active = undefined;
      report.masterRecovery = 'verified';

      active = findResult(results, 'production-write', 'image.restore');
      const finalImage = await readMasterImage(transport, mp2, baseline);
      if (!equal(baseline, finalImage)) {
        throw new ComparisonError('Full memory image differs from the backup.', baseline, finalImage);
      }
      gate.completeDiagnosticRun(deviceKey, baseline, identity.mode === 'hardware');
      active.status = 'pass';
      active = undefined;
    }
  } catch (error) {
    const failedPhase = active?.phase ?? 'write';
    if (active) {
      appendFailure(trace, active, error, failedPhase);
    } else {
      const preflight = result(
        checks.includes('production-write') ? 'production-write' : 'codec',
        'preflight',
        'Verification setup',
        failedPhase,
        undefined,
        'fail',
        error instanceof Error ? error.message : String(error),
      );
      preflight.trace = trace.failure(error, `preflight / ${failedPhase}`);
      results.push(preflight);
    }

    if (writeStarted && masterStarted && transport.state === 'ready') {
      try {
        gate.reviewBackup(deviceKey, 'master-recovery', baseline, true);
        gate.beginWrite(deviceKey, 'master-recovery', baseline);
        await recoverMaster(transport, mp2, baseline);
        gate.finishWrite(deviceKey, 'master-recovery');
        const restoredImage = await readMasterImage(transport, mp2, baseline);
        if (!equal(baseline, restoredImage)) {
          throw new ComparisonError('Full memory image differs from the backup after master recovery.', baseline, restoredImage);
        }
        gate.completeDiagnosticRun(deviceKey, baseline, identity.mode === 'hardware');
        report.masterRecovery = 'verified';
        for (const id of ['master.restore', 'image.restore']) {
          const restore = results.find(item => item.check === 'production-write' && item.id === id);
          if (restore && restore.status !== 'fail') restore.status = 'pass';
        }
      } catch (recoveryError) {
        gate.markUncertain(deviceKey, 'master-recovery');
        report.masterRecovery = 'required';
        const restore = results.find(item =>
          item.check === 'production-write' && item.id === 'master.restore',
        );
        if (restore && restore.status === 'skipped') {
          appendFailure(trace, restore, recoveryError, 'restore');
        }
      }
    } else if (writeStarted && checks.includes('production-write') &&
        touchedGroups.size > 0 && transport.state === 'ready') {
      const recoveryResult = result(
        'production-write',
        'scratch.recovery',
        'Restore scratch records after an interrupted write',
        'restore',
      );
      results.push(recoveryResult);
      try {
        const live = await readAll(transport, { mp2, chunkSize: VERIFICATION_READ_CHUNK_SIZE });
        const knownImages = [currentImage, ...(attemptedImage ? [attemptedImage] : [])];
        if (!knownImages.some(image => equal(live, image))) {
          throw new Error('Live memory differs from both known diagnostic write states. No recovery write sent.');
        }
        currentImage = Uint8Array.from(live);
        gate.markUncertain(deviceKey, 'diagnostic-scratch');
        gate.reviewBackup(deviceKey, 'diagnostic-recovery', baseline, true);

        for (const group of GROUPS) {
          if (!touchedGroups.has(group)) continue;
          const offset = offsets![group];
          const address = REGION_START + offset;
          const original = baseline.slice(offset, offset + SIZES[group]);
          const restoredImage = withRecord(currentImage, offset, original);
          await writeRegion(transport, address, original, mp2, {
            backup: baseline,
            expectedImage: currentImage,
            gate,
            deviceKey,
            scope: 'diagnostic-recovery',
            allowedReplyIds: [mp2],
          });
          currentImage = restoredImage;
          const restore = results.find(item =>
            item.check === 'production-write' && item.id === `${group}.restore`,
          );
          if (restore?.status === 'skipped') {
            restore.phase = 'restore';
            restore.status = 'pass';
          }
        }
        const restored = await readAll(transport, { mp2, chunkSize: VERIFICATION_READ_CHUNK_SIZE });
        if (!equal(restored, baseline)) {
          throw new ComparisonError('Scratch recovery did not restore the full backup image.', baseline, restored);
        }
        gate.completeDiagnosticRun(deviceKey, baseline, identity.mode === 'hardware');
        currentImage = Uint8Array.from(restored);
        const imageResult = results.find(item =>
          item.check === 'production-write' && item.id === 'scratch.image',
        );
        if (imageResult?.status === 'skipped') {
          imageResult.phase = 'read-back';
          imageResult.status = 'pass';
        }
        recoveryResult.status = 'pass';
      } catch (recoveryError) {
        gate.markUncertain(deviceKey, 'diagnostic-recovery');
        appendFailure(trace, recoveryResult, recoveryError, 'restore');
      }
    }
  } finally {
    trace.stop();
  }

  for (const item of results) {
    if (item.status === 'skipped' && !item.detail) item.detail = 'Run stopped before this test.';
  }
  report.outcome = results.some(item => item.status === 'fail')
    ? 'failed'
    : 'passed-with-limitations';
  report.finished = new Date().toISOString();
  return report;
}

export function reportFile(report: VerificationReport): string {
  return JSON.stringify(report, null, 2) + '\n';
}
