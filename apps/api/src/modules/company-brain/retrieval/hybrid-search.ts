import type { AccessRequest, MemoryRecord } from '../context/context-isolation.js';
import { CompanyBrainKeywordSearch, type Scored } from './keyword-search.js';
import { CompanyBrainPermissionFilter } from './permission-filter.js';
import { CompanyBrainRerank } from './relevance-ranker.js';
import { CompanyBrainSemanticSearch } from './semantic-search.js';
/** Permission-first hybrid retrieval. Isolation is enforced before scoring. */
export function CompanyBrainHybridSearch(records: MemoryRecord[], req: AccessRequest, query: string, embedding?: number[]): Scored[] {
  const allowed = CompanyBrainPermissionFilter(records, req);
  const merged = new Map<string, Scored>();
  for (const s of CompanyBrainKeywordSearch(allowed, query)) merged.set(s.record.id, s);
  if (embedding) for (const s of CompanyBrainSemanticSearch(allowed, embedding)) {
    const prev = merged.get(s.record.id);
    merged.set(s.record.id, { record: s.record, score: (prev?.score ?? 0) + s.score * 2 });
  }
  return CompanyBrainRerank([...merged.values()]);
}
