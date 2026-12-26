export interface PromotionRequest { producer: string; verifier: string; evidence: string[]; measuredImprovement: boolean }
/** Learning promotes only with evidence, measured improvement, and an
 * independent verifier (producer never certifies own learning). */
export function CompanyBrainCanPromote(req: PromotionRequest): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const producer = typeof req.producer === 'string' ? req.producer.trim().toLowerCase() : '';
  const verifier = typeof req.verifier === 'string' ? req.verifier.trim().toLowerCase() : '';
  if (!producer || !verifier) reasons.push('missing producer or verifier identity');
  else if (producer === verifier) reasons.push('producer cannot verify own learning');
  if (!Array.isArray(req.evidence) || !req.evidence.length ||
      req.evidence.some((entry) => typeof entry !== 'string' || !entry.trim())) reasons.push('missing or invalid evidence');
  if (req.measuredImprovement !== true) reasons.push('no measured improvement');
  return { ok: reasons.length === 0, reasons };
}
