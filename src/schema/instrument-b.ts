import type { Descriptor } from './descriptor';
import { INSTRUMENT_A_DESCRIPTORS, instrumentField, instrumentIdentity, minusOne } from './instrument-a';

const field = instrumentField;
const raw = instrumentIdentity;

function splitMap(id: string, label: string, off: number, on: number, max: number): Descriptor {
  return { ...field(id, label, off, minusOne(max), '§2.4.15', 7, 1),
    storage: {
      read(record) {
        if (record.length <= on) throw new RangeError('Record is too short');
        return ((record[off] >> 7) << 1) | (record[on] >> 7);
      },
      write(record, value) {
        if (record.length <= on) throw new RangeError('Record is too short');
        record[off] = (record[off] & 127) | ((value >> 1) << 7);
        record[on] = (record[on] & 127) | ((value & 1) << 7);
      },
    } };
}

export const INSTRUMENT_B_DESCRIPTORS: readonly Descriptor[] = [
  ...Array.from({ length: 4 }, (_, i) => {
    const id = 21 + i * 4;
    const name = 'Button ' + (i + 1);
    return [
      field('P' + id, name + ' mode', 18 + i, raw(0, 1), '§2.4.14', 7, 1),
      field('P' + (id + 1), name + ' destination', 14 + i, raw(0, 128), '§2.4.14', 0, 8, 'discrete'),
      field('P' + (id + 2), name + ' on value', 22 + i, raw(0, 127), '§2.4.14', 0, 7),
      field('P' + (id + 3), name + ' off value', 18 + i, raw(0, 127), '§2.4.14', 0, 7),
    ];
  }).flat(),
  field('P37', 'Right pedal destination', 29, raw(0, 128), '§2.4.14', 0, 8, 'discrete'),
  field('P38', 'Right pedal on value', 31, raw(0, 127), '§2.4.14', 0, 7),
  field('P39', 'Right pedal off value', 30, raw(0, 127), '§2.4.14', 0, 7),
  field('P40', 'Left pedal destination', 26, raw(0, 128), '§2.4.14', 0, 8, 'discrete'),
  field('P41', 'Left pedal on value', 28, raw(0, 127), '§2.4.14', 0, 7),
  field('P42', 'Left pedal off value', 27, raw(0, 127), '§2.4.14', 0, 7),
  field('P43', 'Left wheel secondary destination', 8, raw(0, 125), '§2.3', 0, 7, 'continuous'),
  field('P44', 'Right wheel secondary destination', 9, raw(0, 125), '§2.3', 0, 7, 'continuous'),
  splitMap('P45', 'Velocity map', 27, 28, 4),
  splitMap('P46', 'Pressure map', 30, 31, 2),
  field('P47', 'Fixed velocity', 4, raw(1, 127), '§2.4.15', 0, 7),
  field('P48', 'All Notes Off on all keys up', 5, raw(0, 1), '§2.4.15', 7, 1),
];

export const INSTRUMENT_DESCRIPTORS: readonly Descriptor[] = [
  ...INSTRUMENT_A_DESCRIPTORS, ...INSTRUMENT_B_DESCRIPTORS,
];
