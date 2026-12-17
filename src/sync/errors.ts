// Error types for the `sync` module (read-only DeviceSession, plan step 28).
//
// Every failure mode of a full Setup-memory sync — chunk timeout, embedded
// NVRCSUM mismatch, v2.x device/dump detection, mid-read disconnect, or
// malformed reply — surfaces as a typed `SyncError` subclass so callers and
// UI layers can distinguish them without parsing error strings.

/** Machine-readable category for a {@link SyncError}. */
export type SyncErrorCode =
  | 'timeout'
  | 'checksum'
  | 'v2x'
  | 'disconnected'
  | 'malformed'
  | 'state';

/** Base error for all Setup-memory synchronization failures. */
export class SyncError extends Error {
  readonly code: SyncErrorCode;

  constructor(code: SyncErrorCode, message: string) {
    super(message);
    this.name = 'SyncError';
    this.code = code;
  }
}

/** A Read request or connection wait did not complete within its timeout. */
export class SyncTimeoutError extends SyncError {
  constructor(message: string) {
    super('timeout', message);
    this.name = 'SyncTimeoutError';
  }
}

/** The 8192-byte Setup-memory region failed `NVRCSUM` verification (§3.1–3.2). */
export class SyncChecksumError extends SyncError {
  constructor(message = 'Setup memory checksum (NVRCSUM) mismatch') {
    super('checksum', message);
    this.name = 'SyncChecksumError';
  }
}

/** A v2.x MIDIBoard memory image or bulk dump was detected and refused (§3.5.3). */
export class SyncV2xError extends SyncError {
  constructor(
    message = 'Unsupported MIDIBoard v2.x firmware/memory image detected — WebMIDIBoard requires v3.x',
  ) {
    super('v2x', message);
    this.name = 'SyncV2xError';
  }
}

/** The transport disconnected or closed before or during synchronization. */
export class SyncDisconnectError extends SyncError {
  constructor(message = 'MIDI transport disconnected during sync') {
    super('disconnected', message);
    this.name = 'SyncDisconnectError';
  }
}
