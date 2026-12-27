// Capture page controller (plan step 29): the state machine between the page
// DOM and the MIDI world — transport connect, port selection, and probe
// status. DOM-free: it exposes a plain `snapshot` the view renders plus an
// `onChange` subscription, so the whole state machine is testable without a
// browser.
//
// Writes are limited to the explicit verification and guarded recovery flows.

import type { DeviceSessionOptions, DeviceSessionState } from '../../../sync';
import { DeviceSession } from '../../../sync';
import { WriteGate } from '../../../sync/write-gate';
import { recoverMaster } from '../../../verification/master';
import { prepareVerificationBackup } from '../../../verification/transport';
import {
  reportFile,
  runVerification,
  type ScratchSlots,
  type VerificationOptions,
  type VerificationReport,
} from '../../../verification/runner';
import { diagnosticFileName, diagnosticRunId } from '../../../verification/report-name';
import { APP_COMMIT, APP_VERSION } from '../../../version';
import type {
  MidiPortInfo,
  MidiTransport,
  MidiTransportState,
  RecordedTransport,
} from '../../../transport';
import { recordTransport, TransportStateError } from '../../../transport';
import { recoverSavedImage, restoreSavedImage } from '../../../sync/restore';
import { writeRegionImage } from '../../../sync/write-region';
import { decodeDeviceMemory, encodeDeviceMemory } from '../../../codec/memory';
import { prepareArpListSave } from '../../arp-list-editor';
import type { ArpNoteList, BinBank, Instrument, Master, MidiList, Setup } from '../../../model/models';
import { type CaptureFile, buildCaptureFiles } from './downloads';
import {
  comparisonReport,
  compareReads,
  formatHexView,
  progressText,
  sessionStatusText,
  transportStatusText,
  unitIdText,
  type ReadComparison,
} from './view-model';

/**
 * The WebMIDI-shaped control surface the page drives. A deployed page passes
 * the `WebMidiTransport`; local `?mock` passes the dev `MockBoardTransport`,
 * which implements the same surface. The members beyond the plain
 * `MidiTransport` (`connect`, the port methods, unit IDs) are the WebMIDI
 * additions both implementations expose.
 */
export interface CaptureTransport extends MidiTransport {
  connect(): Promise<void>;
  /** The probed SysEx unit ID — `null` until a probe has confirmed it. */
  readonly unitId: number | null;
  /** The requested SysEx unit ID, or `null` for Any unit. */
  readonly selectedUnitId: number | null;
  readonly selectedInputId: string | null;
  readonly selectedOutputId: string | null;
  listInputPorts(): MidiPortInfo[];
  listOutputPorts(): MidiPortInfo[];
  selectInput(id: string): void;
  selectOutput(id: string): void;
  selectUnitId(unitId: number | null): void;
  onPorts(callback: () => void): () => void;
}

function writeDeviceKey(transport: CaptureTransport, backup: Uint8Array): string {
  return JSON.stringify([
    transport.selectedInputId,
    transport.selectedOutputId,
    backup[31] & 0x7f,
  ]) ?? `unit-${backup[31] & 0x7f}`;
}

/** Everything the view needs to render, in one plain object. */
export interface CaptureSnapshot {
  /** `true` when running against the dev mock board (`?mock`). */
  readonly isMock: boolean;
  readonly transportState: MidiTransportState;
  readonly transportStatus: string;
  readonly unitId: number | null;
  readonly selectedUnitId: number | null;
  readonly unitIdText: string;
  readonly inputPorts: MidiPortInfo[];
  readonly outputPorts: MidiPortInfo[];
  readonly selectedInputId: string | null;
  readonly selectedOutputId: string | null;
  /** An operation is in flight; the view disables its buttons. */
  readonly busy: boolean;
  readonly canConnect: boolean;
  readonly canSelectPorts: boolean;
  readonly canSelectUnitId: boolean;
  readonly canRead: boolean;
  readonly canDownload: boolean;
  readonly verificationReady: boolean;
  readonly restoreTarget: Uint8Array | null;
  readonly restoreTargetName: string | null;
  readonly preRestoreReady: boolean;
  readonly backupStatus: string;
  readonly verificationStatus: string;
  readonly verificationReport: VerificationReport | null;
  readonly recoveryReceipt: CaptureFile | null;
  /** Completed downloads retained until the page is closed. */
  readonly diagnosticFiles: readonly CaptureFile[];
  readonly canClose: boolean;
  readonly sessionState: DeviceSessionState;
  readonly sessionStatus: string;
  /** The most recent failure (read guard or sync error); `null` when healthy. */
  readonly error: string | null;
  /** The in-flight read progress, or `null` when no read is running. */
  readonly progress: CaptureProgress | null;
  /** The most recent full read — `null` until a read has succeeded. */
  readonly raw: Uint8Array | null;
  /**
   * `true` when `raw` was read from the unit the selected ports currently
   * connect to — `false` after a port change, a device loss, or a re-probe
   * (e.g. after a unit-ID change). Stays `true` only until the next
   * successful full read. The bin-bank editor must treat a stale `raw` as
   * absent (its Select-on-unit actions target the unit the ports connect to);
   * downloads and the other editors keep showing it.
   */
  readonly rawCurrent: boolean;
  /** The hex view of `raw` (formatted rows); `null` with no read yet. */
  readonly hexView: string | null;
  /** The last Read ×3 comparison, or `null` until one has completed. */
  readonly comparison: ReadComparison | null;
  /** The one-line stability report; empty until a comparison exists. */
  readonly comparisonText: string;
}

