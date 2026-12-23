// IDs stay with a completed diagnostic, so downloading it again keeps its name.
export function diagnosticRunId(started: string): string {
  const timestamp = started.replace(/[-:.]/g, '');
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  const random = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return timestamp + '-' + random;
}

export function diagnosticFileName(kind: 'verification' | 'master-recovery', runId: string): string {
  return kind + '-' + runId + '.json';
}
