// Verified backup preparation and acknowledged writes for hardware diagnostics.
import type { MidiTransport } from '../transport';
import {
  buildWrite, HEADER_SIZE,
  MANUFACTURER_ID, parseAck, PRODUCT_ID, SOX,
} from '../sysex';
import { readAll, V3_KMSI_OFFSET, VERIFICATION_READ_CHUNK_SIZE } from '../sync/read-all';

function firstDifference(a: Uint8Array, b: Uint8Array): number | null {
  if (a.length !== b.length) return Math.min(a.length, b.length);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return i;
  return null;
}

export async function prepareVerificationBackup(
  transport: MidiTransport, mp2: number,
): Promise<Uint8Array> {
  const first = await readAll(transport, { mp2, chunkSize: VERIFICATION_READ_CHUNK_SIZE });
  if (String.fromCharCode(...first.subarray(V3_KMSI_OFFSET, V3_KMSI_OFFSET + 4)) !== 'KMSI') {
    throw new Error('A v3 KMSI marker is required for a write test.');
  }
  const second = await readAll(transport, { mp2, chunkSize: VERIFICATION_READ_CHUNK_SIZE });
  if (firstDifference(first, second) !== null) {
    throw new Error('Baseline reads differ. No write was sent.');
  }
  return first;
}

export function writeMemory(
  transport: MidiTransport, address: number, bytes: ArrayLike<number>, mp2: number,
  allowedReplyIds?: readonly number[],
): Promise<void> {
  if (transport.state !== 'ready') return Promise.reject(new Error('Device disconnected.'));
  const message = buildWrite(address, bytes, mp2);
  return new Promise((resolve, reject) => {
    let done = false;
    let offMessage: (() => void) | undefined;
    let offState: (() => void) | undefined;
    const finish = (error?: Error): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      offMessage?.();
      offState?.();
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error('Write acknowledgement timed out.')), 4000);
    offState = transport.onState((state) => {
      if (state !== 'ready') finish(new Error('Device disconnected during write.'));
    });
    offMessage = transport.onMessage((reply) => {
      // MIMRGX forwards incoming SysEx to MIDI Out before processing it.
      // With MIDI merge enabled, the write itself can precede the real Ack.
      if (reply.length === message.length && reply.every((byte, i) => byte === message[i])) return;
      if (reply.length < HEADER_SIZE || reply[0] !== SOX ||
          reply[1] !== MANUFACTURER_ID || reply[3] !== PRODUCT_ID) return;
      const ack = parseAck(reply);
      if (!ack || (allowedReplyIds && !allowedReplyIds.includes(ack.mp2)) ||
          (ack.mp2 !== mp2 && ack.mp2 !== 0 && mp2 !== 0)) {
        finish(new Error('Unexpected device reply during write.'));
        return;
      }
      finish();
    });
    try {
      transport.send(message);
    } catch (error) {
      finish(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
