import { describe, expect, it } from 'vitest';
import { diagnosticFileName, diagnosticRunId } from '../src/verification/report-name';

describe('diagnostic filenames', () => {
  it('distinguishes runs started in the same millisecond', () => {
    const started = '2026-12-23T12:00:00.000Z';
    const first = diagnosticRunId(started);
    const second = diagnosticRunId(started);
    expect(first).toMatch(/^20261223T120000000Z-[0-9a-f]{32}$/);
    expect(second).not.toBe(first);
  });

  it('keeps the filename stable for repeat downloads of either kind', () => {
    const id = diagnosticRunId('2026-12-23T12:00:00.000Z');
    expect(diagnosticFileName('verification', id)).toBe('verification-' + id + '.json');
    expect(diagnosticFileName('master-recovery', id)).toBe('master-recovery-' + id + '.json');
    expect(diagnosticFileName('verification', id)).toBe(diagnosticFileName('verification', id));
  });
});
