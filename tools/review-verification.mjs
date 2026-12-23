// Summarize a downloaded diagnostic report for maintainer review.
// This checks report structure and coverage, and never contacts a device.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function reviewReport(report) {
  const errors = [];
  const counts = { pass: 0, fail: 0, skipped: 0 };
  if (!report || !['webmidiboard-verification-v1', 'webmidiboard-verification-v2', 'webmidiboard-verification-v3'].includes(report.format) || !Array.isArray(report.results)) {
    return { errors: ['Invalid report format.'], counts };
  }
  if (report.format === 'webmidiboard-verification-v3') {
    return reviewV3(report, errors, counts);
  }
  const v2 = report.format === 'webmidiboard-verification-v2';
  if (!v2) errors.push('Legacy report lacks master coverage. Run the current diagnostic.');
  if (v2 && report.masterRecovery !== 'verified') errors.push('Master recovery not verified.');
  if (report.mode !== 'hardware') errors.push('Report is not from physical hardware.');
  if (!/^[a-f0-9]{7,40}$/i.test(report.appCommit ?? '')) errors.push('Missing deployed commit SHA.');
  const expected = [
    ...[1, 2, 10, 11, 12, 13, 14, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30].map(n => 'setup.P' + n),
    ...Array.from({ length: 8 }, (_, i) => 'setup.item' + (i + 1)),
    ...Array.from({ length: 48 }, (_, i) => 'instrument.P' + (i + 1)),
    ...Array.from({ length: 30 }, (_, i) => 'list.P' + (i + 1)),
    ...Array.from({ length: 19 }, (_, i) => 'arp.P' + (i + 1)),
    ...Array.from({ length: 8 }, (_, i) => ['arp.P' + (i + 20) + '.high', 'arp.P' + (i + 20) + '.low']).flat(),
    ...(v2 ? ['master.restore', 'scratch.image'] : []),
    'master.MP1', 'master.MP2', 'setup.restore', 'instrument.restore', 'list.restore', 'arp.restore', 'image.restore',
  ];
  const expectedSet = new Set(expected);
  const allowedSkipped = new Set(v2 ? ['arp.P2'] : ['arp.P2', 'master.MP1', 'master.MP2']);
  const seen = new Set();
  const keys = new Set();
  for (const result of report.results) {
    if (!result || typeof result.id !== 'string' || !Object.hasOwn(counts, result.status)) {
      errors.push('Invalid result entry.');
      continue;
    }
    if (!expectedSet.has(result.id) && result.id !== 'preflight') errors.push('Unknown result: ' + result.id);
    if (result.status === 'skipped' && !allowedSkipped.has(result.id)) {
      errors.push('Unexpected skipped test: ' + result.id);
    }
    const key = result.id + ':' + (result.sample ?? '');
    if (keys.has(key)) errors.push('Duplicate result: ' + key);
    keys.add(key);
    seen.add(result.id);
    counts[result.status]++;
  }
  for (const id of expected) if (!seen.has(id)) errors.push('Missing coverage: ' + id);
  if (report.outcome !== 'passed-with-limitations' || counts.fail) errors.push('Run failed or was incomplete.');
  for (const id of ['setup.restore', 'instrument.restore', 'list.restore', 'arp.restore', 'image.restore', ...(v2 ? ['master.restore', 'scratch.image'] : [])]) {
    if (!report.results.some(r => r.id === id && r.status === 'pass')) errors.push('Restoration not verified: ' + id);
  }
  if (v2) {
    for (const [id, samples] of [['master.MP1', [0, 8, 16, 99]], ['master.MP2', [0, 1, 64, 127]]]) {
      for (const sample of samples) if (!report.results.some(r => r.id === id && r.sample === sample && r.status === 'pass')) {
        errors.push('Missing passing sample: ' + id + ':' + sample);
      }
    }
  }
  return { errors, counts };
}

