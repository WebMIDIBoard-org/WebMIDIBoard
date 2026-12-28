// Capture page controller (plan step 29): the connect / port-selection /
// probe-status state machine, driven against the dev mock board (no DOM).

import { describe, expect, it, vi } from 'vitest';
import {
  CaptureController,
  createMockBoardRegion,
  MOCK_UNIT_ID,
  MockBoardTransport,
} from '../src/ui/diagnostics/capture';
import type { CaptureControllerOptions } from '../src/ui/diagnostics/capture';
import { hexToBytes, parseSessionLog, ReplayTransport, TransportStateError } from '../src/transport';
import type { MidiPortInfo, MidiTransportState } from '../src/transport';
import { PROBES } from '../src/verification/catalog';
import { decodeDeviceMemory, memoryRecordRange } from '../src/codec/memory';
import { VERIFICATION_READ_CHUNK_SIZE } from '../src/sync/read-all';
import type { ArpNoteList, MidiList } from '../src/model/models';
import { formatHexView } from '../src/ui/diagnostics/capture/view-model';
import {
  buildRead,
  CHECKSUM_COVERED,
  CHECKSUM_OFFSET,
  MSG_READ,
  MSG_WRITE,
  computeNvrsumRange,
  REGION_START,
} from '../src/sysex';
import { NVRAM_SIZE } from '../src/sysex/checksum';

function validSetupImage(): Uint8Array {
  const image = new Uint8Array(NVRAM_SIZE);
  image.set(Array.from({ length: 30 }, (_, index) => index), 0);
  image.set([99, MOCK_UNIT_ID], 30);
  for (let index = 0; index < 99; index++)
    image[32 + index * 18 + 17] = 1;
  image[32] = 1;
  image[44] = 0x80;
  for (const offset of [2414, 5262]) {
    for (let index = 0; index < 89; index++)
      image[offset + index * 32 + 4] = 1;
  }
  image.set([0x4b, 0x4d, 0x53, 0x49], 8110);
  image[8116] = 0xa5;
  image[CHECKSUM_OFFSET] = 0x03;
  image[CHECKSUM_OFFSET + 1] = 0x47;
  const checksum = computeNvrsumRange(image, 0, CHECKSUM_COVERED);
  image[CHECKSUM_OFFSET] = checksum & 0xff;
  image[CHECKSUM_OFFSET + 1] = (checksum >> 8) & 0xff;
  return image;
}

function updateChecksum(image: Uint8Array): void {
  const checksum = computeNvrsumRange(image, 0, CHECKSUM_COVERED);
  image[CHECKSUM_OFFSET] = checksum & 0xff;
  image[CHECKSUM_OFFSET + 1] = (checksum >> 8) & 0xff;
}

function connectController(
  boardOptions?: { respondToReads: boolean },
  controllerOptions: CaptureControllerOptions = {},
) {
  const board = new MockBoardTransport(boardOptions);
  const controller = new CaptureController(board, { isMock: true, ...controllerOptions });
  return { board, controller };
}

