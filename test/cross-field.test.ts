import { describe, expect, it } from 'vitest';
import type { Setup, SetupItem, SetupSlots, Instrument, StoredList } from '../src/model/models';
import { SETUP_DESCRIPTORS } from '../src/schema/setup';
import {
  validateSetupRelations, validateSetupAdd, validateSetupDelete,
} from '../src/validation/cross-field';

const instrument: SetupItem = { kind: 'instrument', bank: 'main', number: 1 };
const aux: SetupItem = { kind: 'instrument', bank: 'aux', number: 1 };
const list: SetupItem = { kind: 'list', bank: 'aux', number: 90 };
function setup(items: readonly (SetupItem | null)[] = [instrument], left = 48, right = 84): Setup {
  const slots = [...items, ...Array(8 - items.length).fill(null)] as unknown as SetupSlots;
  const params = Object.fromEntries(SETUP_DESCRIPTORS.map(d => [d.id, d.transform.range.min])) as Setup['params'];
  return { number: 1, items: slots, params: { ...params, P1: left, P2: right } };
}
const codes = (errors: ReturnType<typeof validateSetupRelations>) => errors.map(e => e.deviceCode ?? e.code);

describe('Setup relations', () => {
  it.each([
    ['gaps and different banks', [instrument, null, aux, list], 48, 84, []],
    ['equal splits', [instrument], 60, 60, []],
    ['duplicate', [instrument, null, instrument], 48, 84, [42]],
    ['reversed splits', [instrument], 84, 48, [56]],
    ['no instrument', [list], 48, 84, [45]],
    ['combined errors', [list, list], 84, 48, [42, 45, 56]],
  ] as const)('%s', (_, items, left, right, expected) => {
    expect(codes(validateSetupRelations(setup(items, left, right)))).toEqual(expected);
  });
  it('checks references against the supplied banked inventory', () => {
    const instruments = [{ bank: 'main', number: 1 }] as Instrument[];
    const lists = [{ bank: 'aux', number: 90 }] as StoredList[];
    expect(codes(validateSetupRelations(setup([instrument, aux, list]), { instruments, lists })))
      .toEqual(['missingReference']);
    expect(codes(validateSetupRelations(setup([instrument, list]), { instruments }))).toEqual(['context']);
    expect(codes(validateSetupRelations(setup([{ ...instrument, number: 90 }])))).toEqual([51]);
  });
  it('reports excessive and incomplete slot counts', () => {
    const s = setup();
    expect(codes(validateSetupRelations({ ...s, items: [...s.items, null] as unknown as SetupSlots }))).toEqual([43]);
    expect(codes(validateSetupRelations({ ...s, items: [instrument] as unknown as SetupSlots }))).toEqual(['context']);
  });
});

describe('Setup edits', () => {
  it('validates additions without changing slots', () => {
    const s = setup([instrument, null, aux]);
    expect(validateSetupAdd(s, list)).toEqual([]);
    expect(codes(validateSetupAdd(s, instrument))).toEqual([42]);
    const full = setup(Array.from({ length: 8 }, (_, i) => ({ ...instrument, number: i + 1 })));
    expect(codes(validateSetupAdd(full, instrument))).toEqual([42, 43]);
    expect(s.items[1]).toBeNull();
  });
  it.each([
    ['last instrument', [instrument, list], instrument, [45]],
    ['another instrument remains', [instrument, aux], instrument, []],
    ['list removal', [instrument, list], list, []],
    ['missing item', [instrument], list, [44]],
  ] as const)('%s', (_, items, item, expected) => {
    expect(codes(validateSetupDelete(1, item, { setups: [setup(items)] }))).toEqual(expected);
  });
  it('requires complete current context for deletion', () => {
    expect(codes(validateSetupDelete(1, instrument))).toEqual(['context']);
    expect(codes(validateSetupDelete(1, instrument, { setups: [] }))).toEqual(['context']);
    const incomplete = { ...setup(), items: [instrument] as unknown as SetupSlots };
    expect(codes(validateSetupDelete(1, instrument, { setups: [incomplete] }))).toEqual(['context']);
    expect(codes(validateSetupDelete(0, instrument, { setups: [] }))).toEqual([50]);
  });
});
