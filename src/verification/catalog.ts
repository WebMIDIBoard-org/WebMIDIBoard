// Source-derived storage probes. See docs/memory-layout.md §§1.2, 1.5,
// 2.1 and 2.4. These do not establish panel or editor codec behavior.
export type Group = 'setup' | 'instrument' | 'list' | 'arp';
export interface Probe {
  id: string;
  group: Group | 'master';
  name: string;
  samples: readonly number[];
  apply?: (record: Uint8Array, value: number) => void;
  unavailable?: string;
}

function samples(min: number, max: number): number[] {
  return [...new Set([min, Math.floor((min + max) / 2), max])];
}
function bits(offset: number, shift: number, width: number, bias = 0) {
  return (record: Uint8Array, value: number): void => {
    const mask = ((1 << width) - 1) << shift;
    record[offset] = (record[offset] & ~mask) | (((value - bias) << shift) & mask);
  };
}
function byte(offset: number) {
  return (record: Uint8Array, value: number): void => { record[offset] = value & 255; };
}
function probe(group: Group, id: string, name: string, min: number, max: number,
  apply: NonNullable<Probe['apply']>): Probe {
  return { group, id, name, samples: samples(min, max), apply };
}

// The displayed tempo has a reserved gap and rounded segments.
export function encodeTempo(value: number): number {
  if (!Number.isInteger(value)) throw new RangeError('Invalid tempo');
  if (value >= 1 && value <= 14) return value - 1;
  if (value < 40 || value > 999) throw new RangeError('Invalid tempo');
  const index = value >= 500 ? 3 : value >= 250 ? 2 : value >= 100 ? 1 : 0;
  const bases = [40, 100, 250, 500], codes = [20, 80, 155, 205], steps = [1, 2, 5, 10];
  return codes[index] + Math.floor((value - bases[index] + steps[index] / 2) / steps[index]);
}

function setupProbes(): Probe[] {
  const p = (id: number, name: string, min: number, max: number, apply: NonNullable<Probe['apply']>) =>
    probe('setup', 'P' + id, name, min, max, apply);
  const result: Probe[] = [
    p(1, 'Left split', 21, 108, (r, v) => { r[8] = v - 21; r[9] = Math.max(r[9], r[8]); }),
    p(2, 'Right split', 21, 108, (r, v) => { r[9] = v - 21; r[8] = Math.min(r[8], r[9]); }),
    p(10, 'Attack slider', 0, 10, bits(10, 4, 4)),
    p(11, 'Release slider', 0, 10, bits(10, 0, 4)),
    p(12, 'Touch slider', 0, 10, bits(11, 4, 4)),
    p(13, 'Pressure slider', 0, 10, bits(11, 0, 4)),
    p(14, 'Retrigger', 0, 10, bits(12, 0, 4)),
    p(20, 'Arpeggiator region', 0, 7, bits(14, 0, 3)),
    p(21, 'Latch source', 1, 4, bits(14, 6, 2, 1)),
    p(22, 'Latch mode', 0, 4, bits(14, 3, 3)),
    p(23, 'Play order', 0, 7, bits(13, 4, 3)),
    p(24, 'Glissando', 0, 1, bits(13, 7, 1)),
    p(25, 'Note shift', -12, 12, (r, v) => {
      r[12] = (r[12] & 0x7f) | (v < 0 ? 0x80 : 0);
      r[13] = (r[13] & 0xf0) | Math.abs(v);
    }),
    { id: 'P26', group: 'setup', name: 'Tempo', samples: [1, 14, 40, 60, 100, 101, 150, 250, 255, 400, 500, 510, 800, 990, 999],
      apply: (r, v) => { r[15] = encodeTempo(v); } },
    p(27, 'Note duration', 0, 19, bits(16, 0, 5)),
    p(28, 'Velocity source', 0, 7, bits(16, 5, 3)),
    p(29, 'Shift limit', 1, 88, bits(17, 0, 7)),
    p(30, 'Limit option', 1, 7, bits(12, 4, 3, 1)),
  ];
  // Item references are positional. Keep a valid unique instrument in each
  // populated slot while probing the byte representation.
  for (let i = 0; i < 8; i++) {
    result.push({ id: 'item' + (i + 1), group: 'setup', name: 'Item reference slot ' + (i + 1),
      samples: [1, 129], apply: (r, v) => {
        for (let j = 0; j < 8; j++) r[j] = j === i ? v : j + 2;
      } });
  }
  return result;
}

