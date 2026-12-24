import type { Scored } from './keyword-search.js';
/** Authority-weighted rerank: canonical owner facts outrank chatter. */
export function rerank(scored: Scored[]): Scored[] {
  return [...scored].map((s) => ({ ...s, score: s.score * (0.5 + (s.record.authority ?? 0.5)) }))
    .sort((a, b) => b.score - a.score);
}
