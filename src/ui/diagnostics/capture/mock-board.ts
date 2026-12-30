// A scripted in-memory MIDIBoard for local development (plan step 29).
//
// WebMIDI SysEx cannot work from `http://localhost`, so a real board cannot be
// driven against `npm run dev`. `MockBoardTransport` plays the *device's* side
// of the capture page's conversation: it lists two fake ports, accepts the
// same connect / port-selection / probe sequence a real `WebMidiTransport`
// walks, and answers the probe and every chunked Read-Memory request from a
// deterministic 8192-byte v3 memory image (valid "KMSI" marker and NVRCSUM,
// so `readAll`'s verification accepts the full read).
//
// Writes are simulated only when explicitly enabled for verification tests.
//
// Dev-only: `src/main.ts` instantiates it behind the `?mock` query flag,
// gated on `import.meta.env.DEV`, so it is tree-shaken out of the shipped
// bundle. It imports no DOM.

import {
  CHECKSUM_COVERED,
  CHECKSUM_OFFSET,
  EOX,
  HEADER_SIZE,
  MANUFACTURER_ID,
  MSG_READ,
  MSG_ACK,
  MSG_WRITE,
  NVRAM_SIZE,
  PRODUCT_ID,
  REGION_END,
  REGION_SIZE,
  REGION_START,
  SOX,
  buildRead,
  computeNvrsumRange,
  packNibbles,
  unpackNibbles,
} from '../../../sysex';
import { V3_KMSI_OFFSET } from '../../../sync';
import type {
  MidiPortInfo,
  MidiTransport,
  MidiTransportState,
} from '../../../transport';
import { TransportStateError } from '../../../transport';

/** The SysEx unit ID (MP2) the mock board answers on. */
export const MOCK_UNIT_ID = 0x10;

const MOCK_INPUT_ID = 'mock-input';
const MOCK_OUTPUT_ID = 'mock-output';

/**
 * The board's 8192-byte Setup-memory image: a deterministic pattern, the
 * "KMSI" marker at the v3 offset, and a valid NVRCSUM — so a full read passes
 * `readAll`'s marker and checksum verification.
 */
export function createMockBoardRegion(): Uint8Array {
  const region = new Uint8Array(NVRAM_SIZE);
  for (let i = 0; i < NVRAM_SIZE; i += 1) {
    region[i] = (i * 37) ^ (i >> 3) ^ 0x2a;
  }
  // "KMSI" at the v3 marker offset.
  region[30] = 0;
  region[31] = MOCK_UNIT_ID;
  region[V3_KMSI_OFFSET] = 0x4b;
  region[V3_KMSI_OFFSET + 1] = 0x4d;
  region[V3_KMSI_OFFSET + 2] = 0x53;
  region[V3_KMSI_OFFSET + 3] = 0x49;
  // NVRCSUM over bytes 0–8113, stored low byte first at 8114/8115.
  const checksum = computeNvrsumRange(region, 0, CHECKSUM_COVERED);
  region[CHECKSUM_OFFSET] = checksum & 0xff;
  region[CHECKSUM_OFFSET + 1] = (checksum >> 8) & 0xff;
  return region;
}

/** Options for `MockBoardTransport`. */
export interface MockBoardOptions {
  /** Initial memory image; defaults to the scripted test pattern. */
  readonly region?: Uint8Array;
  /**
   * A board that is alive (its probe is answered) but whose memory reads
   * hang: models a unit that stops replying mid-read, so a test can exercise
   * the page's read-timeout path without real hardware.
   */
  readonly respondToReads?: boolean;
  /** Enable simulated writes for the differential test. Defaults to false. */
  readonly allowWrites?: boolean;
  /** Model an ID that changes on write, or stays in working storage. */
  readonly masterIdBehavior?: 'immediate' | 'stored-only';
}

/**
 * A `MidiTransport` that plays a scripted MIDIBoard (see the file header). It
 * also exposes the small WebMIDI-shaped control surface the capture page
 * drives — the port lists, port selection, and the probed `unitId` — mirroring
 * `WebMidiTransport` so the page can treat both the same way.
 */
