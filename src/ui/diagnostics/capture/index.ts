// Public surface of the capture page (plan step 29): the read-only hardware
// capture tool — connect, probe, read the unit's Setup memory, download
// captures, and check read stability. The barrel is the single import site;
// it grows with the module as later steps (the shell, step 63) re-export or
// relocate it.

export { createCapturePage } from './page';
export type { CapturePageOptions } from './page';
export { CaptureController } from './controller';
export type {
  CaptureControllerOptions,
  CaptureProgress,
  CaptureSnapshot,
  CaptureTransport,
} from './controller';
export { MockBoardTransport, MOCK_UNIT_ID, createMockBoardRegion } from './mock-board';
export type { MockBoardOptions } from './mock-board';
export { buildCaptureFiles } from './downloads';
export type { CaptureFile } from './downloads';
export {
  captureFileBase,
  comparisonReport,
  compareReads,
  fileNameFor,
  findFirstDifference,
  formatHexView,
  formatOffset,
  progressText,
  sessionStatusText,
  transportStatusText,
  unitIdText,
} from './view-model';
export type { ReadComparison } from './view-model';
