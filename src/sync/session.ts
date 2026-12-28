// Read-only `DeviceSession` (plan step 28, docs/editing-capabilities.md §6.4–§6.5).
//
// Owns the connection lifecycle (`connect()` → `syncing` → `ready`), manual
// `refresh()` to re-read the full 8192-byte `$2000+` Setup memory (the device
// pushes no change notifications after front-panel edits, §6.5), and exposes
// the raw `Uint8Array(8192)` as `session.raw` plus a separately decoded view.
//
// No write code; full-image encoding and decoding are in the codec module.

import type { DeviceMemory } from '../model/models';
import { decodeDeviceMemory } from '../codec/memory';
import type { MidiTransport, MidiTransportState } from '../transport';
import {
  CHECKSUM_COVERED,
  CHECKSUM_OFFSET,
  computeNvrsumRange,
  nvrsumMatches,
  REGION_LIMIT,
  REGION_SIZE,
  REGION_START,
} from '../sysex';
import {
  SyncChecksumError,
  SyncDisconnectError,
  SyncError,
  SyncTimeoutError,
} from './errors';
import {
  DEFAULT_READ_CHUNK_SIZE,
  DEFAULT_READ_TIMEOUT_MS,
  readAll,
  readRange,
} from './read-all';

/** Lifecycle state of a {@link DeviceSession}. */
export type DeviceSessionState =
  | 'disconnected'
  | 'connecting'
  | 'syncing'
  | 'ready'
  | 'error';

/** Options for {@link DeviceSession}. */
export interface DeviceSessionOptions {
  /**
   * Bytes per Read Memory request (1–65535). Defaults to
   * {@link DEFAULT_READ_CHUNK_SIZE} (512, layout §4.2.4).
   */
  chunkSize?: number;
  /** Per-chunk reply timeout in milliseconds. Defaults to 2000. */
  timeoutMs?: number;
  /**
   * Timeout in milliseconds when waiting for the transport to reach `ready`
   * during `connect()`. Defaults to 10000.
   */
  connectTimeoutMs?: number;
  /**
   * SysEx unit ID (Master Parameter 2, `$00`–`$7F`). If omitted, uses the
   * transport's probed `mp2` when present, else `$00` (wildcard).
   */
  mp2?: number;
  /** Optional progress callback invoked after each chunk completes. */
  onProgress?: (bytesRead: number, totalBytes: number) => void;
}

interface ConnectableTransport extends MidiTransport {
  connect?: () => Promise<void>;
  readonly mp2?: number | null;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;

const TERMINAL_UNAVAILABLE_STATES: ReadonlySet<MidiTransportState> = new Set([
  'denied',
  'insecure',
  'unsupported',
  'closed',
  'device-lost',
]);

function waitForTransportReady(
  transport: MidiTransport,
  timeoutMs: number,
): Promise<void> {
  if (transport.state === 'ready') return Promise.resolve();
  if (TERMINAL_UNAVAILABLE_STATES.has(transport.state)) {
    return Promise.reject(
      new SyncDisconnectError(`transport unavailable ("${transport.state}")`),
    );
  }

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let unsub: (() => void) | null = null;

    const cleanup = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      unsub?.();
      unsub = null;
    };

    const fail = (err: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    timer = setTimeout(() => {
      fail(
        new SyncTimeoutError(
          `Timed out waiting for MIDI transport to become ready (${timeoutMs} ms)`,
        ),
      );
    }, timeoutMs);

    unsub = transport.onState((state) => {
      if (state === 'ready') {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      } else if (TERMINAL_UNAVAILABLE_STATES.has(state)) {
        fail(
          new SyncDisconnectError(`transport became unavailable ("${state}")`),
        );
      }
    });
  });
}

/**
 * Read-only session wrapping a {@link MidiTransport} to mirror the MIDIBoard's
 * raw 8192-byte Setup memory (`$2000`–`$3FFF`).
 */
export class DeviceSession {
  private readonly transport: ConnectableTransport;
  private readonly options: DeviceSessionOptions;
  private current: DeviceSessionState = 'disconnected';
  private rawData: Uint8Array | null = null;
  private error: Error | null = null;
  private readonly stateListeners = new Set<(state: DeviceSessionState) => void>();
  private unsubTransportState: (() => void) | null = null;

  constructor(transport: MidiTransport, options: DeviceSessionOptions = {}) {
    this.transport = transport as ConnectableTransport;
    this.options = options;
  }

  /** Current session lifecycle state. */
  get state(): DeviceSessionState {
    return this.current;
  }

  /** Raw 8192-byte Setup-memory snapshot, or `null` before the first sync. */
  get raw(): Uint8Array | null {
    return this.rawData;
  }

  /** Decoded full-memory view, or `null` before the first sync. */
  get decoded(): DeviceMemory | null {
    return this.rawData === null ? null : decodeDeviceMemory(this.rawData);
  }

  /** Most recent sync/connection error, cleared on the next `connect()` or `refresh()`. */
  get lastError(): Error | null {
    return this.error;
  }

  /** Subscribe to session state transitions. Returns an unsubscribe function. */
  onState(callback: (state: DeviceSessionState) => void): () => void {
    this.stateListeners.add(callback);
    return () => {
      this.stateListeners.delete(callback);
    };
  }

