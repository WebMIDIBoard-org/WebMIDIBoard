// Chunked Setup-memory reader (`$2000`–`$3FFF`, 8192 bytes) over a `MidiTransport`
// (docs/editing-capabilities.md §6.4; docs/memory-layout.md §4.1.2, §4.2.4).
//
// Read-only: sends Read Memory (`06`) requests in `chunkSize`-byte chunks
// (default 512, from layout §4.2.4), reassembles the Write-framed (`05`)
// replies into a raw `Uint8Array(8192)`, and verifies v3 layout + `NVRCSUM`
// before returning. No memory decoding happens here (added in step 50).

import {
  buildRead,
  decodeBulkDump,
  DEFAULT_WRITE_CHUNK_SIZE,
  EOX,
  HEADER_SIZE,
  MANUFACTURER_ID,
  MSG_BULK_DUMP,
  MSG_WRITE,
  nvrsumMatches,
  PRODUCT_ID,
  REGION_SIZE,
  REGION_START,
  SOX,
  unpackNibbles,
} from '../sysex';
import type { MidiTransport, MidiTransportState } from '../transport';
import {
  SyncChecksumError,
  SyncDisconnectError,
  SyncError,
  SyncTimeoutError,
  SyncV2xError,
} from './errors';

/**
 * Default Read chunk size in bytes (512, from `docs/memory-layout.md` §4.2.4).
 * Configurable via {@link ReadAllOptions.chunkSize}.
 */
export const DEFAULT_READ_CHUNK_SIZE = DEFAULT_WRITE_CHUNK_SIZE;

/** Smaller full-image reads for guarded verification after observed short replies. */
export const VERIFICATION_READ_CHUNK_SIZE = 256;

/** Default per-chunk reply timeout in milliseconds. */
export const DEFAULT_READ_TIMEOUT_MS = 2000;

/** Offset of the `"KMSI"` marker in a v2.x 4096-byte image (`$0F98`, §3.5.1). */
export const V2X_KMSI_OFFSET = 3992;

/** Offset of the `"KMSI"` marker in a v3 8192-byte region (`$1FAE`, §1.2). */
export const V3_KMSI_OFFSET = 8110;

const KMSI_BYTES = [0x4b, 0x4d, 0x53, 0x49] as const;

/** Options for {@link readAll}. */
export interface ReadAllOptions {
  /**
   * Bytes per Read Memory request (1–65535). Defaults to
   * {@link DEFAULT_READ_CHUNK_SIZE} (512, layout §4.2.4).
   */
  chunkSize?: number;
  /** Per-chunk reply timeout in milliseconds. Defaults to 2000. */
  timeoutMs?: number;
  /** SysEx unit ID (Master Parameter 2, `$00`–`$7F`). Defaults to `$00` (wildcard). */
  mp2?: number;
  /** Optional diagnostic restriction for replies during an ID transition. */
  allowedReplyIds?: readonly number[];
  /** Return a v3 image even if NVRCSUM fails. For interrupted-write recovery only. */
  allowChecksumMismatch?: boolean;
  /** Optional progress callback invoked after each chunk completes. */
  onProgress?: (bytesRead: number, totalBytes: number) => void;
}

/** Options for a single bounded memory read. */
export interface ReadRangeOptions {
  /** Per-reply timeout in milliseconds. Defaults to 2000. */
  timeoutMs?: number;
  /** SysEx unit ID. Defaults to `$00` (wildcard). */
  mp2?: number;
  /** Optional diagnostic restriction for replies during an ID transition. */
  allowedReplyIds?: readonly number[];
}

function hasKmsiMarker(bytes: Uint8Array, offset: number): boolean {
  if (offset + KMSI_BYTES.length > bytes.length) return false;
  for (let i = 0; i < KMSI_BYTES.length; i++) {
    if (bytes[offset + i] !== KMSI_BYTES[i]) return false;
  }
  return true;
}

function isDisconnectedState(state: MidiTransportState): boolean {
  return state !== 'ready';
}

