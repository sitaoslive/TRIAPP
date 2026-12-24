import type { MemoryRecord } from './context-isolation.js';
export function CompanyBrainPrioritize(records: MemoryRecord[], query: string, now = Date.now()): MemoryRecord[] {
  const terms = new Set(query.toLowerCase().split(/\W+/).filter(Boolean));
  const score = (r: MemoryRecord): number => {
    const words = r.text.toLowerCase().split(/\W+/);
    const hits = words.filter((w) => terms.has(w)).length;
    const tagHits = (r.tags ?? []).filter((t) => terms.has(t.toLowerCase())).length;
    const ageDays = Math.max(0, (now - r.createdAt) / 86_400_000);
    return hits * 2 + tagHits * 3 + (r.authority ?? 0.5) * 4 + Math.max(0, 2 - ageDays / 30);
  };
  return [...records].sort((a, b) => score(b) - score(a));
}
