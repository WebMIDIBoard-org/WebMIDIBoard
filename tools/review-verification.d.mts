export function reviewReport(report: unknown): {
  errors: string[];
  counts: { pass: number; fail: number; skipped: number };
};
