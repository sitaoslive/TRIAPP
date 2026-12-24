import type { Outcome } from './outcome-recorder.js';
/** Extracts a lesson only from repeated evidence (>=3 outcomes, clear signal). */
export function CompanyBrainExtractLesson(outcomes: Outcome[]): string | undefined {
  if (outcomes.length < 3) return undefined;
  const rate = outcomes.filter((o) => o.success).length / outcomes.length;
  if (rate >= 0.8) return 'repeat: approach succeeds reliably';
  if (rate <= 0.34) return 'avoid: approach fails repeatedly; change method';
  return undefined;
}
