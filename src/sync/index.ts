// Public surface of the `sync` module: read-only Setup-memory synchronization
// (raw bytes, plan step 28). No write code and no memory decoding here.

export type { SyncErrorCode } from './errors';
export {
  SyncChecksumError,
  SyncDisconnectError,
  SyncError,
  SyncTimeoutError,
  SyncV2xError,
} from './errors';
export type { ReadAllOptions, ReadRangeOptions } from './read-all';
export {
  DEFAULT_READ_CHUNK_SIZE,
  DEFAULT_READ_TIMEOUT_MS,
  readAll,
  readRange,
  V2X_KMSI_OFFSET,
  V3_KMSI_OFFSET,
} from './read-all';
export type { DeviceSessionOptions, DeviceSessionState } from './session';
export { DeviceSession } from './session';
export type {
  RegionWriteErrorCode,
  RegionWriteDirectOptions,
  RegionWriteImageOptions,
  RegionWriteOptions,
  RegionWriteResult,
} from './write-region';
export {
  RegionWriteError,
  writeRegion,
  writeRegionImage,
} from './write-region';
export type {
  SavedImageRestoreErrorCode,
  SavedImageRecoveryOptions,
  SavedImageRestoreOptions,
} from './restore';
export {
  recoverSavedImage,
  SavedImageRestoreError,
  restoreSavedImage,
} from './restore';
export type {
  WriteGateErrorCode,
  WriteGateStorage,
  WriteGateState,
  WriteScope,
} from './write-gate';
export {
  backupHash,
  localStorageWriteGateStorage,
  validateWriteBackup,
  WRITE_GATE_STORAGE_KEY,
  WriteGate,
  WriteGateError,
} from './write-gate';
