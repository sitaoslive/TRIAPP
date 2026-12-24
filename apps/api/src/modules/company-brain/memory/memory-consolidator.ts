import { CompanyBrainCanAccess, type AccessRequest, type MemoryRecord } from '../context/context-isolation.js';
/** Dedupes by normalized text within a business; never consolidates across
 * isolation boundaries, and drops records the requester cannot access. */
export function CompanyBrainConsolidate(records: MemoryRecord[], req: AccessRequest): MemoryRecord[] {
  const seen = new Map<string, MemoryRecord>();
  for (const r of records) {
    if (!CompanyBrainCanAccess(r, req)) continue;
    const key = `${r.business}:${r.text.trim().toLowerCase()}`;
    const prev = seen.get(key);
    if (!prev || (r.authority ?? 0) > (prev.authority ?? 0)) seen.set(key, r);
  }
  return [...seen.values()];
}
