import { describe, expect, it } from 'vitest';
import {
  createNewDeviceMemoryImage,
  decodeDeviceMemory,
  encodeDeviceMemory,
} from '../../src/codec/memory';
import { SETUP_RECORD_LENGTH, decodeSetup, encodeSetup } from '../../src/codec/setup-master';
import type { Setup } from '../../src/model/models';
import { SETUP_DESCRIPTORS } from '../../src/schema/setup';

const defaults = Object.fromEntries(SETUP_DESCRIPTORS.map(d => [d.id, d.transform.range.min])) as Setup['params'];
const items: Setup['items'] = [
  { kind: 'instrument', bank: 'main', number: 1 },
  null, null, null, null, null, null, null,
];

function setupWithTempo(value: number): Setup {
  return { number: 1, items, params: { ...defaults, P1: 21, P2: 108, P26: value, P29: 88 } };
}

describe('tempo (P26) SysEx round-trip', () => {
  // One value per source family plus the coding boundaries: 1–4 front panel,
  // 5–14 external clock, 40–999 fixed rate (step-1, step-2, step-5, step-10,
  // and the 999 single-code tail).
  const values = [1, 4, 5, 7, 14, 40, 120, 250, 500, 990, 999];

  it.each(values)('round-trips P26 value %d through the Setup record', value => {
    const record = encodeSetup(setupWithTempo(value));
    expect(record).toHaveLength(SETUP_RECORD_LENGTH);
    const decoded = decodeSetup(record, 1);
    expect(decoded.params.P26).toBe(value);
    // Re-encoding the decoded record reproduces the exact bytes.
    expect(encodeSetup(decoded, record)).toEqual(record);
  });

  it('round-trips each tempo source family through a full device image', () => {
    const image = createNewDeviceMemoryImage();
    const memory = decodeDeviceMemory(image);
    const sources = { frontPanel: 3, external: 14, fixedRate: 750 } as const;
    for (const value of Object.values(sources)) {
      const edited = decodeDeviceMemory(encodeDeviceMemory({
        ...memory,
        setups: memory.setups.map(setup => setup.number === 7
          ? { ...setup, params: { ...setup.params, P26: value } }
          : setup),
      }, image));
      expect(edited.setups.find(setup => setup.number === 7)!.params.P26).toBe(value);
      // Unchanged setups keep their tempo byte.
      expect(edited.setups.find(setup => setup.number === 8)!.params.P26).toBe(40);
    }
  });
});
