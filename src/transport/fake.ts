// Stateful MIDIBoard test fake, driven by the documented Read/Write wire
// protocol. Incoming responses can be fragmented to exercise reassembly.

import {
  CHECKSUM_COVERED,
  CHECKSUM_OFFSET,
  computeNvrsumRange,
  EOX,
  HEADER_SIZE,
  MANUFACTURER_ID,
  MSG_ACK,
  MSG_READ,
  MSG_WRITE,
  PRODUCT_ID,
  REGION_LIMIT,
  REGION_SIZE,
  REGION_START,
  SOX,
  SysexReassembler,
  unpackNibbles,
} from '../sysex';
import { buildWrite } from '../sysex/write';
import type { MidiTransport, MidiTransportState } from './interface';
import { TransportStateError } from './interface';

const MP2_OFFSET = 0x1f;

/** Options for the stateful protocol fake. */
export interface FakeTransportOptions {
  /** Initial Setup-memory image; defaults to a zero-filled 8192-byte region. */
  memory?: ArrayLike<number>;
  /** Active device Master Parameter 2 (SysEx unit ID); defaults to the image value. */
  mp2?: number;
  /** Maximum incoming bytes per fragment; omitted delivers complete messages. */
  fragmentSize?: number;
  /** Number of upcoming Write acknowledgments to suppress. */
  dropAcknowledgments?: number;
  /** Enter `device-lost` after this many complete replies. */
  disconnectAfterReplies?: number;
  /** Corrupt the stored checksum byte in read replies, without mutating memory. */
  corruptReadChecksum?: boolean;
}

/** A stateful `MidiTransport` that simulates MIDIBoard Read and Write messages. */
export class FakeTransport implements MidiTransport {
  private current: MidiTransportState = 'ready';
  private readonly memoryBytes: Uint8Array;
  private readonly mp2: number;
  private readonly fragmentSize: number | null;
  private acknowledgmentsToDrop: number;
  private readonly disconnectAfterReplies: number | null;
  private readonly corruptReadChecksum: boolean;
  private deliveredReplies = 0;
  private readonly reassembler: SysexReassembler;
  private messageListeners = new Set<(message: Uint8Array) => void>();
  private stateListeners = new Set<(state: MidiTransportState) => void>();

  /** Every message sent to the simulated device, in order (copies). */
  readonly sent: Uint8Array[] = [];
  /** Malformed, unsupported, or out-of-region requests (copies). */
  readonly unmatched: Uint8Array[] = [];

  constructor(options: FakeTransportOptions = {}) {
    this.memoryBytes = copyMemory(options.memory);
    this.mp2 = options.mp2 ?? (this.memoryBytes[MP2_OFFSET] & 0x7f);
    if (!Number.isInteger(this.mp2) || this.mp2 < 0 || this.mp2 > 0x7f) {
      throw new RangeError(`FakeTransport: mp2 ${this.mp2} is not a MIDI unit ID`);
    }

    const fragmentSize = options.fragmentSize;
    if (fragmentSize !== undefined &&
        (!Number.isInteger(fragmentSize) || fragmentSize < 1)) {
      throw new RangeError('FakeTransport: fragmentSize must be a positive integer');
    }
    this.fragmentSize = fragmentSize ?? null;

    this.acknowledgmentsToDrop = options.dropAcknowledgments ?? 0;
    if (!Number.isInteger(this.acknowledgmentsToDrop) || this.acknowledgmentsToDrop < 0) {
      throw new RangeError('FakeTransport: dropAcknowledgments must be a non-negative integer');
    }

    this.disconnectAfterReplies = options.disconnectAfterReplies ?? null;
    if (this.disconnectAfterReplies !== null &&
        (!Number.isInteger(this.disconnectAfterReplies) || this.disconnectAfterReplies < 1)) {
      throw new RangeError('FakeTransport: disconnectAfterReplies must be a positive integer');
    }
    this.corruptReadChecksum = options.corruptReadChecksum ?? false;
    this.reassembler = new SysexReassembler();
  }

  get state(): MidiTransportState {
    return this.current;
  }

  /** A defensive copy of the fake device's current memory. */
  get memory(): Uint8Array {
    return new Uint8Array(this.memoryBytes);
  }

  send(bytes: ArrayLike<number>): void {
    if (this.current !== 'ready') {
      throw new TransportStateError(this.current, 'send');
    }

    const message = copyBytes(bytes);
    this.sent.push(message);
    const response = this.handle(message);
    if (response) this.deliver(response);
  }

  onMessage(callback: (message: Uint8Array) => void): () => void {
    this.messageListeners.add(callback);
    return () => this.messageListeners.delete(callback);
  }

  onState(callback: (state: MidiTransportState) => void): () => void {
    this.stateListeners.add(callback);
    return () => this.stateListeners.delete(callback);
  }

