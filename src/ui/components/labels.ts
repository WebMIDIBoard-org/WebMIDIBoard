// UI wording for stored values that the schema leaves unlabelled
// (docs/editing-capabilities.md §4.2). Index = stored panel value.
type Labels = Readonly<Record<number, string>>;
const list = (...items: string[]): Labels => Object.fromEntries(items.map((s, i) => [i, s]));
const offOn = list('Off', 'On');
const buttonMode = list('Momentary', 'Toggle');
const wheelMode = list('Centred, normal', 'Centred, reversed', 'Single destination from centre', 'Dual destination');

export const INSTRUMENT_LABELS: Readonly<Record<string, Labels>> = {
  P5: list('Do not send', 'Mono', 'Poly'),
  P6: list('Do not send', 'Omni off', 'Omni on'),
  P7: offOn, P8: offOn, P9: offOn, P11: offOn, P48: offOn,
  P10: list('Fixed velocity', 'Attack and release velocity', 'Attack velocity only',
    'Reversed curve, with release', 'Reversed curve, silent release'),
  P13: wheelMode, P15: wheelMode,
  P21: buttonMode, P25: buttonMode, P29: buttonMode, P33: buttonMode,
  P45: { 1: 'Linear', 2: 'Low emphasis', 3: 'Double curve', 4: 'Rescaled (DX7 style)' },
  P46: { 1: 'Normal', 2: 'Firmer touch' },
};

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (midi: number): string => `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
