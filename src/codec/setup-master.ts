import { readValue, writeValue } from '../schema/descriptor';
import { SETUP_DESCRIPTORS } from '../schema/setup';
import { MASTER_DESCRIPTORS } from '../schema/master-list';
import type { Master, Setup, SetupItem, SetupSlots } from '../model/models';
import { validateSetup } from '../model/models';
import { validateSetupRelations } from '../validation/cross-field';

export const SETUP_RECORD_LENGTH = 18;
export const MASTER_RECORD_LENGTH = 2;

function requireLength(record: Uint8Array, length: number, label: string): void {
  if (record.length !== length)
    throw new RangeError(`${label} record must be exactly ${length} bytes`);
}

function decodeItems(record: Uint8Array): SetupSlots {
  return Array.from(record.subarray(0, 8), (raw, index) => {
    if (raw === 0) return null;
    const bank = raw & 0x80 ? 'aux' : 'main';
    const number = raw & 0x7f;
    if ((bank === 'main' && (number < 1 || number > 99)) ||
        (bank === 'aux' && (number < 1 || number > 99)))
      throw new RangeError(`Invalid Setup item at slot ${index}`);
    return {
      bank,
      number,
      kind: number < 90 ? 'instrument' : 'list',
    } as SetupItem;
  }) as unknown as SetupSlots;
}

function encodeItems(record: Uint8Array, items: SetupSlots): void {
  if (items.length !== 8)
    throw new RangeError('Setup item list must contain exactly eight slots');
  for (let i = 0; i < 8; i++) {
    const item = items[i];
    if (!item) {
      record[i] = 0;
      continue;
    }
    if (item.bank !== 'main' && item.bank !== 'aux')
      throw new RangeError(`Invalid bank at Setup item slot ${i}`);
    const max = item.kind === 'instrument' ? 89 : 99;
    const min = item.kind === 'instrument' ? 1 : 90;
    if (!Number.isInteger(item.number) || item.number < min || item.number > max)
      throw new RangeError(`Invalid item number at Setup item slot ${i}`);
    record[i] = (item.bank === 'aux' ? 0x80 : 0) | item.number;
  }
}

export function decodeSetup(record: Uint8Array, number = 1): Setup {
  requireLength(record, SETUP_RECORD_LENGTH, 'Setup');
  if (!Number.isInteger(number) || number < 1 || number > 99)
    throw new RangeError('Invalid Setup number');
  const params: Record<string, number> = {};
  for (const descriptor of SETUP_DESCRIPTORS)
    params[descriptor.id] = readValue(record, descriptor);
  return {
    number,
    items: decodeItems(record),
    params: params as Setup['params'],
  };
}

export function encodeSetup(setup: Setup, original?: Uint8Array): Uint8Array;
export function encodeSetup(original: Uint8Array, setup: Setup): Uint8Array;
export function encodeSetup(
  setupOrOriginal: Setup | Uint8Array,
  originalOrSetup?: Uint8Array | Setup,
): Uint8Array {
  const setup = setupOrOriginal instanceof Uint8Array
    ? originalOrSetup as Setup
    : setupOrOriginal;
  const original = setupOrOriginal instanceof Uint8Array
    ? setupOrOriginal
    : originalOrSetup as Uint8Array | undefined;
  if (!setup || typeof setup !== 'object')
    throw new RangeError('A Setup model is required');
  const errors = validateSetup(setup);
  if (errors.length)
    throw new RangeError(errors.map(error => `${error.path}: ${error.message}`).join('; '));
  const relationErrors = validateSetupRelations(setup);
  if (relationErrors.length)
    throw new RangeError(relationErrors.map(error => `${error.path}: ${error.message}`).join('; '));
  const record = original
    ? new Uint8Array(original)
    : new Uint8Array(SETUP_RECORD_LENGTH);
  requireLength(record, SETUP_RECORD_LENGTH, 'Setup');
  encodeItems(record, setup.items);
  for (const descriptor of SETUP_DESCRIPTORS)
    writeValue(record, descriptor, setup.params[descriptor.id as keyof typeof setup.params]);
  return record;
}

export function decodeMaster(record: Uint8Array): Master {
  requireLength(record, MASTER_RECORD_LENGTH, 'Master');
  const params: Record<string, number> = {};
  for (const descriptor of MASTER_DESCRIPTORS)
    params[descriptor.id] = readValue(record, descriptor);
  return { params: params as Master['params'] };
}

export function encodeMaster(master: Master, original?: Uint8Array): Uint8Array;
export function encodeMaster(original: Uint8Array, master: Master): Uint8Array;
export function encodeMaster(
  masterOrOriginal: Master | Uint8Array,
  originalOrMaster?: Uint8Array | Master,
): Uint8Array {
  const master = masterOrOriginal instanceof Uint8Array
    ? originalOrMaster as Master
    : masterOrOriginal;
  const original = masterOrOriginal instanceof Uint8Array
    ? masterOrOriginal
    : originalOrMaster as Uint8Array | undefined;
  if (!master || typeof master !== 'object')
    throw new RangeError('A Master model is required');
  const record = original
    ? new Uint8Array(original)
    : new Uint8Array(MASTER_RECORD_LENGTH);
  requireLength(record, MASTER_RECORD_LENGTH, 'Master');
  for (const descriptor of MASTER_DESCRIPTORS)
    writeValue(record, descriptor, master.params[descriptor.id as keyof typeof master.params]);
  return record;
}

export const decodeSetupRecord = decodeSetup;
export const encodeSetupRecord = encodeSetup;
export const decodeMasterRecord = decodeMaster;
export const encodeMasterRecord = encodeMaster;
