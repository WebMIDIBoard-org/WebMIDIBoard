import { describe, expect, it, vi } from 'vitest';
import { reviewReport } from '../tools/review-verification.mjs';
import { encodeTempo, PROBES } from '../src/verification/catalog';
import { reportFile, runVerification, scratchOffsets } from '../src/verification/runner';
import { prepareVerificationBackup } from '../src/verification/transport';
import { readAll, WriteGate } from '../src/sync';
import { buildWrite, HEADER_SIZE, MSG_WRITE, unpackNibbles } from '../src/sysex';
import { MockBoardTransport, MOCK_UNIT_ID } from '../src/ui/diagnostics/capture';

const slots = { setup: 99, instrument: 89, list: 9, arp: 10 };
const identity = { appVersion: 'test', appCommit: 'test', mode: 'mock' as const };
const deviceKey = 'verification-test-device';
async function setupBoard(board = new MockBoardTransport({ allowWrites: true })) {
  await board.connect();
  const backup = await prepareVerificationBackup(board, MOCK_UNIT_ID);
  return { board, backup };
}
function reviewedGate(backup: Uint8Array): WriteGate {
  const gate = new WriteGate(null);
  gate.reviewBackup(deviceKey, 'diagnostic-scratch', backup, true);
  gate.reviewBackup(deviceKey, 'master-recovery', backup, true);
  return gate;
}
function writes(board: MockBoardTransport) {
  return board.sent.filter((message) => message[4] === MSG_WRITE);
}