  /**
   * Open the transport (if it exposes `connect()`), wait for probe/ready, and
   * read the full 8192-byte Setup memory into `session.raw`.
   */
  async connect(): Promise<Uint8Array> {
    if (this.current === 'connecting' || this.current === 'syncing') {
      throw new SyncError('state', `cannot connect while "${this.current}"`);
    }

    this.error = null;
    this.setState('connecting');
    this.attachTransportMonitor();

    try {
      if (typeof this.transport.connect === 'function') {
        await this.transport.connect();
      }
      await waitForTransportReady(
        this.transport,
        this.options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
      );
      return await this.performRead();
    } catch (err) {
      const normalized = err instanceof Error ? err : new Error(String(err));
      this.error = normalized;
      this.setState(
        normalized instanceof SyncDisconnectError ? 'disconnected' : 'error',
      );
      throw normalized;
    }
  }

  /**
   * Re-read the full 8192-byte Setup memory from the device. Callable any time
   * while connected so the app can resynchronize after front-panel edits
   * (§6.5).
   */
  async refresh(): Promise<Uint8Array> {
    if (this.current === 'connecting' || this.current === 'syncing') {
      throw new SyncError('state', `cannot refresh while "${this.current}"`);
    }
    if (this.transport.state !== 'ready') {
      const err = new SyncDisconnectError(
        `cannot refresh while transport is "${this.transport.state}"`,
      );
      this.error = err;
      this.setState('disconnected');
      throw err;
    }

    this.error = null;
    try {
      return await this.performRead();
    } catch (err) {
      const normalized = err instanceof Error ? err : new Error(String(err));
      this.error = normalized;
      this.setState(
        normalized instanceof SyncDisconnectError ? 'disconnected' : 'error',
      );
      throw normalized;
    }
  }

  /**
   * Refresh one bounded range and merge it into the current full-memory snapshot.
   * A full snapshot is required first; the returned image's checksum is
   * recalculated locally because the device checksum covers the whole region.
   */
  async refreshRange(
    address: number,
    count: number,
    baseline?: Uint8Array,
  ): Promise<Uint8Array> {
    if (this.current === 'connecting' || this.current === 'syncing') {
      throw new SyncError('state', `cannot refresh while "${this.current}"`);
    }
    if (this.transport.state !== 'ready') {
      const err = new SyncDisconnectError(
        `cannot refresh while transport is "${this.transport.state}"`,
      );
      this.error = err;
      this.setState('disconnected');
      throw err;
    }
    if (!Number.isInteger(address) || !Number.isInteger(count) || count < 1 ||
        address < REGION_START || address + count > REGION_LIMIT) {
      throw new RangeError('Read range must be inside Setup memory.');
    }
    const currentImage = baseline ?? this.rawData;
    if (!currentImage || currentImage.length !== REGION_SIZE) {
      throw new SyncError('state', 'read the full Setup memory before refreshing a range');
    }
    if (!nvrsumMatches(currentImage)) {
      throw new SyncChecksumError();
    }

    this.error = null;
    this.setState('syncing');
    try {
      const mp2 = this.options.mp2 ?? this.transport.mp2 ?? 0x00;
      const record = await readRange(this.transport, address, count, {
        timeoutMs: this.options.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS,
        mp2,
      });
      const updated = Uint8Array.from(currentImage);
      updated.set(record, address - REGION_START);
      const checksum = computeNvrsumRange(updated, 0, CHECKSUM_COVERED);
      updated[CHECKSUM_OFFSET] = checksum & 0xff;
      updated[CHECKSUM_OFFSET + 1] = checksum >> 8;
      this.rawData = updated;
      this.setState('ready');
      return updated;
    } catch (err) {
      const normalized = err instanceof Error ? err : new Error(String(err));
      this.error = normalized;
      this.setState(
        normalized instanceof SyncDisconnectError ? 'disconnected' : 'error',
      );
      throw normalized;
    }
  }

  /** Tear down the session and close the underlying transport. */
  close(): void {
    this.detachTransportMonitor();
    this.transport.close();
    this.setState('disconnected');
  }

  private async performRead(): Promise<Uint8Array> {
    this.setState('syncing');
    const mp2 = this.options.mp2 ?? this.transport.mp2 ?? 0x00;
    const bytes = await readAll(this.transport, {
      chunkSize: this.options.chunkSize ?? DEFAULT_READ_CHUNK_SIZE,
      timeoutMs: this.options.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS,
      mp2,
      onProgress: this.options.onProgress,
    });
    this.rawData = bytes;
    this.setState('ready');
    return bytes;
  }

  private attachTransportMonitor(): void {
    if (this.unsubTransportState) return;
    this.unsubTransportState = this.transport.onState((state) => {
      if (state !== 'ready' && this.current === 'ready') {
        this.error = new SyncDisconnectError(
          `MIDI transport transitioned to "${state}"`,
        );
        this.setState('disconnected');
      }
    });
  }

  private detachTransportMonitor(): void {
    this.unsubTransportState?.();
    this.unsubTransportState = null;
  }

  private setState(next: DeviceSessionState): void {
    if (this.current === next) return;
    this.current = next;
    for (const cb of [...this.stateListeners]) {
      cb(next);
    }
  }
}