  close(): void {
    if (this.current === 'closed') return;
    this.current = 'closed';
    this.reassembler.reset();
    for (const callback of [...this.stateListeners]) callback(this.current);
  }

  private handle(message: Uint8Array): Uint8Array | null {
    if (!hasHeader(message, MSG_READ) && !hasHeader(message, MSG_WRITE)) {
      this.unmatched.push(message);
      return null;
    }
    if (!matchesUnitId(message[2], this.mp2)) {
      this.unmatched.push(message);
      return null;
    }
    if (!hasNibbleFields(message.subarray(HEADER_SIZE, HEADER_SIZE + 8))) {
      this.unmatched.push(message);
      return null;
    }

    const fields = unpackNibbles(message.subarray(HEADER_SIZE, HEADER_SIZE + 8));
    const address = (fields[0] << 8) | fields[1];
    const count = (fields[2] << 8) | fields[3];
    if (address < REGION_START || address >= REGION_LIMIT || address + count > REGION_LIMIT) {
      this.unmatched.push(message);
      return null;
    }

    if (message[4] === MSG_READ) {
      if (message.length !== HEADER_SIZE + 9) {
        this.unmatched.push(message);
        return null;
      }
      const offset = address - REGION_START;
      const data = this.memoryBytes.slice(offset, offset + count);
      if (
        this.corruptReadChecksum &&
        CHECKSUM_OFFSET >= offset &&
        CHECKSUM_OFFSET < offset + count
      ) {
        data[CHECKSUM_OFFSET - offset] ^= 0x01;
      }
      return buildWrite(address, data, this.mp2);
    }

    if (message.length !== HEADER_SIZE + 9 + count * 2) {
      this.unmatched.push(message);
      return null;
    }
    const dataNibbles = message.subarray(HEADER_SIZE + 8, message.length - 1);
    if (!hasNibbleFields(dataNibbles)) {
      this.unmatched.push(message);
      return null;
    }
    const data = unpackNibbles(dataNibbles);
    const offset = address - REGION_START;
    this.memoryBytes.set(data, offset);
    const checksum = computeNvrsumRange(this.memoryBytes, 0, CHECKSUM_COVERED);
    this.memoryBytes[CHECKSUM_OFFSET] = checksum & 0xff;
    this.memoryBytes[CHECKSUM_OFFSET + 1] = checksum >> 8;

    if (this.acknowledgmentsToDrop > 0) {
      this.acknowledgmentsToDrop--;
      return null;
    }
    return new Uint8Array([SOX, MANUFACTURER_ID, this.mp2, PRODUCT_ID, MSG_ACK, EOX]);
  }

  private deliver(message: Uint8Array): void {
    const size = this.fragmentSize ?? message.length;
    for (let offset = 0; offset < message.length; offset += size) {
      const fragment = message.slice(offset, offset + size);
      queueMicrotask(() => {
        if (this.current !== 'ready') return;
        for (const complete of this.reassembler.push(fragment)) {
          for (const callback of [...this.messageListeners]) callback(complete);
          this.deliveredReplies++;
          if (this.deliveredReplies === this.disconnectAfterReplies) {
            this.current = 'device-lost';
            for (const listener of [...this.stateListeners]) listener(this.current);
          }
        }
      });
    }
  }
}

function copyMemory(memory?: ArrayLike<number>): Uint8Array {
  if (memory === undefined) return new Uint8Array(REGION_SIZE);
  if (memory.length !== REGION_SIZE) {
    throw new RangeError(`FakeTransport: memory must be exactly ${REGION_SIZE} bytes`);
  }
  const copy = new Uint8Array(REGION_SIZE);
  for (let i = 0; i < memory.length; i++) {
    const byte = memory[i];
    if (!Number.isInteger(byte) || byte < 0 || byte > 0xff) {
      throw new RangeError(`FakeTransport: memory byte ${i} is not an 8-bit value`);
    }
    copy[i] = byte;
  }
  return copy;
}

function copyBytes(bytes: ArrayLike<number>): Uint8Array {
  const copy = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) copy[i] = bytes[i];
  return copy;
}

function hasHeader(message: Uint8Array, command: number): boolean {
  return (
    message.length >= HEADER_SIZE + 9 &&
    message[0] === SOX &&
    message[1] === MANUFACTURER_ID &&
    message[3] === PRODUCT_ID &&
    message[4] === command &&
    message[message.length - 1] === EOX
  );
}

function hasNibbleFields(bytes: Uint8Array): boolean {
  for (const byte of bytes) {
    if (byte > 0x0f) return false;
  }
  return true;
}

function matchesUnitId(requestId: number, deviceId: number): boolean {
  return requestId === 0 || deviceId === 0 || requestId === deviceId;
}
