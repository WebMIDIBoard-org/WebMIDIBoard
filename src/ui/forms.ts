import { contains } from '../schema/descriptor';
import type { Descriptor } from '../schema/descriptor';
import { decodeDestination, destinationLabel, encodeDestination } from '../schema/destination';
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
  return descriptor.destinationFamily;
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
  return Array.from({ length: max + 1 }, (_, stored) => ({
    value: stored,
    label: destinationLabel(stored, family),
  }));
}

export function logicalDestinationLabel(stored: number, family: DestinationFamily): string {
  return destinationLabel(stored, family);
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