function instrumentProbes(): Probe[] {
  const p = (id: number, name: string, min: number, max: number, apply: NonNullable<Probe['apply']>) =>
    probe('instrument', 'P' + id, name, min, max, apply);
  const mode = (direction: number) => (r: Uint8Array, v: number): void => {
    r[6] = (r[6] & 0x7f) | (v ? 0x80 : 0);
    if (v) r[direction] = (r[direction] & 0x7f) | (v === 2 ? 0x80 : 0);
  };
  const result: Probe[] = [
    p(1, 'MIDI channel', 1, 16, bits(0, 0, 4, 1)),
    p(2, 'Program', 0, 128, byte(1)),
    p(3, 'Transpose', -99, 99, byte(2)),
    p(4, 'Mono channel count', 1, 16, bits(0, 4, 4, 1)),
    p(5, 'Mono/poly mode', 0, 2, mode(7)),
    p(6, 'Omni mode', 0, 2, mode(8)),
    p(7, 'Lower region', 0, 1, bits(11, 7, 1)),
    p(8, 'Middle region', 0, 1, bits(10, 7, 1)),
    p(9, 'Upper region', 0, 1, bits(9, 7, 1)),
    p(10, 'Velocity option', 0, 4, bits(3, 4, 3)),
    p(11, 'Poly pressure', 0, 1, bits(4, 7, 1)),
    p(12, 'Mono pressure destination', 0, 125, bits(5, 0, 7)),
    p(13, 'Left wheel mode', 0, 3, bits(3, 0, 2)),
    p(14, 'Left wheel destination', 0, 125, bits(6, 0, 7)),
    p(15, 'Right wheel mode', 0, 3, bits(3, 2, 2)),
    p(16, 'Right wheel destination', 0, 125, bits(7, 0, 7)),
    p(17, 'Slider A destination', 0, 125, bits(10, 0, 7)),
    p(18, 'Slider B destination', 0, 125, bits(11, 0, 7)),
    p(19, 'Control pedal 1 destination', 0, 125, bits(12, 0, 7)),
    p(20, 'Control pedal 2 destination', 0, 125, bits(13, 0, 7)),
  ];
  for (let i = 0; i < 4; i++) {
    const n = 21 + i * 4, name = 'Button ' + (i + 1);
    result.push(
      p(n, name + ' mode', 0, 1, bits(18 + i, 7, 1)),
      p(n + 1, name + ' destination', 0, 128, (r, v) => {
        r[14 + i] = v;
        if (v >= 126) { r[22 + i] = 0; r[18 + i] &= 0x80; }
      }),
      p(n + 2, name + ' on value', 0, 127, (r, v) => {
        if (r[14 + i] >= 126) r[14 + i] = 1;
        r[22 + i] = v;
      }),
      p(n + 3, name + ' off value', 0, 127, (r, v) => {
        if (r[14 + i] >= 126) r[14 + i] = 1;
        r[18 + i] = (r[18 + i] & 0x80) | v;
      }),
    );
  }
  result.push(
    p(37, 'Right pedal destination', 0, 128, (r, v) => { r[29] = v; if (v >= 126) { r[30] &= 0x80; r[31] &= 0x80; } }),
    p(38, 'Right pedal on', 0, 127, (r, v) => { if (r[29] >= 126) r[29] = 1; bits(31, 0, 7)(r, v); }),
    p(39, 'Right pedal off', 0, 127, (r, v) => { if (r[29] >= 126) r[29] = 1; bits(30, 0, 7)(r, v); }),
    p(40, 'Left pedal destination', 0, 128, (r, v) => { r[26] = v; if (v >= 126) { r[27] &= 0x80; r[28] &= 0x80; } }),
    p(41, 'Left pedal on', 0, 127, (r, v) => { if (r[26] >= 126) r[26] = 1; bits(28, 0, 7)(r, v); }),
    p(42, 'Left pedal off', 0, 127, (r, v) => { if (r[26] >= 126) r[26] = 1; bits(27, 0, 7)(r, v); }),
    p(43, 'Left wheel secondary destination', 0, 125, bits(8, 0, 7)),
    p(44, 'Right wheel secondary destination', 0, 125, bits(9, 0, 7)),
    p(45, 'Velocity map', 1, 4, (r, v) => {
      bits(27, 7, 1)(r, (v - 1) >> 1); bits(28, 7, 1)(r, (v - 1) & 1);
    }),
    p(46, 'Pressure map', 1, 2, (r, v) => {
      bits(30, 7, 1)(r, 0); bits(31, 7, 1)(r, v - 1);
    }),
    p(47, 'Fixed velocity', 1, 127, bits(4, 0, 7)),
    p(48, 'All notes off', 0, 1, bits(5, 7, 1)),
  );
  return result;
}

function listProbes(): Probe[] {
  const result = [
    probe('list', 'P1', 'Byte count', 0, 28, byte(0)),
    probe('list', 'P2', 'Channel modifier', 0, 16, byte(1)),
  ];
  for (let i = 0; i < 28; i++) result.push(probe('list', 'P' + (i + 3), 'Message byte ' + (i + 1), 0, 255, byte(i + 2)));
  return result;
}
function arpProbes(): Probe[] {
  const arp = (id: string, name: string, min: number, max: number, apply: NonNullable<Probe['apply']>) =>
    probe('arp', id, name, min, max, (r, v) => { r[1] = 99; apply(r, v); });
  const result: Probe[] = [
    arp('P1', 'Note count', 0, 16, byte(0)),
    { id: 'P2', group: 'arp', name: 'Format marker', samples: [99], unavailable: 'Fixed format marker, set for all arpeggiator probes.' },
  ];
  for (let i = 0; i < 16; i++) result.push(arp('P' + (i + 3), 'Note ' + (i + 1), 21, 108, byte(i + 2)));
  result.push(arp('P19', 'Most recent velocity', 0, 255, byte(18)));
  for (let i = 0; i < 8; i++) {
    result.push(arp('P' + (i + 20) + '.high', 'Velocity pair ' + (i + 1) + ' high nibble', 0, 15, bits(19 + i, 4, 4)));
    result.push(arp('P' + (i + 20) + '.low', 'Velocity pair ' + (i + 1) + ' low nibble', 0, 15, bits(19 + i, 0, 4)));
  }
  return result;
}

export const PROBES: readonly Probe[] = [
  ...setupProbes(), ...instrumentProbes(), ...listProbes(), ...arpProbes(),
  ...['MP1 Receive Program Change mapping', 'MP2 SysEx unit ID'].map((name, i): Probe => ({
    id: 'MP' + (i + 1), group: 'master', name, samples: [],
    unavailable: i === 0 ? 'Global setting has no scratch slot.' : 'Changing the unit ID can interrupt communication.',
  })),
];
