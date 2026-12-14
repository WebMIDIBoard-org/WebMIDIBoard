// Public surface of the `sysex` module: the pure, device-independent parsing
// and encoding of the MIDIBoard's Setup-memory SysEx bulk dump. Re-exported for
// a single import site; the re-exports below are the stable contracts that
// later steps (reassembly, write-back) build on.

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
