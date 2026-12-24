import type { MemoryRecord } from '../context/context-isolation.js';
/** Timestamped events per business; recall is always business-scoped. */
export class CompanyBrainEpisodicMemory {
  private events: MemoryRecord[] = [];
  record(event: MemoryRecord): void { this.events.push(event); }
  recall(business: string, since = 0): MemoryRecord[] {
    return this.events.filter((e) => e.business === business && e.createdAt >= since)
      .sort((a, b) => b.createdAt - a.createdAt);
  }
}
