import { describe, expect, it } from 'vitest';
import { contains } from '../src/schema/descriptor';
import type { Descriptor } from '../src/schema/descriptor';
import { SETUP_DESCRIPTORS } from '../src/schema/setup';
import { INSTRUMENT_DESCRIPTORS } from '../src/schema/instrument-b';
import { ARP_DESCRIPTORS, LIST_DESCRIPTORS, MASTER_DESCRIPTORS } from '../src/schema/master-list';
import {
  validateParameters, validateSetup, validateInstrument, validateMaster, validateList,
  validateBinBank, validateDeviceMemory, validateReference,
} from '../src/model/models';
import type { DeviceMemory, Instrument, Setup, StoredList } from '../src/model/models';

function values(descriptors: readonly Descriptor[]): Record<string, number> {
  return Object.fromEntries(descriptors.map(d => [d.id, d.transform.range.min]));
}
const setup = (): Setup => ({
  number: 1, items: [{ kind: 'instrument', bank: 'main', number: 1 }, null, null, null, null, null, null, null],
  params: values(SETUP_DESCRIPTORS) as Setup['params'],
});
const instrument = (): Instrument => ({
  bank: 'aux', number: 89, params: values(INSTRUMENT_DESCRIPTORS) as Instrument['params'],
});
function list(kind: 'midi' | 'arp'): StoredList {
  if (kind === 'arp') return { kind, bank: 'aux', number: 99, params: values(ARP_DESCRIPTORS) as Extract<StoredList, { kind: 'arp' }>['params'] };
  return { kind, bank: 'main', number: 90, params: values(LIST_DESCRIPTORS) as Extract<StoredList, { kind: 'midi' }>['params'] };
}

describe('schema range validation', () => {
  for (const [name, descriptors] of [
    ['setup', SETUP_DESCRIPTORS], ['instrument', INSTRUMENT_DESCRIPTORS],
    ['master', MASTER_DESCRIPTORS], ['midi', LIST_DESCRIPTORS], ['arp', ARP_DESCRIPTORS],
  ] as const) {
    it('checks every ' + name + ' field boundary and invalid value', () => {
      const params = values(descriptors);
      expect(validateParameters(params, descriptors)).toEqual([]);
      for (const d of descriptors) {
        const range = d.transform.range;
        for (const value of [range.min, range.max, ...(range.extras ?? []),
          ...(range.intervals ?? []).flatMap(r => [r.min, r.max])]) {
          expect(contains(range, value)).toBe(true);
          expect(validateParameters({ ...params, [d.id]: value }, descriptors)).toEqual([]);
        }
        for (const value of [Math.min(range.min, ...(range.intervals ?? []).map(r => r.min)) - 1,
          Math.max(range.max, ...(range.extras ?? []), ...(range.intervals ?? []).map(r => r.max)) + 1, 0.5, NaN]) {
          expect(validateParameters({ ...params, [d.id]: value }, descriptors, 'test'))
            .toContainEqual(expect.objectContaining({ path: 'test.' + d.id, code: 'range' }));
        }
      }
    });
  }
  it('reports missing and unknown fields', () => {
    expect(validateParameters({ MP1: 0, extra: 2 }, MASTER_DESCRIPTORS)).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'params.MP2', code: 'missing' }),
      expect.objectContaining({ path: 'params.extra', code: 'unknown' }),
    ]));
  });
  it('checks addresses, auxiliary references and list variants', () => {
    expect(validateSetup(setup())).toEqual([]);
    expect(validateInstrument(instrument())).toEqual([]);
    expect(validateInstrument({
      ...instrument(),
      params: { ...instrument().params, P5: 2, P6: 0 },
    })).toContainEqual(expect.objectContaining({ path: 'params.P5/P6', code: 'shape' }));
    expect(validateInstrument({
      ...instrument(),
      params: { ...instrument().params, P5: 0, P6: 2 },
    })).toContainEqual(expect.objectContaining({ path: 'params.P5/P6', code: 'shape' }));
    expect(validateInstrument({
      ...instrument(),
      params: { ...instrument().params, P5: 1, P6: 2 },
    })).toEqual([]);
    expect(validateMaster({ params: { MP1: 99, MP2: 127 } })).toEqual([]);
    expect(validateList(list('midi'))).toEqual([]);
    expect(validateList(list('arp'))).toEqual([]);
    expect(validateReference({ bank: 'aux', number: 89 }, 'instrument', 'ref')).toEqual([]);
    expect(validateReference({ bank: 'aux', number: 90 }, 'instrument', 'ref')).toHaveLength(1);
    expect(validateReference({ bank: 'main', number: 89 }, 'list', 'ref')).toHaveLength(1);
    const midi = list('midi');
    if (midi.kind !== 'midi') throw new Error('Expected MIDI list');
    expect(validateList({ ...midi, params: { ...midi.params, P2: 99 } }))
      .toContainEqual(expect.objectContaining({ path: 'params.P2' }));
    const arp = list('arp');
    if (arp.kind !== 'arp') throw new Error('Expected arp list');
    expect(validateList({ ...arp, params: { ...arp.params, P2: 0 } }))
      .toContainEqual(expect.objectContaining({ path: 'params.P2', code: 'range' }));
  });
  it('checks bin and memory shapes and duplicate addresses', () => {
    expect(validateBinBank({ number: 3, setups: Array(10).fill(99) })).toEqual([]);
    expect(validateBinBank({ number: 4, setups: [0] })).toHaveLength(3);
    const memory: DeviceMemory = {
      master: { params: { MP1: 0, MP2: 0 } },
      setups: Array.from({ length: 99 }, (_, i) => ({ ...setup(), number: i + 1 })),
      instruments: (['main', 'aux'] as const).flatMap(bank =>
        Array.from({ length: 89 }, (_, i) => ({ ...instrument(), bank, number: i + 1 }))),
      lists: (['main', 'aux'] as const).flatMap(bank =>
        Array.from({ length: 10 }, (_, i) => ({ ...list('midi'), bank, number: i + 90 }))),
      binBanks: Array.from({ length: 3 }, (_, i) => ({ number: i + 1, setups: Array(10).fill(1) })),
    };
    expect(validateDeviceMemory(memory)).toEqual([]);
    expect(validateDeviceMemory({ ...memory, setups: [memory.setups[0], memory.setups[0]] }))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ path: 'setups', code: 'shape' }),
        expect.objectContaining({ path: 'setups.1', code: 'shape' }),
      ]));
  });
});