export class MockBoardTransport implements MidiTransport {
  private current: MidiTransportState = 'idle';
  private readonly region: Uint8Array;
  private readonly respondToReads: boolean;
  private readonly allowWrites: boolean;
  private readonly masterIdBehavior: 'immediate' | 'stored-only';
  private activeUnitId = MOCK_UNIT_ID;
  private inputPortSelected = false;
  private outputPortSelected = false;
  private confirmedUnitId: number | null = null;
  private requestedUnitId: number | null = null;

  /** Every message sent to the board, in order — for test inspection. */
  readonly sent: Uint8Array[] = [];

  private readonly stateListeners = new Set<(state: MidiTransportState) => void>();
  private readonly messageListeners = new Set<(message: Uint8Array) => void>();
  private readonly portListeners = new Set<() => void>();

  constructor(options: MockBoardOptions = {}) {
    this.respondToReads = options.respondToReads ?? true;
    this.allowWrites = options.allowWrites ?? false;
    this.region = options.region ? Uint8Array.from(options.region) : createMockBoardRegion();
    this.masterIdBehavior = options.masterIdBehavior ?? 'stored-only';
    // Observe the probe reply this board sends in answer to its own probe
    // request, and confirm the unit from it — as the webmidi layer does.
    this.messageListeners.add((message) => this.handleProbeReply(message));
  }

  get state(): MidiTransportState {
    return this.current;
  }

  /** The probed unit ID — `null` until the probe has confirmed it. */
  get unitId(): number | null {
    return this.confirmedUnitId;
  }

  get mp2(): number | null {
    return this.confirmedUnitId;
  }

  get selectedUnitId(): number | null {
    return this.requestedUnitId;
  }

  get selectedInputId(): string | null {
    return this.inputPortSelected ? MOCK_INPUT_ID : null;
  }

  get selectedOutputId(): string | null {
    return this.outputPortSelected ? MOCK_OUTPUT_ID : null;
  }

  listInputPorts(): MidiPortInfo[] {
    return this.accessGranted()
      ? [
          {
            id: MOCK_INPUT_ID,
            name: 'MIDIBoard (mock) — MIDI IN',
            manufacturer: 'Kurzweil (mock)',
            connection: 'open',
          },
        ]
      : [];
  }

  listOutputPorts(): MidiPortInfo[] {
    return this.accessGranted()
      ? [
          {
            id: MOCK_OUTPUT_ID,
            name: 'MIDIBoard (mock) — MIDI OUT',
            manufacturer: 'Kurzweil (mock)',
            connection: 'open',
          },
        ]
      : [];
  }

