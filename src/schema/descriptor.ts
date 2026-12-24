import type { DestinationFamily } from './destination';

// Pure parameter descriptions. Offsets are relative to the start of a record.
export type RecordKind = 'setup' | 'instrument' | 'master' | 'list' | 'arp';
export type Evidence = { readonly source: 'src' | 'doc' | 'hw'; readonly reference: string };
export interface ValueRange {
  readonly min: number;
  readonly max: number;
  readonly extras?: readonly number[];
  readonly intervals?: readonly { readonly min: number; readonly max: number }[];
}
export interface Transform {
  readonly range: ValueRange;
  /** Convert a panel value to the integer stored in the field. */
  readonly encode: (panel: number) => number;
  /** Convert the integer stored in the field to a panel value. */
  readonly decode: (stored: number) => number;
}
export interface Descriptor {
  readonly kind: RecordKind;
  readonly id: string;
  readonly label: string;
  readonly offset: number;
  readonly shift: number;
  readonly width: number;
  readonly transform: Transform;
  readonly evidence: Evidence;
  readonly destinationFamily?: DestinationFamily;
  readonly readOnly?: boolean;
  readonly labels?: Readonly<Record<number, string>>;
  /** A sign bit at offset/shift and a magnitude in a separate field. */
  readonly magnitude?: { readonly offset: number; readonly shift: number; readonly width: number };
  /** Optional storage access for parameters split across record bytes. */
  readonly storage?: {
    readonly read: (record: Uint8Array) => number;
    readonly write: (record: Uint8Array, stored: number) => void;
  };
}

export function contains(range: ValueRange, value: number): boolean {
  return Number.isInteger(value) && ((value >= range.min && value <= range.max) ||
    (range.extras?.includes(value) ?? false) ||
    (range.intervals?.some(r => value >= r.min && value <= r.max) ?? false));
}

function requireValue(range: ValueRange, value: number): number {
  if (!contains(range, value)) throw new RangeError('Value outside range: ' + value);
  return value;
}

export function identity(range: ValueRange): Transform {
  return {
    range,
    encode: value => requireValue(range, value),
    decode: value => requireValue(range, value),
  };
}

// The panel accepts intermediate entries and displays 99 after normalization.
export const channelOr99: Transform = {
  range: { min: 0, max: 16, extras: [99] },
  encode(value) {
    if (!Number.isInteger(value) || value < 0 || value > 99) throw new RangeError('Invalid channel entry');
    return value > 16 ? 99 : value;
  },
  decode: value => requireValue({ min: 0, max: 16, extras: [99] }, value),
};

export function findDescriptor(descriptors: readonly Descriptor[], id: string): Descriptor {
  const descriptor = descriptors.find(d => d.id === id);
  if (!descriptor) throw new RangeError('Unknown parameter: ' + id);
  return descriptor;
}

export function readValue(record: Uint8Array, descriptor: Descriptor): number {
  const { offset, shift, width, transform } = descriptor;
  if (offset >= record.length) throw new RangeError('Record is too short');
  if (descriptor.magnitude) {
    const m = descriptor.magnitude;
    if (m.offset >= record.length) throw new RangeError('Record is too short');
    const value = (record[m.offset] >> m.shift) & ((1 << m.width) - 1);
    return transform.decode((record[offset] & (1 << shift)) ? -value : value);
  }
  if (descriptor.storage) return transform.decode(descriptor.storage.read(record));
  return transform.decode((record[offset] >> shift) & ((1 << width) - 1));
}

export function writeValue(record: Uint8Array, descriptor: Descriptor, panel: number): void {
  const { offset, shift, width, transform, readOnly } = descriptor;
  if (readOnly) throw new RangeError('Parameter is read-only: ' + descriptor.id);
  if (offset >= record.length) throw new RangeError('Record is too short');
  const stored = transform.encode(panel);
  if (descriptor.magnitude) {
    const m = descriptor.magnitude;
    const max = (1 << m.width) - 1;
    if (m.offset >= record.length || !Number.isInteger(stored) || Math.abs(stored) > max)
      throw new RangeError('Stored value does not fit');
    const negative = stored < 0 || Object.is(stored, -0);
    record[offset] = (record[offset] & ~(1 << shift)) | (negative ? 1 << shift : 0);
    record[m.offset] = (record[m.offset] & ~(max << m.shift)) | (Math.abs(stored) << m.shift);
    return;
  }
  if (descriptor.storage) {
    descriptor.storage.write(record, stored);
    return;
  }
  const max = (1 << width) - 1;
  if (!Number.isInteger(stored) || stored < 0 || stored > max) throw new RangeError('Stored value does not fit');
  const mask = max << shift;
  record[offset] = (record[offset] & ~mask) | (stored << shift);
}