function reviewV3(report, errors, counts) {
  const expectedChecks = new Set(['codec', 'production-write']);
  const checks = Array.isArray(report.checks) ? report.checks : [];
  if (!checks.length || checks.some(check => !expectedChecks.has(check)) ||
      new Set(checks).size !== checks.length) {
    errors.push('Invalid selected checks.');
  }
  if (report.mode === 'hardware' && !checks.includes('production-write')) {
    errors.push('Hardware sign-off requires the production-write check.');
  }
  if (!['boundaries', 'all'].includes(report.coverage)) errors.push('Invalid production-write coverage.');
  if (report.mode !== 'hardware') errors.push('Report is not from physical hardware.');
  if (!/^[a-f0-9]{7,40}$/i.test(report.appCommit ?? '')) errors.push('Missing deployed commit SHA.');

  const probes = [
    ...[1, 2, 10, 11, 12, 13, 14, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30].map(n => 'setup.P' + n),
    ...Array.from({ length: 8 }, (_, i) => 'setup.item' + (i + 1)),
    ...Array.from({ length: 48 }, (_, i) => 'instrument.P' + (i + 1)),
    ...Array.from({ length: 30 }, (_, i) => 'list.P' + (i + 1)),
    ...Array.from({ length: 19 }, (_, i) => 'arp.P' + (i + 1)),
    ...Array.from({ length: 8 }, (_, i) => ['arp.P' + (i + 20) + '.high', 'arp.P' + (i + 20) + '.low']).flat(),
  ];
  const expectedByCheck = new Map();
  if (checks.includes('codec')) expectedByCheck.set('codec', new Set(probes));
  if (checks.includes('production-write')) expectedByCheck.set('production-write', new Set([
    ...probes,
    'setup.restore', 'instrument.restore', 'list.restore', 'arp.restore',
    'scratch.image', 'master.MP1', 'master.MP2', 'master.restore', 'image.restore',
  ]));
  const keys = new Set();
  const seen = new Map([...expectedByCheck].map(([check, ids]) => [check, new Set()]));
  const allowedSkipped = new Set(['arp.P2']);
  for (const result of report.results) {
    if (!result || typeof result.id !== 'string' || !Object.hasOwn(counts, result.status) ||
        !expectedByCheck.has(result.check)) {
      errors.push('Invalid result entry.');
      continue;
    }
    const expected = expectedByCheck.get(result.check);
    if (!expected.has(result.id) && result.id !== 'preflight' &&
        !(result.check === 'production-write' && result.id === 'scratch.recovery')) {
      errors.push('Unknown result: ' + result.check + '/' + result.id);
    }
    if (result.check === 'codec' && result.phase !== 'codec') errors.push('Invalid codec phase: ' + result.id);
    if (result.check === 'production-write' &&
        !['write', 'read-back', 'restore'].includes(result.phase)) {
      errors.push('Invalid production-write phase: ' + result.id);
    }
    if (result.status === 'skipped' && !allowedSkipped.has(result.id)) {
      errors.push('Unexpected skipped test: ' + result.check + '/' + result.id);
    }
    const key = result.check + ':' + result.id + ':' + (result.sample ?? '');
    if (keys.has(key)) errors.push('Duplicate result: ' + key);
    keys.add(key);
    seen.get(result.check).add(result.id);
    counts[result.status]++;
  }

  for (const [check, expected] of expectedByCheck) {
    const observed = seen.get(check);
    for (const id of expected) if (!observed.has(id)) errors.push('Missing coverage: ' + check + '/' + id);
    for (const id of expected) {
      if (id.endsWith('.restore') || id === 'scratch.image' || id === 'image.restore' ||
          id === 'master.MP1' || id === 'master.MP2') continue;
      const sampleResults = report.results.filter(result => result.check === check && result.id === id &&
        result.sample !== undefined);
      const fewerSamples = id === 'arp.P2' || id.startsWith('setup.item') || [
        'setup.P24', 'instrument.P7', 'instrument.P8', 'instrument.P9', 'instrument.P11',
        'instrument.P21', 'instrument.P25', 'instrument.P29', 'instrument.P33',
        'instrument.P46', 'instrument.P48',
      ].includes(id);
      const required = id === 'arp.P2' ? 0 :
        (check === 'codec' || report.coverage === 'all') && !fewerSamples ? 3 : 2;
      if (sampleResults.length < required) errors.push(`Incomplete samples: ${check}/${id}`);
    }
  }
  for (const result of report.results) {
    if (result.status === 'skipped' && result.id === 'arp.P2' && !result.detail) {
      errors.push(`Skipped result lacks a reason: ${result.check}/${result.id}`);
    }
  }

  if (report.outcome !== 'passed-with-limitations' || counts.fail) errors.push('Run failed or was incomplete.');
  if (checks.includes('production-write')) {
    if (report.masterRecovery !== 'verified') errors.push('Master recovery not verified.');
    for (const id of ['setup.restore', 'instrument.restore', 'list.restore', 'arp.restore',
      'scratch.image', 'master.restore', 'image.restore']) {
      if (!report.results.some(result =>
        result.check === 'production-write' && result.id === id && result.status === 'pass')) {
        errors.push('Restoration not verified: ' + id);
      }
    }
    for (const [id, samples] of [['master.MP1', [0, 8, 16, 99]], ['master.MP2', [0, 1, 64, 127]]]) {
      for (const sample of samples) if (!report.results.some(result =>
        result.check === 'production-write' && result.id === id &&
        result.sample === sample && result.status === 'pass')) {
        errors.push('Missing passing sample: ' + id + ':' + sample);
      }
    }
  } else if (report.masterRecovery !== 'not-needed') {
    errors.push('Master recovery should be not-needed without production writes.');
  }
  return { errors, counts };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const path = process.argv[2];
    if (!path || process.argv.length !== 3) {
      throw new Error('Specify one report path: npm run review:verification -- <path-to-report.json>');
    }
    const report = JSON.parse(readFileSync(path, 'utf8'));
    const review = reviewReport(report);
    const failures = Array.isArray(report.results)
      ? report.results.filter(result => result?.status === 'fail')
        .map(({ id, sample, detail, trace }) => ({ id, sample, detail, trace }))
      : [];
    console.log(JSON.stringify({ path, runId: report.runId, started: report.started, outcome: report.outcome, ...review, failures }, null, 2));
    if (review.errors.length) process.exitCode = 1;
  } catch (error) {
    console.error('Cannot review report:', error.message);
    process.exitCode = 1;
  }
}
