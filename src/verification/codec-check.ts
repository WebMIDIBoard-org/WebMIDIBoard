import {
  decodeInstrument,
  decodeList,
  encodeInstrument,
  encodeList,
} from '../codec/instrument-lists';
import {
  decodeSetup,
  encodeSetup,
} from '../codec/setup-master';
import type { Instrument, Setup, SetupSlots, StoredList } from '../model/models';
import type { Group, Probe } from './catalog';

function setValue(params: Record<string, number>, id: string, value: number): void {
  params[id] = value;
}

function setupProbe(record: Uint8Array, probe: Probe, sample: number): Uint8Array {
  const setup = decodeSetup(record);
  const params: Record<string, number> = { ...setup.params };
  let items: SetupSlots = setup.items;

  if (probe.id.startsWith('item')) {
    const slot = Number(probe.id.slice(4)) - 1;
    const makeItem = (index: number): SetupSlots[number] => {
      const value = index === slot ? sample : index + 2;
      const bank = value & 0x80 ? 'aux' : 'main';
      const number = value & 0x7f;
      return {
        bank,
        number,
        kind: number < 90 ? 'instrument' : 'list',
      } as const;
    };
    items = [
      makeItem(0), makeItem(1), makeItem(2), makeItem(3),
      makeItem(4), makeItem(5), makeItem(6), makeItem(7),
    ];
  } else {
    setValue(params, probe.id, sample);
    if (probe.id === 'P1') params.P2 = Math.max(params.P2, sample);
    if (probe.id === 'P2') params.P1 = Math.min(params.P1, sample);
  }

  return encodeSetup({ ...setup, items, params: params as Setup['params'] }, record);
}

function instrumentProbe(record: Uint8Array, probe: Probe, sample: number): Uint8Array {
  const instrument = decodeInstrument(record);
  const params: Record<string, number> = { ...instrument.params };
  const id = Number(probe.id.slice(1));

  setValue(params, probe.id, sample);
  if (id === 5 || id === 6) {
    const peer = id === 5 ? 'P6' : 'P5';
    const peerByte = id === 5 ? 8 : 7;
    if (sample === 0) params[peer] = 0;
    else if (params[peer] === 0) params[peer] = (record[peerByte] & 0x80) === 0 ? 1 : 2;
  }

  if (id >= 22 && id <= 34 && (id - 22) % 4 === 0 && sample >= 126) {
    const button = (id - 22) / 4;
    params[`P${23 + button * 4}`] = 0;
    params[`P${24 + button * 4}`] = 0;
  }
  if (id >= 23 && id <= 36 && (id - 23) % 4 <= 1) {
    const button = Math.floor((id - 23) / 4);
    if (params[`P${22 + button * 4}`] >= 126) params[`P${22 + button * 4}`] = 1;
  }
  if ((id === 37 || id === 40) && sample >= 126) {
    const firstValue = id === 37 ? 38 : 41;
    params[`P${firstValue}`] = 0;
    params[`P${firstValue + 1}`] = 0;
  }
  if ((id === 38 || id === 39) && params.P37 >= 126) params.P37 = 1;
  if ((id === 41 || id === 42) && params.P40 >= 126) params.P40 = 1;

  return encodeInstrument(
    { ...instrument, params: params as Instrument['params'] },
    record,
  );
}

function listProbe(record: Uint8Array, probe: Probe, sample: number): Uint8Array {
  const list = decodeList(record);
  const params: Record<string, number> = { ...list.params };
  setValue(params, probe.id, sample);
  return encodeList({ ...list, params } as StoredList, record);
}

/** Encode a model-level probe edit for comparison with the independent catalog bytes. */
export function encodeProbeModel(
  group: Group,
  probe: Probe,
  sample: number,
  record: Uint8Array,
): Uint8Array {
  switch (group) {
    case 'setup':
      return setupProbe(record, probe, sample);
    case 'instrument':
      return instrumentProbe(record, probe, sample);
    case 'list':
    case 'arp':
      return listProbe(record, probe, sample);
  }
}
