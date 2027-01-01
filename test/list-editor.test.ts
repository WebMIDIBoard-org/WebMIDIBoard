import { describe, expect, it } from 'vitest';
import { decodeDeviceMemory } from '../src/codec/memory';
import { createDemoImage } from '../src/ui/demo-memory';
import { firstUnreferencedList } from '../src/ui/list-editor';

describe('list editor helpers', () => {
  it('chooses an unreferenced slot in the same bank and list type', () => {
    const memory = decodeDeviceMemory(createDemoImage());
    expect(firstUnreferencedList(memory, 'main', 90, 'midi')).toBe(91);
    expect(firstUnreferencedList(memory, 'main', 90, 'arp')).toBeNull();
    expect(firstUnreferencedList(memory, 'aux', 99, 'midi')).toBe(90);

    const setups = memory.setups.map(setup => setup.number === 1 ? {
      ...setup,
      items: setup.items.map((item, index) => index === 4
        ? { kind: 'list' as const, bank: 'main' as const, number: 91 }
        : item) as unknown as typeof setup.items,
    } : setup);
    expect(firstUnreferencedList({ ...memory, setups }, 'main', 90, 'midi')).toBe(92);
  });
});
