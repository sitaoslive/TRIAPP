import type { MemoryRecord } from '../context/context-isolation.js';
export function CompanyBrainDetectContradictions(records: MemoryRecord[]): Array<[MemoryRecord, MemoryRecord]> {
  const pairs: Array<[MemoryRecord, MemoryRecord]> = [];
  for (let i = 0; i < records.length; i++) for (let j = i + 1; j < records.length; j++) {
    const a = records[i]!, b = records[j]!;
    if (a.business === b.business && a.text !== b.text
      && a.tags?.some((t) => b.tags?.includes(t))) pairs.push([a, b]);
  }
  return pairs;
}