export function readChunk(
  transport: MidiTransport,
  address: number,
  count: number,
  mp2: number,
  timeoutMs: number,
  allowedReplyIds?: readonly number[],
): Promise<Uint8Array> {
  if (!Number.isInteger(address) || !Number.isInteger(count) || count < 1 ||
      address < REGION_START || address + count > REGION_START + REGION_SIZE) {
    return Promise.reject(new RangeError('Read range must be inside Setup memory.'));
  }
  if (isDisconnectedState(transport.state)) {
    return Promise.reject(
      new SyncDisconnectError(`cannot read while transport is "${transport.state}"`),
    );
  }

  return new Promise<Uint8Array>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let unsubMessage: (() => void) | null = null;
    let unsubState: (() => void) | null = null;

    const cleanup = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      unsubMessage?.();
      unsubState?.();
      unsubMessage = null;
      unsubState = null;
    };

    const fail = (err: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = (data: Uint8Array): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(data);
    };

    timer = setTimeout(() => {
      fail(
        new SyncTimeoutError(
          `Read timed out after ${timeoutMs} ms at $${address.toString(16).padStart(4, '0')} (${count} bytes)`,
        ),
      );
    }, timeoutMs);

    unsubState = transport.onState((state) => {
      if (isDisconnectedState(state)) {
        fail(
          new SyncDisconnectError(`MIDI transport transitioned to "${state}" during read`),
        );
      }
    });

    unsubMessage = transport.onMessage((msg) => {
      if (
        msg.length < HEADER_SIZE + 1 ||
        msg[0] !== SOX ||
        msg[1] !== MANUFACTURER_ID ||
        msg[3] !== PRODUCT_ID ||
        msg[msg.length - 1] !== EOX
      ) {
        return;
      }

      if (allowedReplyIds && !allowedReplyIds.includes(msg[2])) {
        fail(new SyncError('malformed', 'Unexpected unit ID in read reply.'));
        return;
      }
      if (mp2 !== 0 && msg[2] !== 0 && msg[2] !== mp2) return;

      if (msg[4] === MSG_BULK_DUMP) {
        const dump = decodeBulkDump(msg);
        if (dump.class === 'v2x') {
          fail(new SyncV2xError());
        }
        return;
      }

      if (msg[4] !== MSG_WRITE) return;

      if (msg.length < HEADER_SIZE + 8 + 1) {
        fail(new SyncError('malformed', `Read reply too short (${msg.length} bytes)`));
        return;
      }

      let header: Uint8Array;
      try {
        header = unpackNibbles(msg.subarray(HEADER_SIZE, HEADER_SIZE + 8));
      } catch (err) {
        fail(
          new SyncError(
            'malformed',
            `Malformed read reply header: ${(err as Error).message}`,
          ),
        );
        return;
      }

      const replyAddr = (header[0] << 8) | header[1];
      if (replyAddr !== address) return;

      const replyCount = (header[2] << 8) | header[3];
      const expectedLength = HEADER_SIZE + 8 + count * 2 + 1;
      if (replyCount !== count || msg.length !== expectedLength) {
        fail(
          new SyncError(
            'malformed',
            `Unexpected read reply length at $${address.toString(16).padStart(4, '0')}: ` +
              `expected ${count} bytes, got ${replyCount} (${msg.length} wire bytes)`,
          ),
        );
        return;
      }

      try {
        const data = unpackNibbles(msg.subarray(HEADER_SIZE + 8, msg.length - 1));
        succeed(data);
      } catch (err) {
        fail(
          new SyncError(
            'malformed',
            `Malformed read reply payload: ${(err as Error).message}`,
          ),
        );
      }
    });

    try {
      transport.send(buildRead(address, count, mp2));
    } catch (err) {
      fail(
        err instanceof Error
          ? new SyncDisconnectError(err.message)
          : new SyncDisconnectError(String(err)),
      );
    }
  });
}

/** Read one bounded range from Setup memory without requiring a full-image checksum. */
export async function readRange(
  transport: MidiTransport,
  address: number,
  count: number,
  options: ReadRangeOptions = {},
): Promise<Uint8Array> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError(`readRange: timeoutMs ${timeoutMs} must be a positive number`);
  }
  const mp2 = options.mp2 ?? 0x00;
  if (!Number.isInteger(mp2) || mp2 < 0 || mp2 > 0x7f) {
    throw new RangeError(`readRange: mp2 ${mp2} must be a MIDI unit ID ($00-$7F)`);
  }
  return readChunk(transport, address, count, mp2, timeoutMs, options.allowedReplyIds);
}

/**
 * Read the entire 8192-byte Setup-memory region (`$2000`–`$3FFF`) in chunked
 * Read Memory (`06`) requests and return the raw `Uint8Array(8192)`.
 *
 * Rejects with:
 * - {@link SyncV2xError} if a v2.x memory image or bulk dump is detected;
 * - {@link SyncChecksumError} if the embedded `NVRCSUM` does not verify;
 * - {@link SyncTimeoutError} if any chunk reply exceeds `timeoutMs`;
 * - {@link SyncDisconnectError} if the transport is not `ready` or drops mid-read.
 */
export async function readAll(
  transport: MidiTransport,
  options: ReadAllOptions = {},
): Promise<Uint8Array> {
  const chunkSize = options.chunkSize ?? DEFAULT_READ_CHUNK_SIZE;
  if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > 0xffff) {
    throw new RangeError(
      `readAll: chunkSize ${chunkSize} must be an integer 1–65535 (layout §4.2.3)`,
    );
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError(`readAll: timeoutMs ${timeoutMs} must be a positive number`);
  }
  const mp2 = options.mp2 ?? 0x00;

  if (isDisconnectedState(transport.state)) {
    throw new SyncDisconnectError(
      `cannot read while transport is "${transport.state}"`,
    );
  }

  const raw = new Uint8Array(REGION_SIZE);
  let offset = 0;
  while (offset < REGION_SIZE) {
    const count = Math.min(chunkSize, REGION_SIZE - offset);
    const chunk = await readChunk(
      transport,
      REGION_START + offset,
      count,
      mp2,
      timeoutMs,
      options.allowedReplyIds,
    );
    raw.set(chunk, offset);
    offset += count;
    options.onProgress?.(offset, REGION_SIZE);
  }

  if (hasKmsiMarker(raw, V2X_KMSI_OFFSET) && !hasKmsiMarker(raw, V3_KMSI_OFFSET)) {
    throw new SyncV2xError();
  }

  if (!options.allowChecksumMismatch && !nvrsumMatches(raw)) {
    throw new SyncChecksumError();
  }

  return raw;
}