describe('verification catalog', () => {
  it('accounts for every documented parameter position', () => {
    for (const [group, ids] of Object.entries({
      setup: [1, 2, 10, 11, 12, 13, 14, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
      instrument: Array.from({ length: 48 }, (_, i) => i + 1),
      list: Array.from({ length: 30 }, (_, i) => i + 1),
      arp: Array.from({ length: 27 }, (_, i) => i + 1),
    })) {
      for (const id of ids) {
        expect(PROBES.some((p) => p.group === group && (p.id === 'P' + id || p.id.startsWith('P' + id + '.')))).toBe(true);
      }
    }
    expect(PROBES.filter((p) => p.group === 'master')).toHaveLength(0); // Master probes have a separate guarded path.
    expect(new Set(PROBES.map((p) => p.group + '.' + p.id)).size).toBe(PROBES.length);
  });

  it('matches source tempo vectors and rejects reserved entries', () => {
    expect([1, 14, 40, 60, 100, 101, 150, 250, 255, 400, 500, 510, 800, 990, 999].map(encodeTempo))
      .toEqual([0, 13, 20, 40, 80, 81, 105, 155, 156, 185, 205, 206, 235, 254, 255]);
    for (const value of [0, 15, 39, 1000, 40.5]) expect(() => encodeTempo(value)).toThrow();
  });

  it('packs split fields without overwriting neighbors', () => {
    const record = new Uint8Array(18).fill(0x55);
    const shift = PROBES.find((p) => p.group === 'setup' && p.id === 'P25')!;
    shift.apply!(record, -12);
    expect(record[12]).toBe(0xd5);
    expect(record[13]).toBe(0x5c);
    const map = PROBES.find((p) => p.group === 'instrument' && p.id === 'P45')!;
    const instrument = new Uint8Array(32).fill(0x35);
    map.apply!(instrument, 4);
    expect(instrument[27]).toBe(0xb5);
    expect(instrument[28]).toBe(0xb5);
  });

  it('validates scratch locations and separates list slots', () => {
    expect(scratchOffsets(slots)).toEqual({ setup: 1796, instrument: 5230, list: 2054, arp: 2084 });
    expect(() => scratchOffsets({ ...slots, arp: 9 })).toThrow();
    expect(() => scratchOffsets({ ...slots, instrument: 90 })).toThrow();
  });
});

describe('verification runner', () => {
  it('compares every codec sample with independent bytes without sending writes', async () => {
    const { board, backup } = await setupBoard();
    const report = await runVerification(
      board, MOCK_UNIT_ID, slots, backup, identity, reviewedGate(backup), deviceKey,
      undefined, { checks: ['codec'] },
    );

    expect(report.outcome).toBe('passed-with-limitations');
    expect(report.checks).toEqual(['codec']);
    expect(report.masterRecovery).toBe('not-needed');
    expect(report.results.filter(result => result.check === 'codec' && result.status === 'fail')).toHaveLength(0);
    expect(report.results.every(result => result.phase === 'codec')).toBe(true);
    expect(writes(board)).toHaveLength(0);
    expect(reviewReport({ ...report, mode: 'hardware', appCommit: 'abcdef1234567' }).errors)
      .toContain('Hardware sign-off requires the production-write check.');
  });

  it('records codec mismatches and continues checking later samples', async () => {
    const { board, backup } = await setupBoard();
    const probe = PROBES.find(item => item.group === 'setup' && item.id === 'P1')!;
    const apply = probe.apply!;
    probe.apply = (record, sample) => {
      apply(record, sample);
      record[0] ^= 1;
    };
    try {
      const report = await runVerification(
        board, MOCK_UNIT_ID, slots, backup, identity, reviewedGate(backup), deviceKey,
        undefined, { checks: ['codec'] },
      );
      expect(report.results.filter(item => item.check === 'codec' && item.id === 'setup.P1' && item.status === 'fail'))
        .toHaveLength(probe.samples.length);
      expect(report.results.find(item => item.check === 'codec' && item.id === 'instrument.P48')?.status).toBe('pass');
      expect(writes(board)).toHaveLength(0);
    } finally {
      probe.apply = apply;
    }
  });

  it('runs production-write checks alone with full sample coverage when selected', async () => {
    const { board, backup } = await setupBoard();
    const report = await runVerification(
      board, MOCK_UNIT_ID, slots, backup, identity, reviewedGate(backup), deviceKey,
      undefined, { checks: ['production-write'], coverage: 'all' },
    );

    expect(report.outcome).toBe('passed-with-limitations');
    expect(report.checks).toEqual(['production-write']);
    expect(report.coverage).toBe('all');
    expect(report.results.some(result => result.check === 'codec')).toBe(false);
    expect(report.results.filter(result => result.check === 'production-write' &&
      result.id === 'setup.P26' && result.sample !== undefined)).toHaveLength(15);
    expect(report.masterRecovery).toBe('verified');
    expect(reviewReport({ ...report, mode: 'hardware', appCommit: 'abcdef1234567' }).errors).toEqual([]);
  });

  it('checks every sample, restores all records and produces a private report', async () => {
    const { board, backup } = await setupBoard();
    const report = await runVerification(board, MOCK_UNIT_ID, slots, backup, identity, reviewedGate(backup), deviceKey);
    expect(report.outcome).toBe('passed-with-limitations');
    expect(report.results.filter((r) => r.status === 'fail')).toHaveLength(0);
    expect(report.results.filter((r) => r.status === 'skipped').map((r) => `${r.check}/${r.id}`))
      .toEqual(['codec/arp.P2', 'production-write/arp.P2']);
    expect(report.results.filter((r) => r.status === 'pass').length).toBeGreaterThan(300);
    expect(await readAll(board, { mp2: MOCK_UNIT_ID })).toEqual(backup);
    expect(JSON.parse(reportFile(report)).format).toBe('webmidiboard-verification-v3');
    expect(JSON.parse(reportFile(report)).runId).toBe(report.runId);
    expect(report.runId).toMatch(/^\d{8}T\d{9}Z-[0-9a-f]{32}$/);
    const offsets = scratchOffsets(slots);
    const addresses = writes(board).map((m) => {
      const h = unpackNibbles(m.subarray(HEADER_SIZE, HEADER_SIZE + 8));
      return (h[0] << 8 | h[1]) - 0x2000;
    });
    expect(addresses.every((a) => [...Object.values(offsets), 30, 31].includes(a))).toBe(true);
    expect(report.masterRecovery).toBe('verified');
    expect(reportFile(report)).not.toContain('MIDIBoard (mock)');
  });

  it('reviews report coverage and rejects mock or incomplete evidence', async () => {
    const { board, backup } = await setupBoard();
    const report = await runVerification(board, MOCK_UNIT_ID, slots, backup, identity, reviewedGate(backup), deviceKey);
    expect(reviewReport(report).errors).toContain('Report is not from physical hardware.');
    const structuralFixture = { ...report, mode: 'hardware', appCommit: 'abcdef1234567' };
    expect(reviewReport(structuralFixture).errors).toEqual([]);
    structuralFixture.results = structuralFixture.results.filter((r) => r.id !== 'instrument.P48');
    expect(reviewReport(structuralFixture).errors).toContain('Missing coverage: codec/instrument.P48');
  });

  it('refuses stale backups and invalid slots without writes', async () => {
    const { board, backup } = await setupBoard();
    const gate = reviewedGate(backup);
    const invalid = await runVerification(board, MOCK_UNIT_ID, { ...slots, arp: 9 }, backup, identity, gate, deviceKey);
    expect(invalid.outcome).toBe('failed');
    backup[0] ^= 1;
    const stale = await runVerification(board, MOCK_UNIT_ID, slots, backup, identity, gate, deviceKey);
    expect(stale.results.find(result => result.id === 'preflight')?.detail)
      .toContain('valid v3 8192-byte backup');
    expect(writes(board)).toHaveLength(0);
  });

  it('does not require recovery when the prepared image changed before any writes', async () => {
    const { board, backup } = await setupBoard();
    const gate = reviewedGate(backup);
    board.send(buildWrite(0x2000 + 100, [backup[100]! ^ 1], MOCK_UNIT_ID));
    const writesBeforeRun = writes(board).length;

    const report = await runVerification(board, MOCK_UNIT_ID, slots, backup, identity, gate, deviceKey);

    expect(report.outcome).toBe('failed');
    expect(report.results.find(result => result.id === 'preflight')?.detail)
      .toContain('Memory changed since preparation');
    expect(writes(board)).toHaveLength(writesBeforeRun);
    expect(gate.state.devices[deviceKey]?.recoveryRequired).toBe(false);
    expect(() => gate.assertCanWrite(deviceKey, 'diagnostic-scratch', backup)).not.toThrow();
  });

  it('refuses direct diagnostic calls without an acknowledged backup gate', async () => {
    const { board, backup } = await setupBoard();
    const report = await runVerification(board, MOCK_UNIT_ID, slots, backup, identity, new WriteGate(null), deviceKey);
    expect(report.outcome).toBe('failed');
    expect(writes(board)).toHaveLength(0);
  });

  it('ignores the MIDI-thru echo of a write while waiting for its acknowledgement', async () => {
    class EchoBoard extends MockBoardTransport {
      private listeners = new Set<(message: Uint8Array) => void>();
      override onMessage(callback: (message: Uint8Array) => void): () => void {
        this.listeners.add(callback);
        const off = super.onMessage(callback);
        return () => { this.listeners.delete(callback); off(); };
      }
      override send(bytes: ArrayLike<number>): void {
        const message = Uint8Array.from(bytes);
        if (message[4] === MSG_WRITE) {
          for (const callback of [...this.listeners]) callback(message.slice());
        }
        super.send(message);
      }
    }
    const { board, backup } = await setupBoard(new EchoBoard({ allowWrites: true }));
    const report = await runVerification(board, MOCK_UNIT_ID, slots, backup, identity, reviewedGate(backup), deviceKey);
    expect(report.outcome).toBe('passed-with-limitations');
    expect(await readAll(board, { mp2: MOCK_UNIT_ID })).toEqual(backup);
  });

  it('reports a missing write acknowledgement without retrying', async () => {
    class MissingAckBoard extends MockBoardTransport {
      private dropped = false;
      override onMessage(callback: (message: Uint8Array) => void): () => void {
        return super.onMessage(message => {
          if (!this.dropped && message[4] === 0x7f) {
            this.dropped = true;
            return;
          }
          callback(message);
        });
      }
    }
    const { board, backup } = await setupBoard(new MissingAckBoard({ allowWrites: true }));
    vi.useFakeTimers();
    try {
      const run = runVerification(board, MOCK_UNIT_ID, slots, backup, identity, reviewedGate(backup), deviceKey);
      await vi.runAllTimersAsync();
      const report = await run;
      expect(report.results.find(r => r.status === 'fail')?.detail)
        .toContain('Write acknowledgement timed out');
      expect(writes(board)).toHaveLength(2);
      expect(report.results.find(r => r.id === 'setup.restore')?.status).toBe('pass');
      expect(await readAll(board, { mp2: MOCK_UNIT_ID })).toEqual(backup);
    } finally {
      vi.useRealTimers();
    }
  });

  it('identifies a lost acknowledgement during scratch restoration', async () => {
    const setupWrites = PROBES.filter(p => p.group === 'setup' && p.apply)
      .reduce((count, p) => count + new Set([p.samples[0], p.samples.at(-1)]).size, 0);
    class LostRestoreAckBoard extends MockBoardTransport {
      private writes = 0;
      override send(bytes: ArrayLike<number>): void {
        if (bytes[4] === MSG_WRITE) this.writes++;
        super.send(bytes);
      }
      override onMessage(callback: (message: Uint8Array) => void): () => void {
        return super.onMessage(message => {
          if (this.writes === setupWrites + 1 && message[4] === 0x7f) return;
          callback(message);
        });
      }
    }
    const { board, backup } = await setupBoard(new LostRestoreAckBoard({ allowWrites: true }));
    vi.useFakeTimers();
    try {
      const run = runVerification(board, MOCK_UNIT_ID, slots, backup, identity, reviewedGate(backup), deviceKey);
      await vi.runAllTimersAsync();
      const report = await run;
      const failure = report.results.find(r => r.status === 'fail');
      expect(failure?.id).toBe('setup.restore');
      expect(failure?.detail).toContain('Write acknowledgement timed out');
      expect(writes(board)).toHaveLength(setupWrites + 2);
      expect(await readAll(board, { mp2: MOCK_UNIT_ID })).toEqual(backup);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops on the first mismatch and marks remaining tests skipped', async () => {
    class CorruptBoard extends MockBoardTransport {
      override send(bytes: ArrayLike<number>): void {
        const message = Uint8Array.from(bytes);
        if (message[4] === MSG_WRITE) message[HEADER_SIZE + 9] ^= 1;
        super.send(message);
      }
    }
    const { board, backup } = await setupBoard(new CorruptBoard({ allowWrites: true }));
    const report = await runVerification(board, MOCK_UNIT_ID, slots, backup, identity, reviewedGate(backup), deviceKey);
    expect(report.outcome).toBe('failed');
    expect(report.results.filter((r) => r.status === 'fail')).toHaveLength(2);
    const trace = report.results.find(r => r.status === 'fail')?.trace;
    expect(trace?.phase).toBe('setup.P1 / read-back');
    expect(trace?.error.name).toBe('RegionWriteError');
    expect(trace?.comparison?.firstDifference).toBe(0);
    expect(trace?.comparison?.expected).not.toBe(trace?.comparison?.actual);
    expect(trace?.messages.some(m => m.dir === 'out')).toBe(true);
    expect(trace?.messages.at(-1)?.dir).toBe('in');
    expect(JSON.parse(reportFile(report)).results.find(
      (result: { check: string; id: string }) =>
        result.check === 'production-write' && result.id === 'setup.P1',
    )?.trace).toEqual(trace);
    expect(report.results.some((r) => r.status === 'skipped' && r.detail?.includes('stopped'))).toBe(true);
    expect(writes(board)).toHaveLength(1);
  });

  it('keeps a failed final-image result failed after successful master recovery', async () => {
    class CorruptFinalImageReadBoard extends MockBoardTransport {
      private armed = false;
      private fullImageReads = 0;
      override send(bytes: ArrayLike<number>): void {
        const message = Uint8Array.from(bytes);
        if (message[4] === MSG_WRITE && writeOffset(message) === 31 &&
            unpackNibbles(message.subarray(HEADER_SIZE + 8, message.length - 1))[0] === MOCK_UNIT_ID) {
          this.armed = true;
        }
        super.send(message);
      }
      override onMessage(callback: (message: Uint8Array) => void): () => void {
        return super.onMessage(message => {
          const reply = Uint8Array.from(message);
          if (this.armed && reply[4] === MSG_WRITE &&
              writeOffset(reply) === 0 && this.fullImageReads++ === 1) {
            reply[HEADER_SIZE + 8] ^= 1;
          }
          callback(reply);
        });
      }
    }
    const { board, backup } = await setupBoard(new CorruptFinalImageReadBoard({ allowWrites: true }));
    const gate = reviewedGate(backup);
    const report = await runVerification(board, MOCK_UNIT_ID, slots, backup, identity, gate, deviceKey);
    const finalImage = report.results.find(result =>
      result.check === 'production-write' && result.id === 'image.restore',
    );

    expect(report.outcome).toBe('failed');
    expect(report.masterRecovery).toBe('verified');
    expect(finalImage?.status).toBe('fail');
    expect(report.results.find(result =>
      result.check === 'production-write' && result.id === 'master.restore',
    )?.status).toBe('pass');
    expect(reviewReport({ ...report, mode: 'hardware', appCommit: 'abcdef1234567' }).errors)
      .toContain('Run failed or was incomplete.');
    expect(gate.state.devices[deviceKey]?.recoveryRequired).toBe(false);
  });

  it('keeps a failed scratch-image read failed after scratch recovery', async () => {
    class DropScratchImageReadBoard extends MockBoardTransport {
      private dropFullReads = false;
      private fullReads = 0;
      override onMessage(callback: (message: Uint8Array) => void): () => void {
        return super.onMessage(message => {
          if (this.dropFullReads && message[4] === MSG_WRITE && writeOffset(message) === 0) {
            this.fullReads++;
            if (this.fullReads === 2) {
              this.dropFullReads = false;
              return;
            }
          }
          callback(message);
        });
      }
      armScratchImageRead(): void {
        this.dropFullReads = true;
        this.fullReads = 0;
      }
    }
    const board = new DropScratchImageReadBoard({ allowWrites: true });
    const { backup } = await setupBoard(board);
    const gate = reviewedGate(backup);
    vi.useFakeTimers();
    try {
      const reportPromise = runVerification(
        board, MOCK_UNIT_ID, slots, backup, identity, gate, deviceKey,
        message => {
          if (message === 'Restoring arp scratch record…') board.armScratchImageRead();
        },
      );
      await vi.runAllTimersAsync();
      const report = await reportPromise;
      const imageResult = report.results.find(result =>
        result.check === 'production-write' && result.id === 'scratch.image',
      );

      expect(report.outcome).toBe('failed');
      expect(imageResult?.status).toBe('fail');
      expect(imageResult?.phase).toBe('read-back');
      expect(imageResult?.detail).toContain('Read timed out after 2000 ms');
      expect(report.results.filter(result => result.id.startsWith('master.'))
        .every(result => result.status === 'skipped')).toBe(true);
      expect(gate.state.devices[deviceKey]?.recoveryRequired).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('labels a timeout during the pre-write full-image check as a write failure', async () => {
    class DropPreWriteImageReadBoard extends MockBoardTransport {
      private armed = false;
      private fullReads = 0;
      private dropped = false;
      armPreWriteRead(): void { this.armed = true; }
      override onMessage(callback: (message: Uint8Array) => void): () => void {
        return super.onMessage(message => {
          if (this.armed && !this.dropped && message[4] === MSG_WRITE &&
              writeOffset(message) === 0 && ++this.fullReads === 2) {
            this.dropped = true;
            return;
          }
          callback(message);
        });
      }
    }
    const board = new DropPreWriteImageReadBoard({ allowWrites: true });
    const { backup } = await setupBoard(board);
    vi.useFakeTimers();
    try {
      const reportPromise = runVerification(
        board, MOCK_UNIT_ID, slots, backup, identity, reviewedGate(backup), deviceKey,
        message => {
          if (message === 'Checking the prepared baseline…') board.armPreWriteRead();
        },
      );
      await vi.runAllTimersAsync();
      const report = await reportPromise;
      const failedWrite = report.results.find(result =>
        result.check === 'production-write' && result.id === 'setup.P1' &&
        result.status === 'fail',
      );

      expect(failedWrite?.phase).toBe('write');
      expect(failedWrite?.detail).toContain('Could not verify the live image before writing');
      expect(failedWrite?.detail).toContain('Read timed out after 2000 ms');
      expect(report.outcome).toBe('failed');
    } finally {
      vi.useRealTimers();
    }
  });
});

function writeOffset(message: Uint8Array): number {
  const h = unpackNibbles(message.subarray(HEADER_SIZE, HEADER_SIZE + 8));
  return ((h[0] << 8) | h[1]) - 0x2000;
}

describe('master transitions and recovery', () => {
  it.each(['immediate', 'stored-only'] as const)('restores %s ID behavior', async (masterIdBehavior) => {
    const { board, backup } = await setupBoard(new MockBoardTransport({ allowWrites: true, masterIdBehavior }));
    const gate = reviewedGate(backup);
    const report = await runVerification(board, MOCK_UNIT_ID, slots, backup, identity, gate, deviceKey);
    expect(report.masterRecovery).toBe('verified');
    expect(gate.state.devices[deviceKey]?.recoveryRequired).toBe(false);
    expect(gate.state.devices[deviceKey]?.scopes['master-recovery']?.inProgress).toBe(false);
    expect(report.outcome).toBe('passed-with-limitations');
    const masterWrites = writes(board).filter(m => [30, 31].includes(writeOffset(m)));
    expect(masterWrites.every(m => m[2] === 0)).toBe(true);
    expect(writeOffset(masterWrites.at(-1)!)).toBe(31);
    expect(await readAll(board, { mp2: 0 })).toEqual(backup);
  });

  it('recovers after an unexpected ACK following an applied master write', async () => {
    class BadAckBoard extends MockBoardTransport {
      private corruptNext = false;
      private injected = false;
      override send(bytes: ArrayLike<number>): void {
        const m = Uint8Array.from(bytes);
        if (!this.injected && m[4] === MSG_WRITE && writeOffset(m) === 31) {
          this.corruptNext = true;
          this.injected = true;
        }
        super.send(m);
      }
      override onMessage(callback: (message: Uint8Array) => void): () => void {
        return super.onMessage(message => {
          if (this.corruptNext && message[4] === 0x7f) {
            this.corruptNext = false;
            const bad = Uint8Array.from(message);
            bad[2] = 42;
            callback(bad);
          } else callback(message);
        });
      }
    }
    const { board, backup } = await setupBoard(new BadAckBoard({ allowWrites: true, masterIdBehavior: 'immediate' }));
    const gate = reviewedGate(backup);
    const report = await runVerification(board, MOCK_UNIT_ID, slots, backup, identity, gate, deviceKey);
    expect(report.outcome).toBe('failed');
    expect(report.masterRecovery).toBe('verified');
    expect(gate.state.devices[deviceKey]?.recoveryRequired).toBe(false);
    expect(gate.state.devices[deviceKey]?.scopes['master-recovery']?.inProgress).toBe(false);
    expect(await readAll(board, { mp2: 0 })).toEqual(backup);
  });

  it('requires explicit recovery after disconnection during an ID change', async () => {
    const { recoverMaster } = await import('../src/verification/master');
    type State = import('../src/transport').MidiTransportState;
    class DisconnectBoard extends MockBoardTransport {
      private disconnected = false;
      private injected = false;
      private listeners = new Set<(state: State) => void>();
      override get state(): State { return this.disconnected ? 'device-lost' : super.state; }
      override onState(callback: (state: State) => void): () => void {
        this.listeners.add(callback);
        const off = super.onState(callback);
        return () => { this.listeners.delete(callback); off(); };
      }
      override send(bytes: ArrayLike<number>): void {
        const m = Uint8Array.from(bytes);
        super.send(m);
        if (!this.injected && m[4] === MSG_WRITE && writeOffset(m) === 31 &&
            unpackNibbles(m.subarray(HEADER_SIZE + 8, m.length - 1))[0] === 64) {
          this.injected = true;
          this.disconnected = true;
          for (const listener of this.listeners) listener('device-lost');
        }
      }
      async reconnect(): Promise<void> {
        this.disconnected = false;
        this.selectOutput('mock-output');
        await Promise.resolve();
      }
    }
    const board = new DisconnectBoard({ allowWrites: true, masterIdBehavior: 'immediate' });
    const { backup } = await setupBoard(board);
    const gate = reviewedGate(backup);
    const report = await runVerification(board, MOCK_UNIT_ID, slots, backup, identity, gate, deviceKey);
    expect(report.outcome).toBe('failed');
    expect(report.masterRecovery).toBe('required');
    expect(gate.state.devices[deviceKey]?.recoveryRequired).toBe(true);
    await board.reconnect();
    expect(board.unitId).toBe(64);
    await recoverMaster(board, board.unitId!, backup);
    expect(await readAll(board, { mp2: 0 })).toEqual(backup);
  });

  it('refuses recovery when unrelated memory differs or backup is invalid', async () => {
    const { recoverMaster } = await import('../src/verification/master');
    const { board, backup } = await setupBoard();
    const other = Uint8Array.from(backup);
    other[100] ^= 1;
    await expect(recoverMaster(board, MOCK_UNIT_ID, other)).rejects.toThrow();
    const { computeNvrsumRange, CHECKSUM_OFFSET } = await import('../src/sysex');
    const checksum = computeNvrsumRange(other, 0, CHECKSUM_OFFSET);
    other[CHECKSUM_OFFSET] = checksum & 255;
    other[CHECKSUM_OFFSET + 1] = checksum >> 8;
    await expect(recoverMaster(board, MOCK_UNIT_ID, other)).rejects.toThrow('outside the master test');
    expect(writes(board)).toHaveLength(0);
  });
});
