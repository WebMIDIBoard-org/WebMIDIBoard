// Public surface of the `sysex` module: the pure, device-independent parsing
// and encoding of the MIDIBoard's Setup-memory SysEx messages (bulk dump,
// Read, Write, Ack) and the write-side geometry and planning they share. Re-exported for a single
// import site; the re-exports below are the stable contracts that later
// steps (reassembly, write-back) build on.

export { packNibbles, unpackNibbles } from './nibbles';
export {
  CHECKSUM_COVERED,
  CHECKSUM_OFFSET,
  NVRAM_SIZE,
  computeNvrsum,
  computeNvrsumRange,
  nvrsumMatches,
} from './checksum';
export {
  SOX,
  MANUFACTURER_ID,
  PRODUCT_ID,
  MSG_BULK_DUMP,
  EOX,
  HEADER_SIZE,
  V3_DATA_NIBBLES,
  V2X_DATA_NIBBLES,
  V3_SIZE,
  V2X_SIZE,
  encodeBulkDump,
  decodeBulkDump,
} from './dump';
export type { BulkDump, DumpClass } from './dump';
export { REGION_START, REGION_END, REGION_LIMIT, REGION_SIZE, clampAddress } from './region';
export { MSG_READ, buildRead } from './read';
export { MSG_WRITE, buildWrite } from './write';
export { ACK_SIZE, ERROR_MEMORY_PROTECT, MSG_ACK, parseAck } from './ack';
export type { Ack } from './ack';
export { DEFAULT_WRITE_CHUNK_SIZE, planWrites } from './plan';
export type { WriteChunk, PlanOptions } from './plan';
export { SysexReassembler } from './reassembler';
