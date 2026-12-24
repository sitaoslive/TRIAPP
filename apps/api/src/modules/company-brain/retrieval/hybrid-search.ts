import type { AccessRequest, MemoryRecord } from '../context/context-isolation.js';
import { keywordSearch, type Scored } from './keyword-search.js';
import { permissionFilter } from './permission-filter.js';
import { rerank } from './relevance-ranker.js';
import { semanticSearch } from './semantic-search.js';
/** Permission-first hybrid retrieval. Isolation is enforced before scoring. */
export function hybridSearch(records: MemoryRecord[], req: AccessRequest, query: string, embedding?: number[]): Scored[] {
  const allowed = permissionFilter(records, req);
  const merged = new Map<string, Scored>();
  for (const s of keywordSearch(allowed, query)) merged.set(s.record.id, s);
  if (embedding) for (const s of semanticSearch(allowed, embedding)) {
    const prev = merged.get(s.record.id);
    merged.set(s.record.id, { record: s.record, score: (prev?.score ?? 0) + s.score * 2 });
  }
  return rerank([...merged.values()]);
}
