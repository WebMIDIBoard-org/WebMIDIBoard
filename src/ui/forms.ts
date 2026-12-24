import { contains } from '../schema/descriptor';
import type { Descriptor } from '../schema/descriptor';
import { decodeDestination, encodeDestination } from '../schema/destination';
import type { Destination, DestinationFamily } from '../schema/destination';

export interface FormControlDescriptor {
  readonly id: string;
  readonly label: string;
  readonly kind: 'number' | 'select';
  readonly min?: number;
  readonly max?: number;
  readonly options: readonly { readonly value: number; readonly label: string }[];
  readonly readOnly: boolean;
  readonly destinationFamily?: DestinationFamily;
}

export interface InlineValidation {
  readonly valid: boolean;
  readonly message: string | null;
}

export interface InlineErrorDisplay {
  readonly id: string;
  readonly text: string;
  readonly role: 'alert';
}

export function destinationFamilyForDescriptor(descriptor: Descriptor): DestinationFamily | undefined {
  if (!descriptor.label.toLowerCase().includes('destination')) return undefined;
  const discrete = /button|pedal/i.test(descriptor.label);
  return discrete ? 'discrete' : 'continuous';
}

export function descriptorToControl(descriptor: Descriptor): FormControlDescriptor {
  const range = descriptor.transform.range;
  const labels = descriptor.labels;
  const destinationFamily = destinationFamilyForDescriptor(descriptor);
  const options = labels
    ? Object.entries(labels).map(([value, label]) => ({ value: Number(value), label }))
    : destinationFamily
      ? destinationOptions(destinationFamily)
      : undefined;
  return {
    id: descriptor.id,
    label: descriptor.label,
    kind: options ? 'select' : 'number',
    ...(options ? {} : { min: range.min, max: range.max }),
    options: options ?? [],
    readOnly: descriptor.readOnly === true,
    ...(destinationFamily ? { destinationFamily } : {}),
  };
}

function destinationOptions(family: DestinationFamily): readonly { readonly value: number; readonly label: string }[] {
  const max = family === 'continuous' ? 125 : 128;
  const options: { readonly value: number; readonly label: string }[] = [{ value: 0, label: 'Off' }];
  for (let stored = 1; stored <= max; stored++) {
    const destination = decodeDestination(stored, family);
    options.push({
      value: destination.type === 'off' ? 0 :
        destination.type === 'cc' ? destination.number :
          destination.number,
      label: destinationLabelText(destination),
    });
  }
  return options.filter((option, index, all) => all.findIndex(item => item.value === option.value) === index);
}

function destinationLabelText(destination: Destination): string {
  if (destination.type === 'off') return 'Off';
  if (destination.type === 'special') {
    const names: Readonly<Record<number, string>> = {
      122: 'Pitch bend', 123: 'Channel pressure', 124: 'Pitch bend up',
      125: 'Pitch bend down', 126: 'Sequencer Start',
      127: 'Sequencer Continue', 128: 'Sequencer Stop',
    };
    return names[destination.number] ?? `Special ${destination.number}`;
  }
  const names: Readonly<Record<number, string>> = {
    1: 'Modulation', 2: 'Breath', 5: 'Foot controller', 6: 'Portamento time',
    7: 'Data entry', 10: 'Pan', 11: 'Expression', 64: 'Sustain',
    65: 'Portamento', 66: 'Sostenuto', 67: 'Soft pedal',
  };
  return `MIDI CC ${destination.number}${names[destination.number] ? ' · ' + names[destination.number] : ''}`;
}

export function logicalDestinationLabel(stored: number, family: DestinationFamily): string {
  return destinationLabelText(decodeDestination(stored, family));
}

export function logicalDestinationFromStored(stored: number, family: DestinationFamily): Destination {
  return decodeDestination(stored, family);
}

export function logicalDestinationToStored(destination: Destination, family: DestinationFamily): number {
  return encodeDestination(destination, family);
}

export function validateControlValue(descriptor: Descriptor, panelValue: number): InlineValidation {
  if (!Number.isInteger(panelValue)) return { valid: false, message: `${descriptor.label} must be a whole number` };
  if (!contains(descriptor.transform.range, panelValue)) {
    const { min, max, extras, intervals } = descriptor.transform.range;
    const bounds = intervals?.length
      ? `${min}–${max} with additional ranges`
      : `${min}–${max}${extras?.length ? ` or ${extras.join(', ')}` : ''}`;
    return { valid: false, message: `${descriptor.label} must be ${bounds}` };
  }
  try {
    descriptor.transform.encode(panelValue);
  } catch (error) {
    return { valid: false, message: error instanceof Error ? error.message : `${descriptor.label} is invalid` };
  }
  return { valid: true, message: null };
}

export function formErrorDisplay(id: string, validation: InlineValidation): InlineErrorDisplay | null {
  if (validation.valid) return null;
  return { id: `${id}-error`, text: validation.message ?? `${id} is invalid`, role: 'alert' };
}