  /**
   * Access is granted the moment the fake "permission prompt" resolves; the
   * board then auto-selects its two ports and probes, so `?mock` is
   * one-click. Resolves once the probe has settled (or the access did not).
   */
  connect(): Promise<void> {
    if (this.current === 'closed') {
      throw new TransportStateError(this.current, 'connect');
    }
    if (this.current !== 'idle') {
      // Like `WebMidiTransport.connect`: access already decided.
      return Promise.resolve();
    }
    this.setState('awaiting-ports');
    this.selectInput(MOCK_INPUT_ID);
    this.selectOutput(MOCK_OUTPUT_ID);
    if (this.requestedUnitId !== null && this.requestedUnitId !== this.activeUnitId) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const unsubscribe = this.onState((state) => {
        if (
          state === 'ready' ||
          state === 'denied' ||
          state === 'device-lost'
        ) {
          unsubscribe();
          resolve();
        }
      });
    });
  }

  selectInput(id: string): void {
    if (id !== MOCK_INPUT_ID) {
      throw new Error(`MockBoardTransport: unknown input port "${id}"`);
    }
    this.inputPortSelected = true;
    this.settleSelection();
  }

  selectOutput(id: string): void {
    if (id !== MOCK_OUTPUT_ID) {
      throw new Error(`MockBoardTransport: unknown output port "${id}"`);
    }
    this.outputPortSelected = true;
    this.settleSelection();
  }

  selectUnitId(unitId: number | null): void {
    if (unitId !== null && (!Number.isInteger(unitId) || unitId < 0 || unitId > 0x7f)) {
      throw new RangeError(
        'MockBoardTransport: unit ID must be null (Any unit) or an integer from 0 to 127',
      );
    }
    this.requestedUnitId = unitId;
    this.settleSelection();
  }

  send(bytes: ArrayLike<number>): void {
    if (this.current !== 'ready' && this.current !== 'probing') {
      throw new TransportStateError(this.current, 'send');
    }
    const message = new Uint8Array(bytes);
    this.sent.push(message);
    const reply = this.respondTo(message);
    if (reply) {
      // The board answers asynchronously, like real hardware.
      queueMicrotask(() => this.emitMessage(reply));
    }
  }

  onMessage(callback: (message: Uint8Array) => void): () => void {
    this.messageListeners.add(callback);
    return () => {
      this.messageListeners.delete(callback);
    };
  }

  onState(callback: (state: MidiTransportState) => void): () => void {
    this.stateListeners.add(callback);
    return () => {
      this.stateListeners.delete(callback);
    };
  }

  onPorts(callback: () => void): () => void {
    this.portListeners.add(callback);
    return () => {
      this.portListeners.delete(callback);
    };
  }

  /** Disconnect active ports and return to `idle` so `connect()` can be used again. */
  disconnect(): void {
    if (this.current === 'closed' || this.current === 'idle') return;
    this.inputPortSelected = false;
    this.outputPortSelected = false;
    this.confirmedUnitId = null;
    this.setState('idle');
  }

  close(): void {
    if (this.current === 'closed') return;
    this.inputPortSelected = false;
    this.outputPortSelected = false;
    this.setState('closed');
  }

  private accessGranted(): boolean {
    return (
      this.current === 'awaiting-ports' ||
      this.current === 'probing' ||
      this.current === 'ready' ||
      this.current === 'device-lost'
    );
  }

  private settleSelection(): void {
    if (!this.accessGranted()) return;
    if (this.inputPortSelected && this.outputPortSelected) {
      this.setState('probing');
      this.sendProbe();
    } else if (this.current === 'probing') {
      this.setState('awaiting-ports');
    }
  }

  /** The 1-byte probe read the webmidi layer sends (board's MP2, `$201F`). */
  private sendProbe(): void {
    this.confirmedUnitId = null;
    if (this.requestedUnitId !== null && this.requestedUnitId !== this.activeUnitId) {
      this.setState('awaiting-ports');
      return;
    }
    this.send(buildRead(0x201f, 1, this.requestedUnitId ?? 0x00));
  }

  /** The probe is a 14-byte Read-Memory request (eight *packed* nibbles). */
  private isProbe(message: Uint8Array): boolean {
    if (message.length !== HEADER_SIZE + 8 + 1 || message[4] !== MSG_READ) {
      return false;
    }
    let header: Uint8Array;
    try {
      header = unpackNibbles(message.subarray(HEADER_SIZE, HEADER_SIZE + 8));
    } catch {
      return false;
    }
    const address = (header[0] << 8) | header[1];
    const count = (header[2] << 8) | header[3];
    return address === 0x201f && count === 1;
  }

  /** Confirm the unit from the probe reply and settle into `ready`. */
  private handleProbeReply(message: Uint8Array): void {
    if (this.current !== 'probing') return;
    if (
      message.length !== HEADER_SIZE + 8 + 2 + 1 ||
      message[0] !== SOX ||
      message[3] !== PRODUCT_ID ||
      message[4] !== MSG_WRITE
    ) {
      return;
    }
    let header: Uint8Array;
    try {
      header = unpackNibbles(message.subarray(HEADER_SIZE, HEADER_SIZE + 8));
    } catch {
      return;
    }
    const address = (header[0] << 8) | header[1];
    const count = (header[2] << 8) | header[3];
    if (address !== 0x201f || count !== 1) return;
    if (this.requestedUnitId !== null && message[2] !== this.requestedUnitId) return;
    this.confirmedUnitId = message[2];
    this.setState('ready');
  }

  /** Answer reads, and optionally simulate a write and checksum update. */
  private respondTo(message: Uint8Array): Uint8Array | null {
    if (
      message.length < HEADER_SIZE + 8 + 1 ||
      message[0] !== SOX ||
      message[1] !== MANUFACTURER_ID ||
      message[3] !== PRODUCT_ID
    ) {
      return null;
    }
    if (message[2] !== 0 && this.activeUnitId !== 0 && message[2] !== this.activeUnitId) return null;
    if (message[4] === MSG_WRITE && this.allowWrites) {
      if (message[message.length - 1] !== 0xf7) return null;
      try {
        const header = unpackNibbles(message.subarray(HEADER_SIZE, HEADER_SIZE + 8));
        const address = (header[0] << 8) | header[1];
        const count = (header[2] << 8) | header[3];
        if (address < REGION_START || address + count > REGION_START + REGION_SIZE ||
            message.length !== HEADER_SIZE + 8 + count * 2 + 1) return null;
        const data = unpackNibbles(message.subarray(HEADER_SIZE + 8, message.length - 1));
        this.region.set(data, address - REGION_START);
        if (this.masterIdBehavior === 'immediate' && address <= REGION_START + 31 &&
            address + count > REGION_START + 31) this.activeUnitId = this.region[31];
        const checksum = computeNvrsumRange(this.region, 0, CHECKSUM_COVERED);
        this.region[CHECKSUM_OFFSET] = checksum & 0xff;
        this.region[CHECKSUM_OFFSET + 1] = checksum >> 8;
        return Uint8Array.of(SOX, MANUFACTURER_ID, this.activeUnitId, PRODUCT_ID, MSG_ACK, 0xf7);
      } catch {
        return null;
      }
    }
    if (message[4] !== MSG_READ) return null;
    if (!this.isProbe(message) && !this.respondToReads) {
      return null;
    }
    return this.replyToRead(message);
  }

  /**
   * The board's side of §4.1.2: a Write-framed reply — `F0 07 <unit> 4D 05`
   * + the echoed address/count nibbles + two data nibbles per byte + EOX.
   * Requests outside the Setup region, or with an invalid nibble header, are
   * ignored (the real board answers any 16-bit address, but the page never
   * asks outside the region, so the mock is stricter where it is safe to be).
   */
  private replyToRead(message: Uint8Array): Uint8Array | null {
    let header: Uint8Array;
    try {
      header = unpackNibbles(message.subarray(HEADER_SIZE, HEADER_SIZE + 8));
    } catch {
      return null;
    }
    const address = (header[0] << 8) | header[1];
    const count = (header[2] << 8) | header[3];
    if (count === 0) return null;
    if (address < REGION_START || address > REGION_END) return null;
    const available = REGION_START + REGION_SIZE - address;
    const n = Math.min(count, available);
    const offset = address - REGION_START;
    const data = packNibbles(this.region.subarray(offset, offset + n));
    const reply = new Uint8Array(HEADER_SIZE + 8 + data.length + 1);
    reply[0] = SOX;
    reply[1] = MANUFACTURER_ID;
    reply[2] = this.activeUnitId;
    reply[3] = PRODUCT_ID;
    reply[4] = MSG_WRITE;
    // The reply echoes the request's eight *packed* header nibbles verbatim.
    reply.set(message.subarray(HEADER_SIZE, HEADER_SIZE + 8), HEADER_SIZE);
    reply.set(data, HEADER_SIZE + 8);
    reply[reply.length - 1] = EOX;
    return reply;
  }

  private emitMessage(message: Uint8Array): void {
    for (const callback of [...this.messageListeners]) callback(message);
  }

  private setState(state: MidiTransportState): void {
    if (state === 'idle' || state === 'closed') {
      this.confirmedUnitId = null;
    }
    this.current = state;
    for (const callback of [...this.stateListeners]) callback(state);
  }
}
