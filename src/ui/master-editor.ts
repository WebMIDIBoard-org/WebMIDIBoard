
export function receiveProgramChangePreview(channel: number, program: number): string {
  if (!Number.isInteger(channel) || (channel !== 0 && channel !== 99 && (channel < 1 || channel > 16))) {
    throw new RangeError('Channel must be 0, 1–16, or 99');
  }
  if (!Number.isInteger(program) || program < 0 || program > 98) {
    throw new RangeError('Program must be 0–98');
  }
  if (channel === 0) return `Program Change ${program} is ignored for Setup selection.`;
  if (channel === 99) return `Program Change ${program} on any channel selects Setup ${program + 1}.`;
  return `Program Change ${program} on channel ${channel} selects Setup ${program + 1}.`;
}
