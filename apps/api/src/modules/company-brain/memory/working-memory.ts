import type { MemoryRecord } from '../context/context-isolation.js';
/** Short-lived mission scratchpad with TTL; expired entries are invisible. */
export class CompanyBrainWorkingMemory {
  private items = new Map<string, MemoryRecord>();
  put(record: MemoryRecord, ttlMs: number, now = Date.now()): void {
    this.items.set(record.id, { ...record, expiresAt: now + ttlMs });
  }
  get(id: string, now = Date.now()): MemoryRecord | undefined {
    const r = this.items.get(id); return r && (!r.expiresAt || r.expiresAt > now) ? r : undefined;
  }
  clear(id: string): void { this.items.delete(id); }
}
