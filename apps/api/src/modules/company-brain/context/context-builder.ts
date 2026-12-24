import { trinityBrandMemoryRecord } from '../brand-memory.js';
import { selectWithinBudget } from './context-budget.js';
import { assertNoCrossContamination, filterAccessible, type AccessRequest, type MemoryRecord } from './context-isolation.js';
import { prioritize } from './context-prioritizer.js';
export interface BuiltContext { records: MemoryRecord[]; text: string; business: string }
/** Builds isolated, prioritized, budgeted context. Trinity brand memory is
 * always injected for Trinity work so colors are never asked again. */
export function buildContext(records: MemoryRecord[], req: AccessRequest, query: string, maxTokens = 4000, now = Date.now()): BuiltContext {
  const pool = req.business === 'trinity' ? [trinityBrandMemoryRecord(now), ...records] : records;
  const accessible = filterAccessible(pool.filter((r) => !r.expiresAt || r.expiresAt > now), req);
  const selected = selectWithinBudget(prioritize(accessible, query, now), maxTokens);
  assertNoCrossContamination(selected, req);
  return { records: selected, text: selected.map((r) => r.text).join('\n'), business: req.business };
}
