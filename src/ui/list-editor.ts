import type { Bank, DeviceMemory, StoredList } from '../model/models';

export function firstUnreferencedList(
  memory: DeviceMemory,
  bank: Bank,
  except: number,
  kind: StoredList['kind'],
): number | null {
  for (let number = 90; number <= 99; number++) {
    if (number === except) continue;
    const list = memory.lists.find(candidate => candidate.bank === bank && candidate.number === number);
    if (list?.kind !== kind) continue;
    const referenced = memory.setups.some(setup => setup.items.some(item =>
      item?.kind === 'list' && item.bank === bank && item.number === number));
    if (!referenced) return number;
  }
  return null;
}
