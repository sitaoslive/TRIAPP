import type { MemoryRecord } from '../context/context-isolation.js';
import type { Scored } from './keyword-search.js';
export function CompanyBrainCosine(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length); let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] ?? 0, y = b[i] ?? 0; dot += x * y; na += x * x; nb += y * y; }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}
export function CompanyBrainSemanticSearch(records: MemoryRecord[], embedding: number[]): Scored[] {
  return records.filter((r) => r.embedding?.length)
    .map((record) => ({ record, score: CompanyBrainCosine(embedding, record.embedding ?? []) }))
    .filter((s) => s.score > 0).sort((a, b) => b.score - a.score);
}