describe('CaptureController (scaffold)', () => {
  it('reports codec-only failures without claiming production writes stopped', async () => {
    const probe = PROBES.find(item => item.group === 'setup' && item.id === 'P1')!;
    const apply = probe.apply!;
    probe.apply = (record, sample) => {
      apply(record, sample);
      record[0] ^= 1;
    };
    const controller = new CaptureController(
      new MockBoardTransport({ allowWrites: true }),
      { isMock: true },
    );
    try {
      await controller.connect();
      await controller.prepareVerification();
      await controller.runVerification({ setup: 99, instrument: 89, list: 9, arp: 10 }, true, true);

      expect(controller.snapshot.verificationReport?.outcome).toBe('failed');
      expect(controller.snapshot.verificationStatus)
        .toContain('Codec check found a mismatch; production writes completed');
    } finally {
      probe.apply = apply;
      controller.close();
    }
  });

  it('reports codec setup failures without calling them mismatches', async () => {
    const controller = new CaptureController(
      new MockBoardTransport(),
      { isMock: true },
    );
    try {
      await controller.connect();
      await controller.prepareVerification();
      await controller.runVerification(
        { setup: 0, instrument: 89, list: 9, arp: 10 },
        true,
        true,
        undefined,
        { checks: ['codec'] },
      );

      expect(controller.snapshot.verificationReport?.outcome).toBe('failed');
      expect(controller.snapshot.verificationStatus).toContain('Diagnostic setup failed');
      expect(controller.snapshot.verificationStatus).not.toContain('mismatch');
    } finally {
      controller.close();
    }
  });

  it('retains distinct reports and receipts across consecutive runs', async () => {
    const controller = new CaptureController(new MockBoardTransport({ allowWrites: true }), { isMock: true });
    await controller.connect();
    const slots = { setup: 99, instrument: 89, list: 9, arp: 10 };
    await controller.prepareVerification();
    const backup = controller.verificationBackupFile()?.data;
    const backupName = controller.verificationBackupFile()?.name;
    expect(backup).toBeInstanceOf(Uint8Array);
    if (!(backup instanceof Uint8Array)) throw new Error('Expected backup bytes');
    await controller.runVerification(slots, true, true);
    const first = controller.snapshot.diagnosticFiles[0];
    expect(first.name).toBe('verification-' + controller.snapshot.verificationReport?.runId + '.json');
    expect(controller.snapshot.verificationReport?.backupFile).toBe(backupName);
    await controller.prepareVerification();
    expect(controller.verificationBackupFile()?.name).not.toBe(backupName);
    expect(controller.snapshot.diagnosticFiles).toEqual([first]);
    await controller.runVerification(slots, true, true, undefined, { checks: ['codec'] });
    await controller.recoverMasterSettings(backup, true, backupName);
    const files = controller.snapshot.diagnosticFiles;
    expect(files).toHaveLength(3);
    expect(new Set(files.map(file => file.name)).size).toBe(3);
    const receipt = files[2];
    expect(typeof receipt.data).toBe('string');
    const receiptData = JSON.parse(receipt.data as string);
    expect(receipt.name).toBe('master-recovery-' + receiptData.runId + '.json');
    expect(receiptData.outcome).toBe('verified');
    expect(receiptData.backupFile).toBe(backupName);
    await controller.prepareVerification();
    expect(controller.snapshot.diagnosticFiles).toEqual(files);
    controller.close();
  });

  it('blocks master recovery while editor changes are staged', async () => {
    const board = new MockBoardTransport({ allowWrites: true });
    const initial = validSetupImage();
    const recoveryTarget = Uint8Array.from(initial);
    recoveryTarget[30] = 16;
    const checksum = computeNvrsumRange(recoveryTarget, 0, CHECKSUM_COVERED);
    recoveryTarget[CHECKSUM_OFFSET] = checksum & 0xff;
    recoveryTarget[CHECKSUM_OFFSET + 1] = (checksum >> 8) & 0xff;
    (board as unknown as { region: Uint8Array }).region = Uint8Array.from(initial);
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();
    controller.setWriteImmediately(false);

    expect(await controller.saveMaster({ params: { MP1: 8, MP2: MOCK_UNIT_ID } })).toBe(true);
    expect(controller.snapshot.hasPendingChanges).toBe(true);
    await controller.recoverMasterSettings(recoveryTarget, true);

    expect(board.sent.some((message) => message[4] === MSG_WRITE)).toBe(false);
    expect((board as unknown as { region: Uint8Array }).region).toEqual(initial);
    expect(controller.snapshot.hasPendingChanges).toBe(true);
    expect(controller.snapshot.verificationStatus).toContain('staged changes');
    controller.close();
  });

  it('starts disconnected, with no ports and nothing selectable', () => {
    const { controller } = connectController();
    const snapshot = controller.snapshot;
    expect(snapshot.isMock).toBe(true);
    expect(snapshot.transportState).toBe('idle');
    expect(snapshot.unitId).toBeNull();
    expect(snapshot.unitIdText).toBe('unknown');
    expect(snapshot.inputPorts).toEqual([]);
    expect(snapshot.outputPorts).toEqual([]);
    expect(snapshot.canConnect).toBe(true);
    expect(snapshot.canSelectPorts).toBe(false);
    expect(snapshot.canClose).toBe(false);
  });

  it('connects one-click against the mock board and probes the unit', async () => {
    const { board, controller } = connectController();
    await controller.connect();
    const snapshot = controller.snapshot;
    expect(snapshot.transportState).toBe('ready');
    expect(snapshot.unitId).toBe(MOCK_UNIT_ID);
    expect(snapshot.unitIdText).toBe('$10');
    expect(snapshot.canSelectPorts).toBe(true);
    expect(snapshot.canClose).toBe(true);
    expect(snapshot.inputPorts.map((port) => port.id)).toEqual(['mock-input']);
    expect(snapshot.outputPorts.map((port) => port.id)).toEqual(['mock-output']);
    expect(snapshot.selectedInputId).toBe('mock-input');
    expect(snapshot.selectedOutputId).toBe('mock-output');
    // The probe was a 1-byte read at $201F, the webmidi convention.
    expect(board.sent).toHaveLength(1);
    expect(board.sent[0]?.[4]).toBe(0x06); // Read
  });

  it('emits a snapshot on every state change', async () => {
    const { controller } = connectController();
    const seen: string[] = [];
    const unsubscribe = controller.onChange((snapshot) => {
      seen.push(snapshot.transportState);
    });
    await controller.connect();
    unsubscribe();
    expect(seen[0]).toBe('awaiting-ports');
    expect(seen).toContain('probing');
    expect(seen.at(-1)).toBe('ready');
  });

  it('re-selects ports and re-probes when a port is re-picked', async () => {
    const { board, controller } = connectController();
    await controller.connect();
    const probesBefore = board.sent.length;
    controller.selectInput('mock-input');
    controller.selectOutput('mock-output');
    // Re-selection refreshes the working ID after a master write.
    expect(board.sent.length).toBe(probesBefore + 2);
    await Promise.resolve();
    expect(controller.snapshot.transportState).toBe('ready');
  });

  it('rejects an unknown port selection', async () => {
    const { controller } = connectController();
    await controller.connect();
    expect(() => controller.selectInput('not-a-port')).toThrow();
  });

  it('closes the session', async () => {
    const { controller } = connectController();
    await controller.connect();
    controller.close();
    expect(controller.snapshot.transportState).toBe('closed');
    expect(controller.snapshot.unitId).toBeNull();
    expect(controller.snapshot.canConnect).toBe(false);
  });

  it('ignores a second connect while one is in flight', async () => {
    const { controller } = connectController();
    await Promise.all([controller.connect(), controller.connect()]);
    expect(controller.snapshot.transportState).toBe('ready');
  });

  it('lists ports with stable identities once access is granted', async () => {
    const { controller } = connectController();
    await controller.connect();
    const ports: MidiPortInfo[] = controller.snapshot.inputPorts;
    expect(ports[0]?.name).toBe('MIDIBoard (mock) — MIDI IN');
    expect(ports[0]?.manufacturer).toBe('Kurzweil (mock)');
    expect(ports[0]?.connection).toBe('open');
  });
});

