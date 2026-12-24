import { CompanyBrainTrinityBrandMemoryRecord } from '../brand-memory.js';
import { CompanyBrainSelectWithinBudget } from './context-budget.js';
import { CompanyBrainAssertNoCrossContamination, CompanyBrainFilterAccessible, type AccessRequest, type MemoryRecord } from './context-isolation.js';
import { CompanyBrainPrioritize } from './context-prioritizer.js';
export interface BuiltContext { records: MemoryRecord[]; text: string; business: string }
/** Builds isolated, prioritized, budgeted context. Trinity brand memory is
 * always injected for Trinity work so colors are never asked again. */
export function CompanyBrainBuildContext(records: MemoryRecord[], req: AccessRequest, query: string, maxTokens = 4000, now = Date.now()): BuiltContext {
  const pool = req.business === 'trinity' ? [CompanyBrainTrinityBrandMemoryRecord(now), ...records] : records;
  const accessible = CompanyBrainFilterAccessible(pool.filter((r) => !r.expiresAt || r.expiresAt > now), req);
  const selected = CompanyBrainSelectWithinBudget(CompanyBrainPrioritize(accessible, query, now), maxTokens);
  CompanyBrainAssertNoCrossContamination(selected, req);
  return { records: selected, text: selected.map((r) => r.text).join('\n'), business: req.business };
}
