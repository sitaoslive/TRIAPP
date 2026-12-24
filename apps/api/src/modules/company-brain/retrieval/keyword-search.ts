import type { MemoryRecord } from '../context/context-isolation.js';
export interface Scored { record: MemoryRecord; score: number }
export function CompanyBrainKeywordSearch(records: MemoryRecord[], query: string): Scored[] {
  const terms = query.toLowerCase().split(/\W+/).filter(Boolean);
  return records.map((record) => {
    const text = record.text.toLowerCase();
    const score = terms.reduce((s, t) => s + (text.split(t).length - 1), 0);
    return { record, score };
  }).filter((s) => s.score > 0).sort((a, b) => b.score - a.score);
}
