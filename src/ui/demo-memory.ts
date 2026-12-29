// Realistic, checksum-valid demo image for the development `?mock` board only.
import { decodeDeviceMemory, encodeDeviceMemory } from '../codec/memory';
import { CHECKSUM_COVERED, CHECKSUM_OFFSET, NVRAM_SIZE, computeNvrsumRange } from '../sysex';
import type { ArpNoteList, Instrument, Setup, StoredList } from '../model/models';

function skeleton(): Uint8Array {
  const image = new Uint8Array(NVRAM_SIZE);
  image.set(Array.from({ length: 30 }, (_, i) => i), 0); // bins → Setups 1–30
  image.set([99, 0x10], 30); // MP1 = all channels, MP2 = 16
  for (let i = 0; i < 99; i++) {
    const at = 32 + i * 18;
    image[at] = 1; // slot 1 = Instrument main 1
    image.set([27, 63], at + 8); // splits C3 and C6
    image[at + 14] = 0xc0; // latch source = Button 4
    image[at + 17] = 12; // shift limit
    image[at + 12] = 0x20; // limit option = unipolar bounce
    image[at + 16] = 0x27; // velocity as played, duration 1 beat
  }
  for (const at of [2414, 5262]) for (let i = 0; i < 89; i++) image[at + i * 32 + 4] = 64;
  image[1815] = 99; // main list 90 is an arp note list (P2 marker)
  image.set([0x4b, 0x4d, 0x53, 0x49], 8110);
  const sum = computeNvrsumRange(image, 0, CHECKSUM_COVERED);
  image[CHECKSUM_OFFSET] = sum & 0xff;
  image[CHECKSUM_OFFSET + 1] = sum >> 8;
  return image;
}

export function createDemoImage(): Uint8Array {
  const base = skeleton();
  const memory = decodeDeviceMemory(base);
  const setups = memory.setups.map((setup): Setup => setup.number !== 1 ? setup : {
    ...setup,
    items: [
      { kind: 'instrument', bank: 'main', number: 1 }, { kind: 'instrument', bank: 'aux', number: 2 },
      { kind: 'list', bank: 'main', number: 90 }, null, null, null, null, null,
    ],
    params: { ...setup.params, P10: 7, P20: 7, P23: 3, P25: 12, P26: 120 },
  });
  const instruments = memory.instruments.map((ins): Instrument => ins.number > 2 ? ins : {
    ...ins,
    params: { ...ins.params, P1: ins.number, P2: 1, P7: 1, P8: 1, P9: 1, P12: 123, P14: 122, P16: 2, P37: 65 },
  });
  const chord = [48, 52, 55, 59];
  const lists = memory.lists.map((l): StoredList => {
    if (l.bank !== 'main' || l.number !== 90) return l;
    const params: Record<string, number> = { P1: chord.length, P2: 99, P19: 90 };
    for (let i = 0; i < 16; i++) params[`P${i + 3}`] = chord[i] ?? 0;
    for (let i = 0; i < 16; i++) params[`P${20 + (i >> 1)}.${i % 2 ? 'low' : 'high'}`] = i < chord.length ? 9 : 0;
    return { bank: 'main', number: 90, kind: 'arp', params: params as ArpNoteList['params'] };
  });
  return encodeDeviceMemory({ ...memory, setups, instruments, lists }, base);
}