describe('CaptureController (read all)', () => {
  it('opens a saved image in a separate offline workspace', async () => {
    const { board, controller } = connectController();
    await controller.connect();
    const sentBeforeOpen = board.sent.length;
    const backup = validSetupImage();
    const originalBackup = Uint8Array.from(backup);
    expect(controller.openEditorImage(backup, 'saved-backup.bin')).toBe(true);

    expect(controller.snapshot.workspaceMode).toBe('offline');
    expect(controller.snapshot.workspaceName).toBe('saved-backup.bin');
    expect(controller.snapshot.raw).toEqual(backup);
    expect(controller.snapshot.canRead).toBe(false);
    await controller.readAll();
    expect(controller.snapshot.error).toBe('Close the offline image before reading device memory.');
    const master = decodeDeviceMemory(backup).master;
    expect(await controller.saveMaster({ params: { ...master.params, MP1: 8 } })).toBe(true);

    expect(backup).toEqual(originalBackup);
    expect(board.sent).toHaveLength(sentBeforeOpen);
    controller.close();
  });

  it('creates and edits every record type offline without sending device writes', async () => {
    const { board, controller } = connectController();
    expect(controller.createNewEditorImage()).toBe(true);
    expect(controller.snapshot.workspaceMode).toBe('offline');
    expect(controller.snapshot.rawCurrent).toBe(false);

    const original = decodeDeviceMemory(controller.snapshot.raw!);
    expect(await controller.saveMaster({ params: { MP1: 8, MP2: 0 } })).toBe(true);
    expect(await controller.saveSetup({
      ...original.setups[0]!,
      params: { ...original.setups[0]!.params, P26: 48 },
    })).toBe(true);
    expect(await controller.saveInstrument({
      ...original.instruments[0]!,
      params: { ...original.instruments[0]!.params, P2: 5 },
    })).toBe(true);
    const midi = original.lists[0] as MidiList;
    expect(await controller.saveMidiList({
      ...midi,
      params: { ...midi.params, P1: 1, P3: 0x90 },
    })).toBe(true);

    const arpParams: ArpNoteList['params'] = {
      P1: 0, P2: 99, P3: 0, P4: 0, P5: 0, P6: 0, P7: 0, P8: 0, P9: 0,
      P10: 0, P11: 0, P12: 0, P13: 0, P14: 0, P15: 0, P16: 0, P17: 0, P18: 0,
      P19: 0,
      'P20.high': 0, 'P20.low': 0, 'P21.high': 0, 'P21.low': 0,
      'P22.high': 0, 'P22.low': 0, 'P23.high': 0, 'P23.low': 0,
      'P24.high': 0, 'P24.low': 0, 'P25.high': 0, 'P25.low': 0,
      'P26.high': 0, 'P26.low': 0, 'P27.high': 0, 'P27.low': 0,
    };
    expect(await controller.saveArpList({
      kind: 'arp', bank: 'aux', number: 90, params: arpParams,
    })).toBe(true);
    expect(await controller.saveBinBanks(original.binBanks.map(bank => ({
      ...bank,
      setups: [99, ...bank.setups.slice(1)],
    })))).toBe(true);

    const edited = decodeDeviceMemory(controller.snapshot.raw!);
    expect(edited.master.params.MP1).toBe(8);
    expect(edited.setups[0]?.params.P26).toBe(48);
    expect(edited.instruments[0]?.params.P2).toBe(5);
    expect((edited.lists.find(list => list.bank === 'main' && list.number === 90) as MidiList).params.P3)
      .toBe(0x90);
    expect(edited.lists.find(list => list.bank === 'aux' && list.number === 90)?.kind).toBe('arp');
    expect(edited.binBanks[0]?.setups[0]).toBe(99);
    expect(controller.snapshot.offlineChanged).toBe(true);
    expect(controller.snapshot.hasPendingChanges).toBe(false);
    expect(await controller.undo()).toBe(true);
    const afterUndo = decodeDeviceMemory(controller.snapshot.raw!);
    expect(afterUndo.binBanks[0]?.setups[0]).toBe(original.binBanks[0]?.setups[0]);
    expect(afterUndo.master.params.MP1).toBe(8);
    expect(board.sent).toEqual([]);
    expect(controller.closeEditorImage()).toBe(false);
    expect(controller.closeEditorImage(true)).toBe(true);
    controller.close();
  });

  it('keeps offline edit history isolated from hardware verification preparation', async () => {
    const { board, controller } = connectController();
    expect(controller.createNewEditorImage()).toBe(true);
    const initialImage = Uint8Array.from(controller.snapshot.raw!);
    const memory = decodeDeviceMemory(initialImage);
    expect(await controller.saveMaster({
      params: { ...memory.master.params, MP1: 8 },
    })).toBe(true);

    await controller.prepareVerification();

    expect(controller.snapshot.verificationStatus)
      .toBe('Close the offline image before preparing hardware verification.');
    expect(await controller.undo()).toBe(true);
    expect(controller.snapshot.raw).toEqual(initialImage);
    expect(board.sent).toEqual([]);
    controller.close();
  });

  it('reads the full 8192-byte region into raw and the hex view', async () => {
    const { controller } = connectController();
    expect(controller.snapshot.canRead).toBe(false); // Not connected yet.
    await controller.connect();
    expect(controller.snapshot.canRead).toBe(true);
    await controller.readAll();
    const snapshot = controller.snapshot;
    expect(snapshot.sessionState).toBe('ready');
    expect(snapshot.raw).toBeInstanceOf(Uint8Array);
    expect(snapshot.raw?.length).toBe(8192);
    // The mock region is deterministic — the read must reproduce it exactly.
    expect(snapshot.raw).toEqual(createMockBoardRegion());
    const lines = snapshot.hexView?.split('\n') ?? [];
    expect(lines).toHaveLength(512);
    expect(lines[0]?.startsWith('0000: 2A')).toBe(true);
    expect(snapshot.error).toBeNull();
    expect(snapshot.progress).toBeNull();
    expect(snapshot.canRead).toBe(true); // A finished read re-enables itself.
  });

  it('reports progress once per 512-byte chunk, up to 8192', async () => {
    const { controller } = connectController();
    await controller.connect();
    const seen: number[] = [];
    const unsubscribe = controller.onChange((s) => {
      if (s.progress !== null) seen.push(s.progress.bytesRead);
    });
    await controller.readAll();
    unsubscribe();
    // The final 100% snapshot is emitted once for the progress event and once
    // for the session's transition to ready — collapse consecutive duplicates.
    const distinct = seen.filter((value, i) => seen[i - 1] !== value);
    expect(distinct).toEqual(Array.from({ length: 16 }, (_, i) => (i + 1) * 512));
    expect(controller.snapshot.progress).toBeNull(); // Cleared when the read ends.
  });

  it('refuses to read before the unit is connected', async () => {
    const { controller } = connectController();
    await controller.readAll();
    const snapshot = controller.snapshot;
    expect(snapshot.error).toBe('Connect to the unit first.');
    expect(snapshot.sessionState).toBe('disconnected');
    expect(snapshot.raw).toBeNull();
    expect(snapshot.progress).toBeNull();
  });

  it('times out and reports the failure when the board stops answering', async () => {
    const { controller } = connectController(
      { respondToReads: false },
      { sessionOptions: { timeoutMs: 50 } },
    );
    await controller.connect(); // The probe is still answered — the board is alive.
    expect(controller.snapshot.transportState).toBe('ready');
    await controller.readAll();
    const snapshot = controller.snapshot;
    expect(snapshot.sessionState).toBe('error');
    expect(snapshot.error).toMatch(/timed out/i);
    expect(snapshot.raw).toBeNull();
    expect(snapshot.progress).toBeNull();
    expect(snapshot.canRead).toBe(true); // The user can retry.
  });

  it('re-reads (refresh) from a session that is already in sync', async () => {
    const { controller } = connectController();
    await controller.connect();
    await controller.readAll();
    await controller.readAll(); // Refresh path, not a fresh connect.
    const snapshot = controller.snapshot;
    expect(snapshot.sessionState).toBe('ready');
    expect(snapshot.raw).toEqual(createMockBoardRegion());
    expect(snapshot.error).toBeNull();
  });

  it('takes the required initial full snapshot before a record refresh', async () => {
    const { board, controller } = connectController();
    await controller.connect();
    board.sent.splice(0);

    await controller.refreshRecord('setup', 1);

    const reads = board.sent.filter(message => message[4] === MSG_READ);
    expect(reads).toHaveLength(NVRAM_SIZE / 512);
    expect(reads[0]).toEqual(buildRead(REGION_START, 512, MOCK_UNIT_ID));
    expect(controller.snapshot.raw).toEqual(createMockBoardRegion());
    controller.close();
  });

  it('refreshes only selected record ranges after the initial full read', async () => {
    const board = new MockBoardTransport();
    const initial = validSetupImage();
    const arpOffset = memoryRecordRange('list', 90).offset;
    initial[arpOffset + 1] = 99;
    const checksum = computeNvrsumRange(initial, 0, CHECKSUM_COVERED);
    initial[CHECKSUM_OFFSET] = checksum & 0xff;
    initial[CHECKSUM_OFFSET + 1] = checksum >> 8;
    (board as unknown as { region: Uint8Array }).region = initial;
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();

    const targets = [
      { kind: 'setup', number: 2, bank: 'main' },
      { kind: 'instrument', number: 1, bank: 'main' },
      { kind: 'instrument', number: 1, bank: 'aux' },
      { kind: 'list', number: 90, bank: 'main' },
      { kind: 'list', number: 90, bank: 'aux' },
    ] as const;
    for (const target of targets) {
      board.sent.splice(0);
      await controller.refreshRecord(target.kind, target.number, target.bank);
      const { offset, length } = memoryRecordRange(target.kind, target.number, target.bank);
      expect(board.sent.filter(message => message[4] === MSG_READ)).toEqual([
        buildRead(REGION_START + offset, length, MOCK_UNIT_ID),
      ]);
    }

    board.sent.splice(0);
    await controller.refreshMaster();
    const reads = board.sent.filter(message => message[4] === MSG_READ);
    expect(reads).toEqual([
      buildRead(0x201f, 1, 0),
      buildRead(REGION_START + 30, 2, MOCK_UNIT_ID),
    ]);
    expect(controller.snapshot.sessionState).toBe('ready');
    controller.close();
  });

  it('does a full read when Master refresh probes a different unit', async () => {
    const board = new MockBoardTransport();
    const unitB = validSetupImage();
    const unitBId = 0x21;
    unitB[0] ^= 1;
    unitB[31] = unitBId;
    updateChecksum(unitB);
    (board as unknown as { region: Uint8Array }).region = validSetupImage();
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();

    const device = board as unknown as { region: Uint8Array; activeUnitId: number };
    device.region = unitB;
    device.activeUnitId = unitBId;
    board.sent.splice(0);
    await controller.refreshMaster();

    const reads = board.sent.filter(message => message[4] === MSG_READ);
    expect(reads).toHaveLength(NVRAM_SIZE / 512 + 1);
    expect(reads).toContainEqual(buildRead(REGION_START, 512, unitBId));
    expect(controller.snapshot.raw).toEqual(unitB);
    expect(controller.snapshot.error).toBeNull();
    controller.close();
  });

  it('merges a refreshed record into the cached image and recalculates its checksum', async () => {
    const board = new MockBoardTransport();
    const image = validSetupImage();
    (board as unknown as { region: Uint8Array }).region = image;
    const controller = new CaptureController(board, { isMock: true });
    await controller.connect();
    await controller.readAll();

    const setup2Offset = memoryRecordRange('setup', 2).offset;
    image[setup2Offset + 15] = 120;
    const checksum = computeNvrsumRange(image, 0, CHECKSUM_COVERED);
    image[CHECKSUM_OFFSET] = checksum & 0xff;
    image[CHECKSUM_OFFSET + 1] = checksum >> 8;
    await controller.refreshRecord('setup', 2);

    expect(decodeDeviceMemory(controller.snapshot.raw!).setups[1]?.params.P26).toBe(180);
    expect(controller.snapshot.raw?.[CHECKSUM_OFFSET]).toBe(image[CHECKSUM_OFFSET]);
    expect(controller.snapshot.raw?.[CHECKSUM_OFFSET + 1]).toBe(image[CHECKSUM_OFFSET + 1]);
    controller.close();
  });

  it('saves an edited Setup through the ordinary-save write gate', async () => {
    vi.stubGlobal('localStorage', undefined);
    try {
      const board = new MockBoardTransport({ allowWrites: true });
      (board as unknown as { region: Uint8Array }).region = validSetupImage();
      const controller = new CaptureController(board, { isMock: true });
      await controller.connect();
      await controller.readAll();
      if (!controller.snapshot.raw) throw new Error('Expected a full image');
      const memory = decodeDeviceMemory(controller.snapshot.raw);
      const setup = memory.setups[0];
      if (!setup) throw new Error('Expected Setup 1');
      const edited = { ...setup, params: { ...setup.params, P26: 120 } };

      expect(await controller.saveSetup(edited)).toBe(true);
      expect(decodeDeviceMemory(controller.snapshot.raw!).setups[0]?.params.P26).toBe(120);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('undoes and redoes only the saved Setup when another record changed on-device', async () => {
    vi.stubGlobal('localStorage', undefined);
    const board = new MockBoardTransport({ allowWrites: true });
    const initial = validSetupImage();
    (board as unknown as { region: Uint8Array }).region = Uint8Array.from(initial);
    const controller = new CaptureController(board, { isMock: true });
    try {
      await controller.connect();
      await controller.readAll();
      const setup = decodeDeviceMemory(initial).setups[0]!;
      const edited = { ...setup, params: { ...setup.params, P26: 120 } };
      expect(await controller.saveSetup(edited)).toBe(true);

      const otherOffset = memoryRecordRange('setup', 2).offset + 15;
      const deviceImage = (board as unknown as { region: Uint8Array }).region;
      deviceImage[otherOffset] = deviceImage[otherOffset]! ^ 1;
      const otherRecordValue = deviceImage[otherOffset];
      updateChecksum(deviceImage);
      board.sent.splice(0);

      expect(await controller.undo()).toBe(true);
      expect(deviceImage[otherOffset]).toBe(otherRecordValue);
      expect(board.sent.filter(message => message[4] === MSG_READ))
        .toContainEqual(buildRead(
          REGION_START + memoryRecordRange('setup', 1).offset,
          memoryRecordRange('setup', 1).length,
          MOCK_UNIT_ID,
        ));
      expect(board.sent.filter(message => message[4] === MSG_READ))
        .not.toContainEqual(buildRead(REGION_START, 512, MOCK_UNIT_ID));

      expect(await controller.redo()).toBe(true);
      expect(deviceImage[otherOffset]).toBe(otherRecordValue);
      expect(decodeDeviceMemory(deviceImage).setups[0]?.params.P26).toBe(120);
    } finally {
      controller.close();
      vi.unstubAllGlobals();
    }
  });

  it('refuses immediate undo when the saved record changed on-device', async () => {
    vi.stubGlobal('localStorage', undefined);
    const board = new MockBoardTransport({ allowWrites: true });
    (board as unknown as { region: Uint8Array }).region = validSetupImage();
    const controller = new CaptureController(board, { isMock: true });
    try {
      await controller.connect();
      await controller.readAll();
      const setup = decodeDeviceMemory(controller.snapshot.raw!).setups[0]!;
      expect(await controller.saveSetup({
        ...setup,
        params: { ...setup.params, P26: 120 },
      })).toBe(true);

      const deviceImage = (board as unknown as { region: Uint8Array }).region;
      const setupOffset = memoryRecordRange('setup', 1).offset + 15;
      deviceImage[setupOffset] = deviceImage[setupOffset]! ^ 1;
      updateChecksum(deviceImage);
      board.sent.splice(0);

      expect(await controller.undo()).toBe(false);
      expect(controller.snapshot.error).toContain('live record differs');
      expect(board.sent.filter(message => message[4] === MSG_WRITE)).toHaveLength(0);
    } finally {
      controller.close();
      vi.unstubAllGlobals();
    }
  });

  it('uses a full write when immediate edits include previously staged records', async () => {
    vi.stubGlobal('localStorage', undefined);
    const board = new MockBoardTransport({ allowWrites: true });
    (board as unknown as { region: Uint8Array }).region = validSetupImage();
    const controller = new CaptureController(board, { isMock: true });
    try {
      await controller.connect();
      await controller.readAll();
      const memory = decodeDeviceMemory(controller.snapshot.raw!);
      const setup1 = memory.setups[0]!;
      const instrument = memory.instruments[0]!;
      const editedP2 = instrument.params.P2 === 64 ? 63 : 64;
      controller.setWriteImmediately(false);
      expect(await controller.saveSetup({
        ...setup1,
        params: { ...setup1.params, P26: 120 },
      })).toBe(true);
      controller.setWriteImmediately(true);
      board.sent.splice(0);
      expect(await controller.saveInstrument({
        ...instrument,
        params: { ...instrument.params, P2: editedP2 },
      }), controller.snapshot.error ?? 'no error').toBe(true);

      expect(board.sent.filter(message => message[4] === MSG_READ))
        .toContainEqual(buildRead(REGION_START, VERIFICATION_READ_CHUNK_SIZE, MOCK_UNIT_ID));
      const written = (board as unknown as { region: Uint8Array }).region;
      const decoded = decodeDeviceMemory(written);
      expect(decoded.setups[0]?.params.P26).toBe(120);
      expect(decoded.instruments[0]?.params.P2).toBe(editedP2);
    } finally {
      controller.close();
      vi.unstubAllGlobals();
    }
  });

  it('is busy while a read is in flight, and recovers after the timeout', async () => {
    const { controller } = connectController(
      { respondToReads: false },
      { sessionOptions: { timeoutMs: 300 } },
    );
    await controller.connect();
    const pending = controller.readAll();
    expect(controller.snapshot.busy).toBe(true);
    expect(controller.snapshot.canRead).toBe(false);
    await pending;
    expect(controller.snapshot.busy).toBe(false);
    expect(controller.snapshot.canRead).toBe(true);
  });

  it('offers the capture downloads after a read, named from the label', async () => {
    const { controller } = connectController();
    expect(controller.snapshot.canDownload).toBe(false);
    expect(controller.downloadFiles('board')).toEqual([]);
    await controller.connect();
    await controller.readAll();
    expect(controller.snapshot.canDownload).toBe(true);
    const files = controller.downloadFiles('my board (v3)!');
    expect(files.map((file) => file.name)).toEqual([
      'my-board-v3.bin',
      'my-board-v3.syx',
      'my-board-v3.json',
      'my-board-v3.log',
    ]);
    expect(files[0]?.data).toEqual(createMockBoardRegion());
    expect(files[3]?.data).toBe(controller.log());
  });

  it('logs the wire conversation end to end, and the log replays', async () => {
    const { controller } = connectController();
    await controller.connect();
    await controller.readAll();
    const entries = parseSessionLog(controller.log());
    // The probe is a self-send inside the transport's own connect() — its
    // request is invisible to the tap — but its reply is: one leading `in`,
    // then 16 read exchanges.
    expect(entries[0]?.dir).toBe('in');
    expect(entries.filter((entry) => entry.dir === 'out')).toHaveLength(16);
    expect(entries.filter((entry) => entry.dir === 'in')).toHaveLength(17);
    const replay = new ReplayTransport(controller.log(), { strict: true, timing: 'instant' });
    const received: Uint8Array[] = [];
    replay.onMessage((message) => received.push(message));
    for (const entry of entries) {
      if (entry.dir === 'out') replay.send(hexToBytes(entry.hex));
    }
    await Promise.resolve(); // `instant` delivers via queueMicrotask.
    // A leading `in` precedes the first out — the replay skips it on purpose.
    const firstOut = entries.findIndex((entry) => entry.dir === 'out');
    const expected = entries
      .slice(firstOut)
      .filter((entry) => entry.dir === 'in')
      .map((entry) => hexToBytes(entry.hex));
    expect(received).toHaveLength(expected.length);
    for (let i = 0; i < received.length; i += 1) {
      expect(received[i]).toEqual(expected[i]);
    }
  });
});

describe('CaptureController (image freshness)', () => {
  it('keeps diagnostics hex and downloads on the device image during offline editing', async () => {
    const board = new MockBoardTransport();
    (board as unknown as { region: Uint8Array }).region = validSetupImage();
    const controller = new CaptureController(board, { isMock: true });
    try {
      await controller.connect();
      await controller.readAll();
      const deviceImage = Uint8Array.from(controller.snapshot.raw!);
      const offlineImage = Uint8Array.from(deviceImage);
      offlineImage[0] = 1;
      const checksum = computeNvrsumRange(offlineImage, 0, CHECKSUM_COVERED);
      offlineImage[CHECKSUM_OFFSET] = checksum & 0xff;
      offlineImage[CHECKSUM_OFFSET + 1] = (checksum >> 8) & 0xff;
      expect(controller.openEditorImage(offlineImage, 'different-offline.bin')).toBe(true);

      expect(controller.snapshot.raw).toEqual(offlineImage);
      expect(controller.snapshot.hexView).toBe(formatHexView(deviceImage));
      expect(controller.downloadFiles('device-read').find(file => file.name.endsWith('.bin'))?.data)
        .toEqual(deviceImage);
    } finally {
      controller.close();
    }
  });

  /**
   * A mock board with a pluggable connection: a test can fire `device-lost`
   * (unit unplugged) and re-plug it, which the mock board cannot express on
   * its own (its ports are static and it has no loss path).
   */
  class DisconnectBoard extends MockBoardTransport {
    private disconnected = false;
    private readonly shadowListeners = new Set<(state: MidiTransportState) => void>();
    override get state(): MidiTransportState {
      return this.disconnected ? 'device-lost' : super.state;
    }
    override onState(callback: (state: MidiTransportState) => void): () => void {
      this.shadowListeners.add(callback);
      const off = super.onState(callback);
      return () => {
        this.shadowListeners.delete(callback);
        off();
      };
    }
    /** The unit is unplugged: the selected ports stop replying. */
    drop(): void {
      this.disconnected = true;
      for (const listener of [...this.shadowListeners]) listener('device-lost');
    }
    /** The unit is re-plugged: the ports re-open and the board re-probes. */
    async reconnect(): Promise<void> {
      this.disconnected = false;
      this.selectOutput('mock-output');
      await Promise.resolve();
    }
  }

  function waitForState(board: MockBoardTransport, state: MidiTransportState): Promise<void> {
    if (board.state === state) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const off = board.onState((current) => {
        if (current === state) {
          off();
          resolve();
        }
      });
    });
  }

  it('marks the image stale after an output-port change, and current after a fresh read', async () => {
    const { board, controller } = connectController();
    try {
      await controller.connect();
      await controller.readAll();
      expect(controller.snapshot.rawCurrent).toBe(true);

      // Re-picking the output port re-probes the board (the mock has a single
      // port; the controller path is the same one a real port change walks).
      controller.selectOutput('mock-output');
      await waitForState(board, 'ready');
      const stale = controller.snapshot;
      expect(stale.transportState).toBe('ready');
      expect(stale.rawCurrent).toBe(false);
      // The stale image is retained — downloads and editors keep showing it.
      expect(stale.raw).toBeInstanceOf(Uint8Array);
      expect(stale.canDownload).toBe(true);

      await controller.readAll();
      expect(controller.snapshot.rawCurrent).toBe(true);
    } finally {
      controller.close();
    }
  });

  it('keeps a pre-loss image stale across device loss and reconnect until a fresh read', async () => {
    const board = new DisconnectBoard();
    const controller = new CaptureController(board, { isMock: true });
    try {
      await controller.connect();
      await controller.readAll();
      expect(controller.snapshot.rawCurrent).toBe(true);
      expect(controller.snapshot.unitId).toBe(MOCK_UNIT_ID);

      board.drop();
      expect(controller.snapshot.transportState).toBe('device-lost');
      expect(controller.snapshot.rawCurrent).toBe(false);
      expect(controller.snapshot.raw).toBeInstanceOf(Uint8Array);

      await board.reconnect();
      expect(controller.snapshot.transportState).toBe('ready');
      expect(controller.snapshot.unitId).toBe(MOCK_UNIT_ID);
      // Ready again on the same unit — but the image predates the loss.
      expect(controller.snapshot.rawCurrent).toBe(false);

      await controller.readAll();
      expect(controller.snapshot.rawCurrent).toBe(true);
    } finally {
      controller.close();
    }
  });
});

describe('CaptureController (saved-image restore)', () => {
  function validTarget(): Uint8Array {
    const target = createMockBoardRegion();
    target[0] ^= 0x01;
    const checksum = computeNvrsumRange(target, 0, CHECKSUM_COVERED);
    target[CHECKSUM_OFFSET] = checksum & 0xff;
    target[CHECKSUM_OFFSET + 1] = checksum >> 8;
    return target;
  }

  it('imports, prepares, restores and reads back the target', async () => {
    vi.stubGlobal('localStorage', undefined);
    try {
      const board = new MockBoardTransport({ allowWrites: true });
      const controller = new CaptureController(board, { isMock: true });
      await controller.connect();
      const target = validTarget();
      expect(controller.importImage(target, 'target.json')).toBe(true);
      expect(controller.snapshot.restoreTarget).toEqual(target);
      await controller.prepareRestore();
      expect(controller.snapshot.preRestoreReady).toBe(true);
      expect(controller.preRestoreFile()?.name).toMatch(/^pre-restore-backup-.+\.bin$/);
      const result = await controller.restoreSavedImage(true);
      expect(result).toContain('verified byte-for-byte');
      expect(controller.snapshot.raw).toEqual(target);
      expect(controller.snapshot.preRestoreReady).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('invalidates the device image after restoring while an offline image is open', async () => {
    vi.stubGlobal('localStorage', undefined);
    let controller: CaptureController | null = null;
    try {
      const board = new MockBoardTransport({ allowWrites: true });
      (board as unknown as { region: Uint8Array }).region = validSetupImage();
      controller = new CaptureController(board, { isMock: true });
      await controller.connect();
      await controller.readAll();
      await controller.prepareVerification();
      expect(controller.snapshot.verificationReady).toBe(true);

      const deviceImage = Uint8Array.from(controller.snapshot.raw!);
      expect(controller.openEditorImage(deviceImage, 'offline-copy.bin')).toBe(true);
      const master = decodeDeviceMemory(controller.snapshot.raw!).master;
      expect(await controller.saveMaster({
        params: { ...master.params, MP1: 8 },
      })).toBe(true);

      const target = Uint8Array.from(deviceImage);
      target[30] = 5;
      const checksum = computeNvrsumRange(target, 0, CHECKSUM_COVERED);
      target[CHECKSUM_OFFSET] = checksum & 0xff;
      target[CHECKSUM_OFFSET + 1] = (checksum >> 8) & 0xff;
      controller.importImage(target, 'target.bin');
      await controller.prepareRestore();
      expect(controller.snapshot.preRestoreReady).toBe(true);
      expect(await controller.restoreSavedImage(true)).toContain('verified byte-for-byte');
      expect(controller.snapshot.verificationReady).toBe(false);

      expect(controller.closeEditorImage(true)).toBe(true);
      expect(controller.snapshot.rawCurrent).toBe(false);
      const staleMaster = decodeDeviceMemory(controller.snapshot.raw!).master;
      expect(await controller.saveMaster({
        params: { ...staleMaster.params, MP1: 7 },
      })).toBe(false);
      expect(controller.snapshot.error).toContain('Refresh the selected unit');
    } finally {
      controller?.close();
      vi.unstubAllGlobals();
    }
  });

  it('refuses restore without preparation or saved-backup confirmation', async () => {
    vi.stubGlobal('localStorage', undefined);
    try {
      const board = new MockBoardTransport({ allowWrites: true });
      const controller = new CaptureController(board, { isMock: true });
      await controller.connect();
      controller.importImage(validTarget(), 'target.json');
      const writesBefore = board.sent.filter((message) => message[4] === MSG_WRITE).length;
      await controller.restoreSavedImage(true);
      expect(board.sent.filter((message) => message[4] === MSG_WRITE)).toHaveLength(writesBefore);
      await controller.prepareRestore();
      await controller.restoreSavedImage(false);
      expect(board.sent.filter((message) => message[4] === MSG_WRITE)).toHaveLength(writesBefore);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps a target separate from device reads', async () => {
    vi.stubGlobal('localStorage', undefined);
    try {
      const board = new MockBoardTransport({ allowWrites: true });
      const controller = new CaptureController(board, { isMock: true });
      await controller.connect();
      const target = validTarget();
      controller.importImage(target, 'target.json');
      await controller.readAll();
      expect(controller.snapshot.restoreTarget).toEqual(target);
      expect(controller.snapshot.raw).toEqual(createMockBoardRegion());
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('clears a prepared backup on a new import or port change', async () => {
    vi.stubGlobal('localStorage', undefined);
    try {
      const board = new MockBoardTransport({ allowWrites: true });
      const controller = new CaptureController(board, { isMock: true });
      await controller.connect();
      controller.importImage(validTarget(), 'first.json');
      await controller.prepareRestore();
      expect(controller.snapshot.preRestoreReady).toBe(true);
      controller.importImage(validTarget(), 'second.json');
      expect(controller.snapshot.preRestoreReady).toBe(false);

      controller.importImage(validTarget(), 'third.json');
      await controller.prepareRestore();
      expect(controller.snapshot.preRestoreReady).toBe(true);
      controller.selectInput('mock-input');
      expect(controller.snapshot.preRestoreReady).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(['rollback', 'retry'] as const)(
    'recovers an interrupted restore with %s',
    async (direction) => {
      vi.stubGlobal('localStorage', undefined);
      vi.useFakeTimers();
      try {
        const board = new MockBoardTransport({ allowWrites: true });
        const controller = new CaptureController(board, { isMock: true });
        await controller.connect();
        const target = validTarget();
        controller.importImage(target, 'target.json');
        await controller.prepareRestore();
        const backupFile = controller.preRestoreFile();
        expect(backupFile?.data).toBeInstanceOf(Uint8Array);
        if (!(backupFile?.data instanceof Uint8Array)) throw new Error('Expected pre-restore backup');
        const backup = Uint8Array.from(backupFile.data);

        const send = board.send.bind(board);
        let dropped = false;
        board.send = (bytes) => {
          if (!dropped && bytes[4] === MSG_WRITE) {
            dropped = true;
            return;
          }
          send(bytes);
        };

        const restore = controller.restoreSavedImage(true);
        await vi.runAllTimersAsync();
        expect(await restore).toContain('Restore not completed');

        await controller.prepareRestore();
        const writeCount = board.sent.filter((message) => message[4] === MSG_WRITE).length;
        expect(await controller.restoreSavedImage(true)).toContain('Recovery is required');
        expect(board.sent.filter((message) => message[4] === MSG_WRITE)).toHaveLength(writeCount);

        const recovery = controller.recoverRestore(backup, target, direction, true);
        await vi.runAllTimersAsync();
        expect(await recovery).toContain(direction === 'rollback' ? 'rolled back' : 'retried');
        expect(controller.snapshot.raw).toEqual(direction === 'rollback' ? backup : target);

        await controller.prepareRestore();
        await vi.runAllTimersAsync();
        const acceptedWriteCount = board.sent.filter((message) => message[4] === MSG_WRITE).length;
        await controller.restoreSavedImage(true);
        await vi.runAllTimersAsync();
        expect(board.sent.filter((message) => message[4] === MSG_WRITE).length).toBeGreaterThanOrEqual(
          acceptedWriteCount,
        );
      } finally {
        vi.useRealTimers();
        vi.unstubAllGlobals();
      }
    },
  );

  it('invalidates the device image and verification backup after offline recovery', async () => {
    vi.stubGlobal('localStorage', undefined);
    vi.useFakeTimers();
    let controller: CaptureController | null = null;
    try {
      const board = new MockBoardTransport({ allowWrites: true });
      controller = new CaptureController(board, { isMock: true });
      await controller.connect();
      await controller.readAll();
      await controller.prepareVerification();
      expect(controller.snapshot.verificationReady).toBe(true);

      const target = validTarget();
      controller.importImage(target, 'target.json');
      await controller.prepareRestore();
      const backupFile = controller.preRestoreFile();
      if (!(backupFile?.data instanceof Uint8Array)) throw new Error('Expected pre-restore backup');
      const backup = Uint8Array.from(backupFile.data);

      const send = board.send.bind(board);
      let dropped = false;
      board.send = (bytes) => {
        if (!dropped && bytes[4] === MSG_WRITE) {
          dropped = true;
          return;
        }
        send(bytes);
      };
      const failedRestore = controller.restoreSavedImage(true);
      await vi.runAllTimersAsync();
      expect(await failedRestore).toContain('Restore not completed');

      await controller.prepareRestore();
      expect(controller.openEditorImage(validSetupImage(), 'offline-copy.bin')).toBe(true);
      const recovery = controller.recoverRestore(backup, target, 'rollback', true);
      await vi.runAllTimersAsync();
      expect(await recovery).toContain('rolled back');
      expect(controller.snapshot.verificationReady).toBe(false);

      expect(controller.closeEditorImage(true)).toBe(true);
      expect(controller.snapshot.rawCurrent).toBe(false);
      expect(await controller.saveMaster({
        params: { MP1: 8, MP2: MOCK_UNIT_ID },
      })).toBe(false);
      expect(controller.snapshot.error).toContain('Refresh the selected unit');
    } finally {
      controller?.close();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe('CaptureController (read ×3)', () => {
  it('starts with no comparison', () => {
    const { controller } = connectController();
    expect(controller.snapshot.comparison).toBeNull();
    expect(controller.snapshot.comparisonText).toBe('');
  });

  it('reads three times and reports the mock board stable', async () => {
    const { controller } = connectController();
    await controller.connect();
    await controller.readAllThree();
    const snapshot = controller.snapshot;
    expect(snapshot.comparison).toEqual({ identical: true, firstDifference: null });
    expect(snapshot.comparisonText).toBe('All 3 reads identical — the unit reads stably.');
    expect(snapshot.raw).toEqual(createMockBoardRegion());
    expect(snapshot.hexView).not.toBeNull();
    expect(snapshot.error).toBeNull();
  });

  it('refuses the stability check before the unit is connected', async () => {
    const { controller } = connectController();
    await controller.readAllThree();
    const snapshot = controller.snapshot;
    expect(snapshot.error).toBe('Connect to the unit first.');
    expect(snapshot.comparison).toBeNull();
    expect(snapshot.comparisonText).toBe('');
    expect(snapshot.raw).toBeNull();
  });

  it('reports the failure, not a comparison, when the board stops answering', async () => {
    const { controller } = connectController(
      { respondToReads: false },
      { sessionOptions: { timeoutMs: 50 } },
    );
    await controller.connect(); // The probe is still answered — the board is alive.
    await controller.readAllThree();
    const snapshot = controller.snapshot;
    expect(snapshot.error).toMatch(/timed out/i);
    expect(snapshot.comparison).toBeNull();
    expect(snapshot.raw).toBeNull();
  });
});

describe('CaptureController (program change send)', () => {
  const programChange = () => new Uint8Array([0xc2, 0x29]);

  it('refuses a send while the unit is not ready', () => {
    const { board, controller } = connectController();
    expect(() => controller.sendProgramChange(programChange())).toThrow(TransportStateError);
    expect(board.sent).toHaveLength(0);
    controller.close();
  });

  it('refuses a send while an operation is in flight, then allows it after', async () => {
    const { controller } = connectController();
    await controller.connect();
    const read = controller.readAll(); // busy is set before the first await
    expect(() => controller.sendProgramChange(programChange())).toThrow(TransportStateError);
    await read;
    expect(controller.snapshot.busy).toBe(false);
    controller.sendProgramChange(programChange()); // idle and ready: allowed
    controller.close();
  });

  it('records a sent Program Change in the session log', async () => {
    const { board, controller } = connectController();
    await controller.connect();
    controller.sendProgramChange(new Uint8Array([0xc2, 0x29]));

    expect(Array.from(board.sent.at(-1)!)).toEqual([0xc2, 0x29]);
    const entries = parseSessionLog(controller.log());
    // The board answers nothing for a PC, so the send appears exactly once, outbound.
    expect(entries.filter((entry) => entry.hex === 'C2 29')).toEqual([
      expect.objectContaining({ dir: 'out', hex: 'C2 29' }),
    ]);
    controller.close();
  });
});
