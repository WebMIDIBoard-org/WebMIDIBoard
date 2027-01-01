import type { Descriptor } from '../schema/descriptor';

export function changedParameterLabels(
  before: Readonly<Record<string, number>>,
  after: Readonly<Record<string, number>>,
  descriptors: readonly Descriptor[],
): string[] {
  return descriptors
    .filter(descriptor => !Object.is(before[descriptor.id], after[descriptor.id]))
    .map(descriptor => descriptor.kind === 'master' && descriptor.id === 'MP2'
      ? 'SysEx Unit ID'
      : descriptor.label);
}

export function parameterHistoryLabel(target: string, labels: readonly string[]): string {
  return labels.length ? `${target} | ${labels.join(', ')}` : target;
}
