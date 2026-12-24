import type { MemoryRecord } from '../context/context-isolation.js';
/** Durable facts, keyed; newer authoritative fact replaces older for same key+business. */
export class CompanyBrainSemanticMemory {
  private facts = new Map<string, MemoryRecord>();
  put(key: string, record: MemoryRecord): void {
    const k = `${record.business}:${key}`; const prev = this.facts.get(k);
    if (!prev || (record.authority ?? 0) >= (prev.authority ?? 0)) this.facts.set(k, record);
  }
  get(business: string, key: string): MemoryRecord | undefined { return this.facts.get(`${business}:${key}`); }
  all(): MemoryRecord[] { return [...this.facts.values()]; }
}
