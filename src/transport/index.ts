// Public surface of the `transport` module: one live connection between the
// app and a MIDIBoard (plan step 26). Grows with the module as later
// checkpoints add their pieces; re-exported for a single import site, the
// way `sysex/index.ts` does.

export type { MidiTransport, MidiTransportState } from './interface';
export { TransportStateError } from './interface';
export type { FakeTransportOptions } from './fake';
export { FakeTransport } from './fake';
export type { MockExchange } from './mock';
export { MockTransport } from './mock';
export type {
  MidiPortInfo,
  WebMidiEnvironment,
  WebMidiTransportOptions,
} from './webmidi';
export { WebMidiTransport } from './webmidi';
export type { PortMemory, PortSelection } from './port-memory';
export { PORT_MEMORY_KEY, localStoragePortMemory } from './port-memory';
export type { SessionLogEntry } from './session-log';
export {
  bytesToHex,
  formatSessionLog,
  hexToBytes,
  parseSessionLog,
} from './session-log';
export type { RecordTransportOptions, RecordedTransport } from './record';
export { recordTransport } from './record';
export type { ReplayTransportOptions } from './replay';
export { ReplayMismatchError, ReplayTransport } from './replay';
