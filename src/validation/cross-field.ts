import { validateReference } from '../model/models';
import type { DeviceMemory, FieldError, Setup, SetupItem } from '../model/models';

export type DeviceCode = 42 | 43 | 44 | 45 | 46 | 50 | 51 | 56;
export interface CrossFieldError {
  readonly path: string;
  readonly code: 'duplicate' | 'full' | 'notFound' | 'lastInstrument' | 'splitOrder' |
    'missingReference' | 'context' | 'range';
  readonly message: string;
  readonly deviceCode?: DeviceCode;
}
export type ReferenceContext = Partial<Pick<DeviceMemory, 'setups' | 'instruments' | 'lists'>>;

function sameItem(a: SetupItem, b: SetupItem): boolean {
  return a.kind === b.kind && a.bank === b.bank && a.number === b.number;
}

function itemErrors(item: SetupItem, path: string, context?: ReferenceContext): CrossFieldError[] {
  const errors: CrossFieldError[] = validateReference(item, item.kind, path).map((e: FieldError) => ({
    path: e.path, code: 'range', message: e.message, deviceCode: item.kind === 'instrument' ? 51 : 46,
  }));
  if (errors.length || !context) return errors;
  const records = item.kind === 'instrument' ? context.instruments : context.lists;
  if (!records) return [{ path, code: 'context', message: 'The ' + item.kind + ' inventory is required' }];
  if (!records.some(r => r.bank === item.bank && r.number === item.number))
    return [{ path, code: 'missingReference', message: 'Referenced ' + item.kind + ' is missing' }];
  return [];
}

/** Check a complete Setup and, when supplied, its referenced inventory. */
export function validateSetupRelations(setup: Setup, context?: ReferenceContext): CrossFieldError[] {
  const errors: CrossFieldError[] = [];
  if (setup.items.length > 8)
    errors.push({ path: 'items', code: 'full', deviceCode: 43, message: 'A Setup holds at most eight items' });
  else if (setup.items.length < 8)
    errors.push({ path: 'items', code: 'context', message: 'Provide all eight positional slots' });
  const seen: SetupItem[] = [];
  setup.items.forEach((item, i) => {
    if (!item) return;
    const path = 'items.' + i;
    if (seen.some(other => sameItem(item, other)))
      errors.push({ path, code: 'duplicate', deviceCode: 42, message: 'This item is already in the Setup' });
    seen.push(item);
    errors.push(...itemErrors(item, path, context));
  });
  if (!seen.some(item => item.kind === 'instrument'))
    errors.push({ path: 'items', code: 'lastInstrument', deviceCode: 45, message: 'Keep at least one Instrument in the Setup' });
  if (setup.params.P2 < setup.params.P1)
    errors.push({ path: 'params.P2', code: 'splitOrder', deviceCode: 56, message: 'Right split must be at or above left split' });
  return errors;
}

/** Validate an insertion without changing the positional slots. */
export function validateSetupAdd(setup: Setup, item: SetupItem, context?: ReferenceContext): CrossFieldError[] {
  const errors = itemErrors(item, 'item', context);
  if (setup.items.some(other => other !== null && sameItem(item, other)))
    errors.push({ path: 'item', code: 'duplicate', deviceCode: 42, message: 'This item is already in the Setup' });
  if (setup.items.length !== 8)
    errors.push({ path: 'items', code: 'context', message: 'Provide all eight positional slots' });
  if (setup.items.length === 8 && setup.items.every(other => other !== null))
    errors.push({ path: 'items', code: 'full', deviceCode: 43, message: 'All eight slots are occupied' });
  return errors;
}

/** Deletion needs the current Setup from the memory image. */
export function validateSetupDelete(
  setupNumber: number, item: SetupItem, context?: ReferenceContext,
): CrossFieldError[] {
  const errors = itemErrors(item, 'item');
  if (!Number.isInteger(setupNumber) || setupNumber < 1 || setupNumber > 99)
    return [...errors, { path: 'setup.number', code: 'range', deviceCode: 50, message: 'Setup number must be 1–99' }];
  if (!context?.setups)
    return [...errors, { path: 'setup', code: 'context', message: 'Current Setup inventory is required for deletion' }];
  const setup = context.setups.find(s => s.number === setupNumber);
  if (!setup)
    return [...errors, { path: 'setup', code: 'context', message: 'The requested Setup is missing from the memory image' }];
  if (setup.items.length !== 8)
    return [...errors, { path: 'setup.items', code: 'context', message: 'All eight positional slots are required for deletion' }];
  if (!setup.items.some(other => other !== null && sameItem(item, other)))
    errors.push({ path: 'item', code: 'notFound', deviceCode: 44, message: 'This item is not in the Setup' });
  else if (item.kind === 'instrument' && setup.items.filter(other => other?.kind === 'instrument').length <= 1)
    errors.push({ path: 'item', code: 'lastInstrument', deviceCode: 45, message: 'Add another Instrument before deleting this one' });
  return errors;
}
