import { contains, identity } from './descriptor';
import type { Descriptor, Transform } from './descriptor';

function offset(min: number, max: number, delta: number): Transform {
  const range = { min, max };
  return {
    range,
    encode(value) {
      if (!contains(range, value)) throw new RangeError('Invalid panel value');
      return value - delta;
    },
    decode(value) {
      if (!contains(range, value + delta)) throw new RangeError('Invalid stored value');
      return value + delta;
    },
  };
}

const tempoRange = { min: 1, max: 14, intervals: [{ min: 40, max: 999 }] };
export const tempo: Transform = {
  range: tempoRange,
  encode(value) {
    if (!contains(tempoRange, value)) throw new RangeError('Invalid tempo entry');
    if (value <= 14) return value - 1;
    const [base, code, step] = value < 100 ? [40, 20, 1] :
      value < 250 ? [100, 80, 2] : value < 500 ? [250, 155, 5] : [500, 205, 10];
    return code + Math.floor((value - base + Math.floor(step / 2)) / step);
  },
  decode(code) {
    if (!Number.isInteger(code) || code < 0 || code > 255 || (code >= 14 && code < 20))
      throw new RangeError('Reserved or invalid tempo code');
    if (code < 14) return code + 1;
    if (code <= 80) return 40 + code - 20;
    if (code <= 155) return 100 + (code - 80) * 2;
    if (code <= 205) return 250 + (code - 155) * 5;
    return code === 255 ? 999 : 500 + (code - 205) * 10;
  },
};

function field(id: string, label: string, offset: number, shift: number, width: number,
  transform: Transform, reference: string, labels?: readonly string[], first = 0): Descriptor {
  return {
    kind: 'setup', id, label, offset, shift, width, transform,
    evidence: { source: 'src', reference: '2989d47 §' + reference },
    ...(labels ? { labels: Object.fromEntries(labels.map((s, i) => [i + first, s])) } : {}),
  };
}

const raw = (min: number, max: number) => identity({ min, max });

export const SETUP_DESCRIPTORS: readonly Descriptor[] = [
  field('P1', 'Left split point', 8, 0, 8, offset(21, 108, 21), '2.4.2'),
  field('P2', 'Right split point', 9, 0, 8, offset(21, 108, 21), '2.4.2'),
  field('P10', 'Attack velocity slider', 10, 4, 4, raw(0, 10), '2.4.3'),
  field('P11', 'Release velocity slider', 10, 0, 4, raw(0, 10), '2.4.3'),
  field('P12', 'Touch slider', 11, 4, 4, raw(0, 10), '2.4.3'),
  field('P13', 'Pressure sensitivity slider', 11, 0, 4, raw(0, 10), '2.4.3'),
  field('P14', 'Retrigger threshold slider', 12, 0, 4, raw(0, 10), '2.4.3'),
  field('P20', 'Arpeggiator region', 14, 0, 3, raw(0, 7), '2.2.1',
    ['Entire keyboard off', 'Lower off', 'Middle off', 'Upper off',
      'Lower on', 'Middle on', 'Upper on', 'Entire keyboard on']),
  field('P21', 'Latch control source', 14, 6, 2, offset(1, 4, 1), '2.2.2',
    ['Right pedal', 'Left pedal', 'Button 3', 'Button 4'], 1),
  field('P22', 'Latch mode', 14, 3, 3, raw(0, 4), '2.2.3',
    ['Off', 'Latch with overplay', 'Latch with arpeggiation', 'Latch and add', 'Automatic']),
  field('P23', 'Play order', 13, 4, 3, raw(0, 7), '2.4.4',
    ['As played', 'Up', 'Down', 'Up-down without repeated ends', 'Up-down with repeated ends',
      'Random A', 'Random B', 'Random C']),
  field('P24', 'Glissando', 13, 7, 1, raw(0, 1), '2.4.4', ['Off', 'On']),
  { ...field('P25', 'Note shift', 12, 7, 1, raw(-12, 12), '2.4.5'),
    magnitude: { offset: 13, shift: 0, width: 4 } },
  field('P26', 'Tempo source or rate', 15, 0, 8, tempo, '2.1',
    ['Slider A', 'Slider B', 'Control pedal 1', 'Control pedal 2',
      '96 cpb', '48 cpb', '24 cpb (1/4 notes)', '12 cpb (1/8 notes)', '8 cpb (1/8 triplets)',
      '6 cpb (1/16 notes)', '4 cpb (1/16 triplets)', '3 cpb (1/32 notes)', '2 cpb (1/32 triplets)',
      '1 cpb (MIDI click sync)'], 1),
  field('P27', 'Note duration', 16, 0, 5, raw(0, 19), '2.4.6',
    ['Mono pressure', '1/12 beat', '1/8 beat', '1/6 beat', '1/4 beat', '1/3 beat',
      '1/2 beat', '1 beat', '2 beats', '4 beats', '50 ms', '75 ms', '100 ms', '150 ms',
      '200 ms', '300 ms', '500 ms', '750 ms', '1 s', '2 s']),
  field('P28', 'Velocity source', 16, 5, 3, raw(0, 7), '2.4.6',
    ['Fixed', 'As played when latched', 'Most recently latched', 'Mono pressure',
      'Slider A', 'Slider B', 'Control pedal 1', 'Control pedal 2']),
  field('P29', 'Shift limit', 17, 0, 7, raw(1, 88), '2.4.7'),
  field('P30', 'Limit option', 12, 4, 3, offset(1, 7, 1), '2.2.4',
    ['Stop', 'Reset to zero', 'Unipolar bounce', 'Bipolar bounce',
      'Floating reset', 'Floating unipolar bounce', 'Floating bipolar bounce'], 1),
];
