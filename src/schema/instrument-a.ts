import { identity } from './descriptor';
import type { Descriptor, Transform } from './descriptor';
import type { DestinationFamily } from './destination';

export const instrumentIdentity = (min: number, max: number): Transform => identity({ min, max });

export function instrumentField(id: string, label: string, offset: number, transform: Transform,
  reference: string, shift = 0, width = 8, destinationFamily?: DestinationFamily): Descriptor {
  return { kind: 'instrument', id, label, offset, shift, width, transform,
    evidence: { source: 'src', reference }, ...(destinationFamily ? { destinationFamily } : {}) };
}

export function minusOne(max: number): Transform {
  return {
    range: { min: 1, max },
    encode(value) {
      if (!Number.isInteger(value) || value < 1 || value > max) throw new RangeError('Invalid value');
      return value - 1;
    },
    decode(value) {
      if (!Number.isInteger(value) || value < 0 || value >= max) throw new RangeError('Invalid stored value');
      return value + 1;
    },
  };
}

const signedTranspose: Transform = {
  range: { min: -99, max: 99 },
  encode(value) {
    if (!Number.isInteger(value) || value < -99 || value > 99) throw new RangeError('Invalid transpose');
    return value & 255;
  },
  decode(value) {
    const signed = value >= 128 ? value - 256 : value;
    if (!Number.isInteger(value) || value < 0 || value > 255 || signed < -99 || signed > 99) {
      throw new RangeError('Invalid stored transpose');
    }
    return signed;
  },
};

function mode(id: string, label: string, direction: number): Descriptor {
  return { ...instrumentField(id, label, 6, instrumentIdentity(0, 2), '§2.4.11', 7, 1),
    storage: {
      read(record) {
        if (record.length <= direction) throw new RangeError('Record is too short');
        return record[6] & 128 ? ((record[direction] >> 7) + 1) : 0;
      },
      write(record, value) {
        if (record.length <= direction) throw new RangeError('Record is too short');
        record[6] = (record[6] & 127) | (value ? 128 : 0);
        if (value) record[direction] = (record[direction] & 127) | ((value - 1) << 7);
      },
    } };
}

const field = instrumentField;
const raw = instrumentIdentity;

export const INSTRUMENT_A_DESCRIPTORS: readonly Descriptor[] = [
  field('P1', 'MIDI channel', 0, minusOne(16), '§2.4.9', 0, 4),
  field('P2', 'Program number', 1, raw(0, 128), '§2.4.10'),
  field('P3', 'Transpose', 2, signedTranspose, '§2.4.10'),
  field('P4', 'Mono-mode channel count', 0, minusOne(16), '§2.4.9', 4, 4),
  mode('P5', 'Mono/poly mode', 7),
  mode('P6', 'Omni mode', 8),
  field('P7', 'Lower region active', 11, raw(0, 1), '§2.4.12', 7, 1),
  field('P8', 'Middle region active', 10, raw(0, 1), '§2.4.12', 7, 1),
  field('P9', 'Upper region active', 9, raw(0, 1), '§2.4.12', 7, 1),
  field('P10', 'Velocity option', 3, raw(0, 4), '§2.4.13', 4, 3),
  field('P11', 'Poly pressure', 4, raw(0, 1), '§2.4.12', 7, 1),
  field('P12', 'Mono pressure destination', 5, raw(0, 125), '§2.3', 0, 7, 'continuous'),
  field('P13', 'Left wheel mode', 3, raw(0, 3), '§2.4.13', 0, 2),
  // P14/P16 use seven destination bits; their bytes' high bits carry mode state.
  field('P14', 'Left wheel primary destination', 6, raw(0, 125), '§2.3', 0, 7, 'continuous'),
  field('P15', 'Right wheel mode', 3, raw(0, 3), '§2.4.13', 2, 2),
  field('P16', 'Right wheel primary destination', 7, raw(0, 125), '§2.3', 0, 7, 'continuous'),
  field('P17', 'Slider A destination', 10, raw(0, 125), '§2.3', 0, 7, 'continuous'),
  field('P18', 'Slider B destination', 11, raw(0, 125), '§2.3', 0, 7, 'continuous'),
  field('P19', 'Control pedal 1 destination', 12, raw(0, 125), '§2.3', 0, 7, 'continuous'),
  field('P20', 'Control pedal 2 destination', 13, raw(0, 125), '§2.3', 0, 7, 'continuous'),
];
