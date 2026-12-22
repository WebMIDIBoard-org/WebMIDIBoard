import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { absoluteOffset, recordRange } from '../tools/lib/layout-offsets.mjs';

const data = JSON.parse(readFileSync('docs/memory-layout.data.json', 'utf8'));

// Synthetic images only. Expected starts and exclusive ends come from
// MB_STORAGE.A:SETUPS, MLISTS and INSTRS and §1.6 at firmware 2989d47.
describe('firmware layout vectors', () => {
  it('locates the first and last records in both banks', () => {
    const cases: [string, number, number, number][] = [
      ['setup', 0, 32, 50], ['setup', 98, 1796, 1814],
      ['instrument', 0, 2414, 2446], ['instrument', 88, 5230, 5262],
      ['instrumentAux', 0, 5262, 5294], ['instrumentAux', 88, 8078, 8110],
      ['list', 0, 1814, 1844], ['list', 9, 2084, 2114],
      ['listAux', 0, 2114, 2144], ['listAux', 9, 2384, 2414],
      ['arp', 9, 2084, 2114], ['arpAux', 9, 2384, 2414],
    ];
    for (const [kind, index, start, end] of cases) {
      expect(recordRange(data, kind, index)).toEqual({ start, end });
    }
    for (const [kind, count] of [['setup', 99], ['instrument', 89], ['instrumentAux', 89],
      ['list', 10], ['listAux', 10], ['arp', 10], ['arpAux', 10]] as const) {
      expect(() => recordRange(data, kind, count)).toThrow();
    }
  });

  it('locates and decodes shared setup bytes', () => {
    // MVTOSU packs latch source, mode and region into SREGLCM.
    // SVLG08/SVLS08 and SVLG24/SVLS24 establish the one-origin values.
    const image = new Uint8Array(8192);
    const latch = absoluteOffset(data, 'setup', 0, 'P21');
    const shift = absoluteOffset(data, 'setup', 0, 'P30');
    expect(latch).toBe(46);
    expect(shift).toBe(44);
    expect(absoluteOffset(data, 'setup', 0, 'P20')).toBe(latch);
    expect(absoluteOffset(data, 'setup', 0, 'P22')).toBe(latch);
    expect(absoluteOffset(data, 'setup', 0, 'P14')).toBe(shift);
    for (const [byte, source, mode, region] of [[0, 1, 0, 0], [156, 3, 3, 4], [231, 4, 4, 7]]) {
      image[latch] = byte;
      expect([(image[latch] >> 6) + 1, (image[latch] >> 3) & 7, image[latch] & 7])
        .toEqual([source, mode, region]);
    }
    for (const [byte, option, sign, retrigger] of [[0, 1, 0, 0], [165, 3, 128, 5], [239, 7, 128, 15]]) {
      image[shift] = byte;
      expect([((image[shift] >> 4) & 7) + 1, image[shift] & 128, image[shift] & 15])
        .toEqual([option, sign, retrigger]);
    }
  });

  it('locates button arrays and packed arp velocities', () => {
    // MB_STORAGE.A:IBDEST/IBOFVAL/IBONVAL and MB_ARPPEG.A:ARCAPTR.
    for (const [id, offset] of [['P22', 14], ['P26', 15], ['P30', 16], ['P34', 17],
      ['P24', 18], ['P28', 19], ['P32', 20], ['P36', 21],
      ['P23', 22], ['P27', 23], ['P31', 24], ['P35', 25]] as const) {
      expect(absoluteOffset(data, 'instrument', 0, id)).toBe(2414 + offset);
    }
    const image = new Uint8Array(8192);
    expect(absoluteOffset(data, 'arp', 0, 'P2')).toBe(1815);
    expect(absoluteOffset(data, 'arp', 0, 'P18')).toBe(1831);
    expect(absoluteOffset(data, 'arp', 0, 'P19')).toBe(1832);
    for (const [first, second, byte, high, low] of [
      ['P20', 'P21', 165, 10, 5], ['P26', 'P27', 241, 15, 1],
    ] as const) {
      const offset = absoluteOffset(data, 'arp', 0, first);
      expect(absoluteOffset(data, 'arp', 0, second)).toBe(offset);
      image[offset] = byte;
      expect([image[offset] >> 4, image[offset] & 15]).toEqual([high, low]);
    }
  });

  it('preserves destination bits alongside instrument region and pressure flags', () => {
    // MB_STORAGE.A:ISLDRB, ISLDRA, IRWHLSD and IFXDVEL use bit 7.
    const image = new Uint8Array(8192);
    for (const [id, relative] of [['P7', 11], ['P8', 10], ['P9', 9], ['P11', 4]] as const) {
      const offset = absoluteOffset(data, 'instrument', 0, id);
      expect(offset).toBe(2414 + relative);
      for (const [byte, flag, value] of [[64, 0, 64], [192, 1, 64]]) {
        image[offset] = byte;
        expect([image[offset] >> 7, image[offset] & 127]).toEqual([flag, value]);
      }
    }
  });

  it('records the pinned firmware revision', () => {
    expect(data.source.firmwareCommit).toBe('2989d47');
  });
});
