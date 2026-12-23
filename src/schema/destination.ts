// Destination numbers are stored verbatim. Logical CC numbers are one lower.
export type DestinationFamily = 'continuous' | 'discrete';
export type Destination = { readonly type: 'off' } |
  { readonly type: 'cc'; readonly number: number } |
  { readonly type: 'special'; readonly number: number };

const specials: Readonly<Record<number, string>> = {
  122: 'Pitch bend', 123: 'Channel pressure', 124: 'Pitch bend up',
  125: 'Pitch bend down', 126: 'Sequencer Start', 127: 'Sequencer Continue', 128: 'Sequencer Stop',
};
const controllers: Readonly<Record<number, string>> = {
  1: 'Modulation', 2: 'Breath', 5: 'Foot controller', 6: 'Portamento time',
  7: 'Data entry', 10: 'Pan', 11: 'Expression', 12: 'Effect control 1',
  13: 'Effect control 2', 64: 'Sustain', 65: 'Portamento', 66: 'Sostenuto', 67: 'Soft pedal',
};

export function decodeDestination(stored: number, family: DestinationFamily): Destination {
  const max = family === 'continuous' ? 125 : 128;
  if (!Number.isInteger(stored) || stored < 0 || stored > max) throw new RangeError('Invalid destination');
  if (stored === 0) return { type: 'off' };
  if (stored <= 121) return { type: 'cc', number: stored - 1 };
  return { type: 'special', number: stored };
}

export function encodeDestination(destination: Destination, family: DestinationFamily): number {
  if (destination.type === 'off') return 0;
  const value = destination.number;
  if (!Number.isInteger(value)) throw new RangeError('Invalid destination');
  if (destination.type === 'cc') {
    if (value < 0 || value > 120) throw new RangeError('Invalid CC destination');
    return value + 1;
  }
  if (value < 122 || value > (family === 'continuous' ? 125 : 128)) {
    throw new RangeError('Invalid special destination');
  }
  return value;
}

export function destinationLabel(stored: number, family: DestinationFamily): string {
  const destination = decodeDestination(stored, family);
  if (destination.type === 'off') return 'Off';
  if (destination.type === 'special') return specials[destination.number];
  const name = controllers[destination.number];
  return 'MIDI CC ' + destination.number + (name ? ' · ' + name : '');
}