export interface CaptureProgress {
  readonly bytesRead: number;
  readonly totalBytes: number;
  readonly text: string;
}

export interface CaptureControllerOptions {
  /** `true` when the transport is the dev mock board (the badge). */
  readonly isMock?: boolean;
  /**
   * Pass-through {@link DeviceSessionOptions} (e.g. `chunkSize`,
   * `timeoutMs`) for the read session. `onProgress` is set by the controller
   * and is not read from here.
   */
  readonly sessionOptions?: DeviceSessionOptions;
}

export class CaptureController {
  private readonly transport: CaptureTransport;
  /** Wire tap in front of the read session, so the `.log` records it all. */
  private readonly recorder: RecordedTransport;
  private readonly session: DeviceSession;
  private readonly writeGate: WriteGate;
  private readonly isMock: boolean;
  private busy = false;
  private verificationBackup: Uint8Array | null = null;
  private verificationBackupName: string | null = null;
  private restoreTarget: Uint8Array | null = null;
  private restoreTargetName: string | null = null;
  private preRestore: Uint8Array | null = null;
  private preRestoreName: string | null = null;
  private backupStatus = '';
  private verificationStatus = '';
  private verificationReport: VerificationReport | null = null;
  private recoveryReceipt: CaptureFile | null = null;
  private diagnosticFiles: CaptureFile[] = [];
  private hexRaw: Uint8Array | null = null;
  private hexText: string | null = null;
  private image: Uint8Array | null = null;
  private imageStale = false;
  private get lastRaw(): Uint8Array | null {
    return this.image;
  }
  private set lastRaw(value: Uint8Array | null) {
    this.image = value;
    this.imageStale = false;
  }
  private masterRecoveryBackup: Uint8Array | null = null;
  private masterIdPendingFlag = false;
  private lastReads: Uint8Array[] = [];
  private comparison: ReadComparison | null = null;
  private lastError: string | null = null;
  private progress: CaptureProgress | null = null;
  private readonly listeners = new Set<(snapshot: CaptureSnapshot) => void>();
  private readonly unsubs: Array<() => void> = [];

  constructor(transport: CaptureTransport, options: CaptureControllerOptions = {}) {
    this.transport = transport;
    this.isMock = options.isMock ?? false;
    this.recorder = recordTransport(transport);
    this.writeGate = new WriteGate();
    this.session = new DeviceSession(this.recorder, {
      ...options.sessionOptions,
      onProgress: (bytesRead, totalBytes) => {
        this.progress = {
          bytesRead,
          totalBytes,
          text: progressText(bytesRead, totalBytes),
        };
        this.emit();
      },
    });
    this.unsubs.push(
      this.transport.onState((state) => {
        if (state !== 'ready') {
          this.imageStale = true;
          this.verificationBackup = null;
          this.preRestore = null;
          this.preRestoreName = null;
        }
        this.emit();
      }),
      this.transport.onPorts(() => this.emit()),
      this.session.onState(() => this.emit()),
    );
  }

  get snapshot(): CaptureSnapshot {
    const state = this.transport.state;
    const sessionActive =
      state === 'awaiting-ports' ||
      state === 'probing' ||
      state === 'ready' ||
      state === 'device-lost';
    if (this.hexRaw !== this.lastRaw) {
      this.hexRaw = this.lastRaw;
      this.hexText = this.lastRaw ? formatHexView(this.lastRaw) : null;
    }
    return {
      isMock: this.isMock,
      transportState: state,
      transportStatus: transportStatusText(state, this.transport.unitId),
      unitId: this.transport.unitId,
      selectedUnitId: this.transport.selectedUnitId,
      unitIdText: unitIdText(this.transport.unitId),
      inputPorts: this.transport.listInputPorts(),
      outputPorts: this.transport.listOutputPorts(),
      selectedInputId: this.transport.selectedInputId,
      selectedOutputId: this.transport.selectedOutputId,
      busy: this.busy,
      canConnect: state === 'idle' || state === 'denied',
      canSelectPorts: !this.busy && sessionActive,
      canSelectUnitId: !this.busy && (
        state === 'idle' ||
        state === 'denied' ||
        state === 'awaiting-ports' ||
        state === 'probing' ||
        state === 'ready' ||
        state === 'device-lost'
      ),
      canRead: !this.busy && state === 'ready',
      canDownload: this.lastRaw !== null && !this.busy,
      verificationReady: this.verificationBackup !== null && state === 'ready' && !this.busy,
      restoreTarget: this.restoreTarget,
      restoreTargetName: this.restoreTargetName,
      preRestoreReady: this.preRestore !== null && state === 'ready' && !this.busy,
      backupStatus: this.backupStatus,
      verificationStatus: this.verificationStatus,
      verificationReport: this.verificationReport,
      recoveryReceipt: this.recoveryReceipt,
      diagnosticFiles: this.diagnosticFiles,
      canClose: !this.busy && sessionActive,
      sessionState: this.session.state,
      sessionStatus: sessionStatusText(this.session.state, this.lastError),
      error: this.lastError,
      progress: this.progress,
      raw: this.lastRaw,
      rawCurrent: !this.imageStale,
      hexView: this.hexText,
      comparison: this.comparison,
      comparisonText: this.comparison ? comparisonReport(this.lastReads) : '',
    };
  }

