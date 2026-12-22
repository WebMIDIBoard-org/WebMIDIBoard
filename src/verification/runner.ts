import type { MidiTransport } from '../transport';
import { REGION_START } from '../sysex';
import { readAll, readChunk, V3_KMSI_OFFSET } from '../sync/read-all';
import { writeMemory } from './transport';
import { PROBES, type Group } from './catalog';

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
}
export interface VerificationReport {
  format: 'webmidiboard-verification-v1';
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
 * each record after its group and verify the complete image at the end.
 */
export async function runVerification(
  transport: MidiTransport, mp2: number, slots: ScratchSlots, backup: Uint8Array,
  identity: { appVersion: string; appCommit: string; mode: 'hardware' | 'mock'; firmwareVersion?: string | null },
  progress?: (message: string) => void,
): Promise<VerificationReport> {
  const started = new Date().toISOString();
  const results: TestResult[] = [];
  const report: VerificationReport = {
    format: 'webmidiboard-verification-v1', started, finished: '',
    appVersion: identity.appVersion, appCommit: identity.appCommit, mode: identity.mode,
    firmwareVersion: identity.firmwareVersion && /^\d{1,3}(?:\.\d{1,3}){0,2}$/.test(identity.firmwareVersion)
      ? identity.firmwareVersion : null,
    slots: { ...slots }, outcome: 'failed', results,
    scope: 'Source-derived scratch-record storage and MIDI read-back, using sampled values.',
    limitations: [
      'Does not observe the panel, runtime MIDI output, or editor codecs.',
      'Setup positions P3–P9 and P15–P19 have no stored fields.',
      'Global master parameters are not written. The SysEx ID may interrupt communication.',
      'Only main-bank scratch records are exercised. Auxiliary banks and all slots are not tested.',
      'List capture, item operations, protect switch behavior and physical controls require separate checks.',
      'A failed or interrupted run may leave a scratch record changed. Keep the private backup.',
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
  pending.push({ id: 'image.restore', name: 'Full image restoration', status: 'skipped' });
  results.push(...pending);
  let active: TestResult | undefined;
  try {
    const offsets = scratchOffsets(slots);
    const baseline = Uint8Array.from(backup);
    if (baseline.length !== 8192 ||
        String.fromCharCode(...baseline.subarray(V3_KMSI_OFFSET, V3_KMSI_OFFSET + 4)) !== 'KMSI') {
      throw new Error('A prepared v3 backup is required.');
    }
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
          await writeMemory(transport, address, expected, mp2);
          const actual = await readChunk(transport, address, expected.length, mp2, 2000);
          if (!equal(expected, actual)) throw new Error('Scratch record read-back differs.');
          active.status = 'pass';
          active = undefined;
        }
      }
      active = results.find((r) => r.id === group + '.restore');
      progress?.('Restoring ' + group + ' scratch record…');
      await writeMemory(transport, address, original, mp2);
      const restored = await readChunk(transport, address, original.length, mp2, 2000);
      if (!equal(original, restored)) throw new Error('Scratch record restoration differs.');
      active!.status = 'pass';
      active = undefined;
    }
    active = results.find((r) => r.id === 'image.restore');
    progress?.('Verifying the full restored image…');
    if (!equal(baseline, await readAll(transport, { mp2 }))) {
      throw new Error('Full memory image differs from the backup.');
    }
    active!.status = 'pass';
    report.outcome = 'passed-with-limitations';
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const detail = message === 'Memory changed since preparation. No writes sent.' ||
      message === 'Scratch record read-back differs.' ||
      message === 'Scratch record restoration differs.' ||
      message === 'Full memory image differs from the backup.'
      ? message : 'Communication or verification failed. Inspect the device before recovery.';
    if (active) { active.status = 'fail'; active.detail = detail; }
    else results.unshift({ id: 'preflight', name: 'Verification setup', status: 'fail', detail });
    for (const result of results) {
      if (result.status === 'skipped' && !result.detail) result.detail = 'Run stopped before this test.';
    }
  }
  report.finished = new Date().toISOString();
  return report;
}

export function reportFile(report: VerificationReport): string {
  return JSON.stringify(report, null, 2) + '\n';
}
