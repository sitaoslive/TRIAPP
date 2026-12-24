import type { MemoryRecord } from '../context/context-isolation.js';
import { CompanyBrainIsExpired } from './knowledge-expiration.js';
export interface FactVerdict { ok: boolean; reasons: string[] }
/** A fact is usable only with provenance, unexpired, and not contradicted by a
 * higher-authority record in the same business. */
export function CompanyBrainVerifyFact(fact: MemoryRecord, peers: MemoryRecord[], now = Date.now()): FactVerdict {
  const reasons: string[] = [];
  if (!fact.source) reasons.push('missing provenance');
  if (CompanyBrainIsExpired(fact, now)) reasons.push('expired');
  const contradiction = peers.find((p) => p.id !== fact.id && p.business === fact.business
    && p.tags?.some((t) => fact.tags?.includes(t)) && p.text !== fact.text
    && (p.authority ?? 0) > (fact.authority ?? 0));
  if (contradiction) reasons.push(`contradicted by ${contradiction.id}`);
  return { ok: reasons.length === 0, reasons };
}