  /**
   * Ask the browser for MIDI access (if needed), select the unit's ports, and
   * probe it. Safe to call whenever the transport will accept it; the
   * transport's `connect` is a no-op once access is granted.
   */
  async connect(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.transport.connect();
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  selectInput(id: string): void {
    this.imageStale = true;
    this.verificationBackup = null;
    this.clearRestorePreBackup();
    this.transport.selectInput(id);
    this.emit();
  }

  selectOutput(id: string): void {
    this.imageStale = true;
    this.verificationBackup = null;
    this.clearRestorePreBackup();
    this.transport.selectOutput(id);
    this.emit();
  }

  selectUnitId(unitId: number | null): void {
    this.imageStale = true;
    this.verificationBackup = null;
    this.clearRestorePreBackup();
    this.transport.selectUnitId(unitId);
    this.emit();
  }

  /**
   * Read the unit's full 8192-byte Setup memory (one Read-Memory request per
   * chunk; the session verifies the marker and checksum of the assembled
   * region). The most successful read becomes the snapshot's `raw`/`hexView`.
   * Failures surface in `error`; the method never throws.
   */
  async readAll(): Promise<void> {
    if (this.busy) return;
    if (this.transport.state !== 'ready') {
      this.lastError = 'Connect to the unit first.';
      this.emit();
      return;
    }
    this.busy = true;
    this.lastError = null;
    this.progress = null;
    this.emit();
    try {
      const bytes =
        this.session.state === 'ready'
          ? await this.session.refresh()
          : await this.session.connect();
      this.lastRaw = bytes;
      this.lastError = null;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
    } finally {
      this.busy = false;
      this.progress = null;
      this.emit();
    }
  }

  /**
   * Reads the full region three times back-to-back and compares the reads
   * (the stability check). The newest read becomes `raw`/`hexView`; the
   * comparison drives the report line. Failures surface in `error`; the
   * method never throws.
   */
  async readAllThree(): Promise<void> {
    if (this.busy) return;
    if (this.transport.state !== 'ready') {
      this.lastError = 'Connect to the unit first.';
      this.emit();
      return;
    }
    this.busy = true;
    this.lastError = null;
    this.progress = null;
    this.comparison = null;
    this.emit();
    try {
      const reads: Uint8Array[] = [];
      for (let i = 0; i < 3; i += 1) {
        const bytes =
          i === 0 && this.session.state !== 'ready'
            ? await this.session.connect()
            : await this.session.refresh();
        reads.push(Uint8Array.from(bytes)); // Copy — the session reuses its buffer.
      }
      this.lastReads = reads;
      this.lastRaw = reads.at(-1) ?? this.lastRaw;
      this.comparison = compareReads(reads);
      this.lastError = null;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      this.comparison = null;
    } finally {
      this.busy = false;
      this.progress = null;
      this.emit();
    }
  }

  /**
   * Queue a general-MIDI Program Change to the unit. The send rides the
   * session recorder, so it appears in the recorded `.log` — the traffic
   * that may explain a hardware result.
   * @throws {TransportStateError} while another operation is in flight or
   *   the transport is not `ready`.
   */
  sendProgramChange(message: Uint8Array): void {
    if (this.busy) throw new TransportStateError(this.transport.state, 'send');
    if (this.transport.state !== 'ready') {
      throw new TransportStateError(this.transport.state, 'send');
    }
    this.recorder.send(message);
  }

  /** Read two matching images before enabling the write test. */
  async prepareVerification(): Promise<void> {
    const id = this.transport.unitId;
    this.clearRestorePreBackup();
    if (this.busy || this.transport.state !== 'ready' || id === null) return;
    this.busy = true;
    this.verificationBackup = null;
    this.verificationReport = null;
    this.recoveryReceipt = null;
    this.verificationStatus = 'Reading and validating backup twice…';
    this.emit();
    try {
      const backup = await prepareVerificationBackup(this.recorder, id);
      if (this.transport.state !== 'ready' || this.transport.unitId !== id) {
        throw new Error('Device changed during preparation.');
      }
      this.verificationBackup = backup;
      this.verificationBackupName = 'verification-backup-' + diagnosticRunId(new Date().toISOString()) + '.bin';
      this.lastRaw = Uint8Array.from(backup);
      this.verificationStatus = 'Backup validated. Download the .bin before running the test.';
    } catch (error) {
      this.verificationStatus = 'Preparation failed. No write sent. ' + String(error);
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  /** Save one Setup through the ordinary-save gated write path. */
  async saveSetup(setup: Setup): Promise<boolean> {
    if (this.busy) return false;
    if (this.lastRaw === null) {
      this.lastError = 'Read the device before saving.';
      this.emit();
      return false;
    }
    if (this.transport.state !== 'ready') {
      this.lastError = 'Connect to the unit before saving.';
      this.emit();
      return false;
    }
    this.busy = true;
    this.lastError = null;
    this.emit();
    try {
      const original = Uint8Array.from(this.lastRaw);
      const memory = decodeDeviceMemory(original);
      const next = encodeDeviceMemory({
        ...memory,
        setups: memory.setups.map(candidate =>
          candidate.number === setup.number ? setup : candidate),
      }, original);
      const unitId = this.transport.unitId;
      if (unitId === null) throw new RangeError('A stable unit ID is required for Setup saves.');
      const deviceKey = `$${unitId.toString(16).toUpperCase().padStart(2, '0')}`;
      this.writeGate.reviewBackup(deviceKey, 'ordinary-save', original, true);
      await writeRegionImage(this.transport, original, next, unitId, {
        gate: this.writeGate,
        deviceKey,
        scope: 'ordinary-save',
        mp2: unitId,
        verifyImage: true,
      });
      this.lastRaw = next;
      return true;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      return false;
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  /** Save one Instrument through the ordinary-save gated and verified path. */
  async saveInstrument(instrument: Instrument): Promise<boolean> {
    if (this.busy) return false;
    if (this.lastRaw === null) {
      this.lastError = 'Read the device before saving.';
      this.emit();
      return false;
    }
    if (this.transport.state !== 'ready') {
      this.lastError = 'Connect to the unit before saving.';
      this.emit();
      return false;
    }
    this.busy = true;
    this.lastError = null;
    this.emit();
    try {
      const original = Uint8Array.from(this.lastRaw);
      const memory = decodeDeviceMemory(original);
      const exists = memory.instruments.some(candidate =>
        candidate.bank === instrument.bank && candidate.number === instrument.number);
      if (!exists) throw new RangeError('The target Instrument number is unavailable.');
      const next = encodeDeviceMemory({
        ...memory,
        instruments: memory.instruments.map(candidate =>
          candidate.bank === instrument.bank && candidate.number === instrument.number ? instrument : candidate),
      }, original);
      const unitId = this.transport.unitId;
      if (unitId === null) throw new RangeError('A stable unit ID is required for Instrument saves.');
      const deviceKey = `$${unitId.toString(16).toUpperCase().padStart(2, '0')}`;
      this.writeGate.reviewBackup(deviceKey, 'ordinary-save', original, true);
      await writeRegionImage(this.transport, original, next, unitId, {
        gate: this.writeGate, deviceKey, scope: 'ordinary-save', mp2: unitId, verifyImage: true,
      });
      this.lastRaw = next;
      return true;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      return false;
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  /** Save all 30 bins through the ordinary-save gated and verified path. */
  async saveBinBanks(binBanks: readonly BinBank[]): Promise<boolean> {
    if (this.busy) return false;
    if (this.lastRaw === null) {
      this.lastError = 'Read the device before saving.';
      this.emit();
      return false;
    }
    if (this.transport.state !== 'ready') {
      this.lastError = 'Connect to the unit before saving.';
      this.emit();
      return false;
    }
    this.busy = true;
    this.lastError = null;
    this.emit();
    try {
      const original = Uint8Array.from(this.lastRaw);
      const memory = decodeDeviceMemory(original);
      const next = encodeDeviceMemory({
        ...memory,
        binBanks: binBanks.map(bank => ({ number: bank.number, setups: [...bank.setups] })),
      }, original);
      const unitId = this.transport.unitId;
      if (unitId === null) throw new RangeError('A stable unit ID is required for bin saves.');
      const deviceKey = `$${unitId.toString(16).toUpperCase().padStart(2, '0')}`;
      this.writeGate.reviewBackup(deviceKey, 'ordinary-save', original, true);
      await writeRegionImage(this.transport, original, next, unitId, {
        gate: this.writeGate, deviceKey, scope: 'ordinary-save', mp2: unitId, verifyImage: true,
      });
      this.lastRaw = next;
      return true;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      return false;
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  /** Save one MIDI list through the ordinary-save gated and verified path. */
  async saveMidiList(list: MidiList): Promise<boolean> {
    if (this.busy) return false;
    if (this.lastRaw === null) {
      this.lastError = 'Read the device before saving.';
      this.emit();
      return false;
    }
    if (this.transport.state !== 'ready') {
      this.lastError = 'Connect to the unit before saving.';
      this.emit();
      return false;
    }
    this.busy = true;
    this.lastError = null;
    this.emit();
    try {
      const original = Uint8Array.from(this.lastRaw);
      const memory = decodeDeviceMemory(original);
      const target = memory.lists.find(candidate =>
        candidate.bank === list.bank && candidate.number === list.number);
      if (!target) throw new RangeError('The target MIDI list number is unavailable.');
      if (target.kind === 'arp') {
        throw new RangeError('Selected slot is an Arpeggiator Note List (P2 = 99) and cannot be saved as a MIDI list.');
      }
      const next = encodeDeviceMemory({
        ...memory,
        lists: memory.lists.map(candidate =>
          candidate.bank === list.bank && candidate.number === list.number ? list : candidate),
      }, original);
      const unitId = this.transport.unitId;
      if (unitId === null) throw new RangeError('A stable unit ID is required for MIDI list saves.');
      const deviceKey = `$${unitId.toString(16).toUpperCase().padStart(2, '0')}`;
      this.writeGate.reviewBackup(deviceKey, 'ordinary-save', original, true);
      await writeRegionImage(this.transport, original, next, unitId, {
        gate: this.writeGate, deviceKey, scope: 'ordinary-save', mp2: unitId, verifyImage: true,
      });
      this.lastRaw = next;
      return true;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      return false;
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  /** Save one arpeggiator note list through the ordinary-save gated and verified path. */
  async saveArpList(list: ArpNoteList): Promise<boolean> {
    if (this.busy) return false;
    if (this.lastRaw === null) {
      this.lastError = 'Read the device before saving.';
      this.emit();
      return false;
    }
    if (this.transport.state !== 'ready') {
      this.lastError = 'Connect to the unit before saving.';
      this.emit();
      return false;
    }
    this.busy = true;
    this.lastError = null;
    this.emit();
    try {
      const original = Uint8Array.from(this.lastRaw);
      const next = prepareArpListSave(original, list);
      const unitId = this.transport.unitId;
      if (unitId === null) throw new RangeError('A stable unit ID is required for arpeggiator list saves.');
      const deviceKey = `$${unitId.toString(16).toUpperCase().padStart(2, '0')}`;
      this.writeGate.reviewBackup(deviceKey, 'ordinary-save', original, true);
      await writeRegionImage(this.transport, original, next, unitId, {
        gate: this.writeGate, deviceKey, scope: 'ordinary-save', mp2: unitId, verifyImage: true,
      });
      this.lastRaw = next;
      return true;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      return false;
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  /** Save global Master parameters with a full-image check; ID changes are re-probed. */
  async saveMaster(master: Master, confirmedIdChange = false): Promise<boolean> {
    if (this.busy) return false;
    if (this.lastRaw === null || this.transport.state !== 'ready') {
      this.lastError = 'Connect and read the device before saving Master parameters.';
      this.emit();
      return false;
    }
    const original = Uint8Array.from(this.lastRaw);
    const memory = decodeDeviceMemory(original);
    const changesId = master.params.MP2 !== memory.master.params.MP2;
    if (changesId && !confirmedIdChange) {
      this.lastError = 'Confirm the SysEx unit ID change before saving.';
      this.emit();
      return false;
    }
    this.busy = true;
    this.lastError = null;
    this.masterIdPendingFlag = false;
    this.emit();
    let deviceKey: string | null = null;
    try {
      const next = encodeDeviceMemory({ ...memory, master }, original);
      const unitId = this.transport.unitId;
      if (unitId === null) throw new RangeError('A stable unit ID is required for Master saves.');
      deviceKey = `$${unitId.toString(16).toUpperCase().padStart(2, '0')}`;
      this.writeGate.reviewBackup(deviceKey, 'ordinary-save', original, true);
      const requestMp2 = changesId ? 0 : unitId;
      await writeRegionImage(this.transport, original, next, requestMp2, {
        gate: this.writeGate, deviceKey, scope: 'ordinary-save', mp2: requestMp2, verifyImage: true,
        ...(changesId ? { allowedReplyIds: [unitId, master.params.MP2] } : {}),
      });
      this.lastRaw = next;
      if (changesId) {
        const probed = await this.reprobeAndWait();
        if (probed && this.transport.unitId === master.params.MP2) {
          this.masterIdPendingFlag = false;
        } else if (probed && this.transport.unitId === unitId) {
          this.masterIdPendingFlag = true;
        } else {
          this.masterIdPendingFlag = false;
          this.lastError =
            'Master settings saved and verified, but the unit did not respond as expected on re-probe. Reconnect and press Refresh.';
        }
      }
      return true;
    } catch (error) {
      if (changesId && deviceKey !== null && this.writeGate.state.devices[deviceKey]?.recoveryRequired) {
        const newKey = `$${master.params.MP2.toString(16).toUpperCase().padStart(2, '0')}`;
        this.writeGate.markUncertain(newKey, 'ordinary-save');
        if (this.masterRecoveryBackup === null) this.masterRecoveryBackup = original;
      }
      this.lastError = error instanceof Error ? error.message : String(error);
      return false;
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  /** Whether a saved Master ID change is waiting for a power-cycle to take effect. */
  masterIdPending(): boolean {
    return this.masterIdPendingFlag;
  }

  /** Re-probe the unit ID and read full Setup memory (for Master Refresh). */
  async refreshMaster(): Promise<void> {
    if (this.busy) return;
    if (this.transport.state !== 'ready') {
      this.lastError = 'Connect to the unit first.';
      this.emit();
      return;
    }
    this.busy = true;
    this.lastError = null;
    this.progress = null;
    this.emit();
    try {
      const probed = await this.reprobeAndWait();
      if (!probed || this.transport.state !== 'ready') {
        throw new Error('Could not reach the unit during re-probe. Check MIDI ports and MIDI IN (merge).');
      }
      const bytes =
        this.session.state === 'ready'
          ? await this.session.refresh()
          : await this.session.connect();
      this.lastRaw = bytes;
      this.masterIdPendingFlag = false;
      this.lastError = null;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
    } finally {
      this.busy = false;
      this.progress = null;
      this.emit();
    }
  }

  /** Copy of the pre-change image retained after an uncertain ID transition. */
  masterRecoveryImage(): Uint8Array | null {
    return this.masterRecoveryBackup ? Uint8Array.from(this.masterRecoveryBackup) : null;
  }

  refresh(): void { this.emit(); }

  /** Import a checksum-valid saved image for restore, without replacing device reads. */
  importImage(image: Uint8Array, name: string): boolean {
    if (this.busy) return false;
    this.restoreTarget = Uint8Array.from(image);
    this.restoreTargetName = name;
    this.clearRestorePreBackup();
    this.emit();
    return true;
  }

  clearRestoreTarget(): void {
    if (this.busy) return;
    this.restoreTarget = null;
    this.restoreTargetName = null;
    this.clearRestorePreBackup();
    this.emit();
  }

  /** Read and save the current device image before a saved-image restore. */
  async prepareRestore(): Promise<void> {
    const id = this.transport.unitId;
    if (this.busy || !this.restoreTarget || this.transport.state !== 'ready' || id === null) return;
    this.busy = true;
    this.clearRestorePreBackup();
    this.backupStatus = 'Reading the current device for a pre-restore backup…';
    this.emit();
    try {
      const backup = await prepareVerificationBackup(this.recorder, id);
      if (this.transport.state !== 'ready' || this.transport.unitId !== id) {
        throw new Error('Device changed during pre-restore backup preparation.');
      }
      this.preRestore = backup;
      this.preRestoreName = 'pre-restore-backup-' + diagnosticRunId(new Date().toISOString()) + '.bin';
      this.backupStatus = 'Pre-restore backup validated. Save the .bin before restoring.';
    } catch (error) {
      this.backupStatus = 'Pre-restore backup failed. No restore prepared. ' +
        (error instanceof Error ? error.message : String(error));
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  preRestoreFile(): CaptureFile | null {
    if (!this.preRestore || !this.preRestoreName || this.busy) return null;
    return {
      name: this.preRestoreName,
      mime: 'application/octet-stream',
      data: this.preRestore,
    };
  }

  /** Restore the current saved image with explicit confirmation. */
  async restoreSavedImage(confirmed: boolean, onProgress?: (bytesWritten: number, totalBytes: number) => void): Promise<string> {
    if (this.busy) return 'A restore or other operation is already in progress.';
    if (!confirmed) return 'Confirm the saved-image restore before continuing.';
    if (!this.restoreTarget) return 'Import a saved image first.';
    if (!this.preRestore) return 'Prepare and save the current pre-restore backup first.';
    const mp2 = this.transport.unitId;
    if (mp2 === null || this.transport.state !== 'ready') {
      return 'Connect to the matching unit before restoring.';
    }
    this.busy = true;
    this.emit();
    const deviceKey = writeDeviceKey(this.transport, this.preRestore);
    try {
      this.writeGate.reviewBackup(deviceKey, 'saved-image-restore', this.preRestore, confirmed);
      await restoreSavedImage(this.recorder, this.restoreTarget, mp2, {
        confirmed,
        gate: this.writeGate,
        deviceKey,
        onProgress: (bytesWritten, totalBytes) => {
          this.progress = {
            bytesRead: bytesWritten,
            totalBytes,
            text: `Writing ${bytesWritten} of ${totalBytes} bytes (${Math.round((100 * bytesWritten) / totalBytes)}%)`,
          };
          this.emit();
          onProgress?.(bytesWritten, totalBytes);
        },
      });
      this.busy = false;
      await this.readAll();
      const message = 'Saved image restored and verified byte-for-byte.';
      this.backupStatus = message;
      return message;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const outcome = `Restore not completed: ${message}`;
      this.backupStatus = outcome;
      return outcome;
    } finally {
      this.clearRestorePreBackup();
      this.busy = false;
      this.progress = null;
      this.emit();
    }
  }

  async recoverRestore(
    backup: Uint8Array,
    target: Uint8Array,
    direction: 'rollback' | 'retry',
    confirmed: boolean,
  ): Promise<string> {
    if (this.busy) return 'A restore or recovery operation is already in progress.';
    if (!confirmed) return 'Confirm the interrupted restore recovery before continuing.';
    const id = this.transport.unitId;
    if (id === null || this.transport.state !== 'ready') {
      return 'Connect to the matching unit before recovery.';
    }
    this.busy = true;
    this.emit();
    const deviceKey = writeDeviceKey(this.transport, backup);
    try {
      await recoverSavedImage(this.recorder, backup, target, id, {
        confirmed,
        gate: this.writeGate,
        deviceKey,
        direction,
      });
      this.busy = false;
      await this.readAll();
      const message = direction === 'rollback'
        ? 'Interrupted restore rolled back and the pre-restore backup is verified.'
        : 'Interrupted restore retried and the target image is verified.';
      this.backupStatus = message;
      return message;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const outcome = `Restore recovery not completed: ${message}`;
      this.backupStatus = outcome;
      return outcome;
    } finally {
      this.busy = false;
      this.progress = null;
      this.emit();
    }
  }

  close(): void {
    this.verificationBackup = null;
    this.clearRestorePreBackup();
    this.session.close();
    this.transport.close();
    for (const unsubscribe of this.unsubs.splice(0)) unsubscribe();
    this.busy = false;
    this.emit();
  }

  async runVerification(
    slots: ScratchSlots,
    backupSaved: boolean,
    globalConfirmed: boolean,
    firmwareVersion?: string,
    options: VerificationOptions = {},
  ): Promise<void> {
    this.clearRestorePreBackup();
    const id = this.transport.unitId;
    const backup = this.verificationBackup;
    const checks = options.checks ?? ['codec', 'production-write'];
    const includesWrites = checks.includes('production-write');
    if (this.busy || !backupSaved || (includesWrites && !globalConfirmed) ||
        checks.length === 0 || !backup || id === null || this.transport.state !== 'ready') return;
    this.busy = true;
    this.verificationBackup = null;
    this.verificationReport = null;
    this.verificationStatus = 'Checking the prepared backup…';
    this.emit();
    try {
      const deviceKey = writeDeviceKey(this.transport, backup);
      if (includesWrites) {
        this.writeGate.reviewBackup(deviceKey, 'diagnostic-scratch', backup, backupSaved && globalConfirmed);
        this.writeGate.reviewBackup(deviceKey, 'master-recovery', backup, globalConfirmed);
      }
      this.verificationReport = await runVerification(this.recorder, id, slots, backup, {
        appVersion: APP_VERSION, appCommit: APP_COMMIT, mode: this.isMock ? 'mock' : 'hardware', firmwareVersion,
        backupFile: this.verificationBackupName ?? undefined,
      }, this.writeGate, deviceKey, (message) => { this.verificationStatus = message; this.emit(); }, options);
      this.diagnosticFiles = [...this.diagnosticFiles, {
        name: diagnosticFileName('verification', this.verificationReport.runId),
        mime: 'application/json', data: reportFile(this.verificationReport),
      }];
      const report = this.verificationReport;
      const productionWriteFailed = report.results.some(result =>
        result.check === 'production-write' && result.status === 'fail',
      );
      const restorationIncomplete = report.checks.includes('production-write') &&
        ['setup.restore', 'instrument.restore', 'list.restore', 'arp.restore',
          'scratch.image', 'master.restore', 'image.restore'].some(id =>
          !report.results.some(result =>
            result.check === 'production-write' && result.id === id && result.status === 'pass',
          ),
        );
      const codecFailed = report.results.some(result =>
        result.check === 'codec' && result.id !== 'preflight' && result.status === 'fail',
      );
      const setupFailed = report.results.some(result =>
        result.id === 'preflight' && result.status === 'fail',
      );
      this.verificationStatus = report.masterRecovery === 'required'
        ? 'Master recovery is required. Reconnect the same isolated unit and use guarded recovery with the saved backup.'
        : productionWriteFailed || restorationIncomplete
          ? 'Production-write verification failed. Keep the backup and inspect the unit before any further writes.'
          : codecFailed
            ? report.checks.includes('production-write')
              ? 'Codec check found a mismatch; production writes completed and the full image was restored. Download the report.'
              : 'Codec check found a mismatch. No device write was sent; download the report.'
            : setupFailed
              ? 'Diagnostic setup failed. No device write was sent; check the report details.'
            : report.checks.includes('production-write')
              ? 'Verification finished and the full image was restored. Download the report.'
              : 'Codec check finished without device writes. Download the report.';
    } catch (error) {
      this.verificationStatus = 'Write gate refused the diagnostic. No write sent. ' +
        (error instanceof Error ? error.message : String(error));
    } finally {
      if (includesWrites) this.reprobeAfterWrites();
      this.busy = false;
      this.emit();
    }
  }

  private clearRestorePreBackup(): void {
    this.preRestore = null;
    this.preRestoreName = null;
  }

  /** Re-select the output to probe the current working ID and wait for it to settle. */
  private reprobeAndWait(): Promise<boolean> {
    const output = this.transport.selectedOutputId;
    if (this.transport.state !== 'ready' || output === null) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let unsubscribe: (() => void) | null = null;
      const finish = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        unsubscribe?.();
        unsubscribe = null;
        resolve(ok);
      };
      unsubscribe = this.transport.onState((state) => {
        if (state === 'ready') finish(true);
        else if (state === 'awaiting-ports' || state === 'device-lost' || state === 'closed') finish(false);
      });
      try {
        this.transport.selectOutput(output);
      } catch {
        finish(false);
      }
    });
  }

  /** Re-select the output to probe the current working ID after a master write. */
  private reprobeAfterWrites(): void {
    const output = this.transport.selectedOutputId;
    if (this.transport.state === 'ready' && output !== null) {
      try { this.transport.selectOutput(output); }
      catch { this.verificationStatus += ' Reconnect and select the MIDI ports again.'; }
    }
  }

  /** Explicit recovery after reconnect. The backup remains local to this page. */
  async recoverMasterSettings(backup: Uint8Array, confirmed: boolean, backupFile?: string): Promise<void> {
    this.clearRestorePreBackup();
    const id = this.transport.unitId;
    if (this.busy || !confirmed || id === null || this.transport.state !== 'ready') return;
    this.busy = true;
    this.verificationBackup = null;
    this.recoveryReceipt = null;
    this.verificationStatus = 'Checking the full image before guarded master recovery…';
    this.emit();
    const started = new Date().toISOString();
    const runId = diagnosticRunId(started);
    const deviceKey = writeDeviceKey(this.transport, backup);
    let outcome: 'verified' | 'failed' = 'failed';
    let recoveryStarted = false;
    try {
      this.writeGate.reviewBackup(deviceKey, 'master-recovery', backup, confirmed);
      this.writeGate.beginWrite(deviceKey, 'master-recovery', backup);
      recoveryStarted = true;
      await recoverMaster(this.recorder, id, backup);
      this.writeGate.clearRecovery(deviceKey, backup);
      outcome = 'verified';
      this.verificationStatus = 'Master settings and full image match the saved backup.';
    } catch (error) {
      if (recoveryStarted) this.writeGate.markUncertain(deviceKey, 'master-recovery');
      this.verificationStatus = 'Recovery could not be verified. Stop and use your saved backup for manual recovery. ' +
        (error instanceof Error ? error.message : String(error));
    } finally {
      this.recoveryReceipt = {
        name: diagnosticFileName('master-recovery', runId), mime: 'application/json',
        data: JSON.stringify({ format: 'webmidiboard-master-recovery-v1', runId, started,
          finished: new Date().toISOString(), outcome, mode: this.isMock ? 'mock' : 'hardware',
          ...(backupFile ? { backupFile } : {}) }, null, 2) + '\n',
      };
      this.diagnosticFiles = [...this.diagnosticFiles, this.recoveryReceipt];
      this.reprobeAfterWrites();
      this.busy = false;
      this.emit();
    }
  }

  /** The exact prepared backup, even if another capture was read afterward. */
  verificationBackupFile(): CaptureFile | null {
    if (!this.verificationBackup || !this.verificationBackupName || this.busy) return null;
    return { name: this.verificationBackupName, mime: 'application/octet-stream', data: this.verificationBackup };
  }

  /** The recorded wire-level session log (JSON Lines) — everything since the page loaded. */
  log(): string {
    return this.recorder.formatLog();
  }

  /**
   * The capture downloads for the most recent read (`.bin`, `.syx`, `.json`,
   * `.log`), named from `label`. Empty until a read has succeeded.
   */
  downloadFiles(label: string): CaptureFile[] {
    if (this.lastRaw === null) return [];
    return buildCaptureFiles(
      this.lastRaw,
      this.transport.unitId ?? 0x00,
      this.recorder.formatLog(),
      label,
    );
  }

  /** Subscribe to snapshot changes; returns the unsubscribe. */
  onChange(
    callback: (snapshot: CaptureSnapshot) => void,
  ): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  private emit(): void {
    const snapshot = this.snapshot;
    for (const callback of [...this.listeners]) callback(snapshot);
  }
}
