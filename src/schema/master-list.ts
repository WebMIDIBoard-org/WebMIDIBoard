import { channelOr99, identity } from './descriptor';
import type { Descriptor, RecordKind, Transform } from './descriptor';

function field(kind: RecordKind, id: string, label: string, offset: number,
  transform: Transform, reference: string, shift = 0, width = 8, readOnly = false): Descriptor {
  return { kind, id, label, offset, shift, width, transform,
    evidence: { source: 'src', reference }, ...(readOnly ? { readOnly } : {}) };
}
const raw = (max: number) => identity({ min: 0, max });

export const MASTER_DESCRIPTORS: readonly Descriptor[] = [
  field('master', 'MP1', 'Receive Program Change mapping', 0, channelOr99, '§2.4.17'),
  field('master', 'MP2', 'SysEx unit ID', 1, raw(127), '§2.4.17'),
];

export const LIST_DESCRIPTORS: readonly Descriptor[] = [
  field('list', 'P1', 'Byte count', 0, raw(28), '§2.4.20'),
  field('list', 'P2', 'Channel modifier', 1, channelOr99, '§2.4.20'),
  ...Array.from({ length: 28 }, (_, i) =>
    field('list', 'P' + (i + 3), 'Message byte ' + (i + 1), i + 2, raw(255), '§2.4.20')),
];

export const ARP_DESCRIPTORS: readonly Descriptor[] = [
  field('arp', 'P1', 'Note count', 0, raw(16), '§2.4.24'),
  field('arp', 'P2', 'Note-list marker', 1, identity({ min: 99, max: 99 }), '§2.4.24', 0, 8, true),
  ...Array.from({ length: 16 }, (_, i) =>
    field('arp', 'P' + (i + 3), 'Note ' + (i + 1), i + 2, raw(127), '§2.4.24')),
  field('arp', 'P19', 'Most recent velocity', 18, raw(255), '§2.4.24'),
  ...Array.from({ length: 16 }, (_, i) => {
    const pair = Math.floor(i / 2);
    const high = i % 2 === 0;
    return field('arp', 'P' + (20 + pair) + (high ? '.high' : '.low'),
      'Velocity ' + (i + 1), 19 + pair, raw(15), '§2.4.24', high ? 4 : 0, 4);
  }),
];
