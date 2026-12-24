export interface PromotionRequest { producer: string; verifier: string; evidence: string[]; measuredImprovement: boolean }
/** Learning promotes only with evidence, measured improvement, and an
 * independent verifier (producer never certifies own learning). */
export function CompanyBrainCanPromote(req: PromotionRequest): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (req.producer === req.verifier) reasons.push('producer cannot verify own learning');
  if (!req.evidence.length) reasons.push('missing evidence');
  if (!req.measuredImprovement) reasons.push('no measured improvement');
  return { ok: reasons.length === 0, reasons };
}
