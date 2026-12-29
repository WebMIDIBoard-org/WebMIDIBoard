// Reordering of the eight positional Setup slots (issue #87).
import type { Setup } from '../../model/models';

/** Move one item to another slot, shifting the slots between. Returns `setup` itself for a no-op. */
export function moveSetupItem(setup: Setup, from: number, to: number): Setup {
  const valid = (i: number): boolean => Number.isInteger(i) && i >= 0 && i < setup.items.length;
  if (!valid(from) || !valid(to) || from === to || setup.items[from] === null) return setup;
  const items = [...setup.items];
  const [moved] = items.splice(from, 1);
  items.splice(to, 0, moved);
  return { ...setup, items: items as unknown as Setup['items'] };
}
