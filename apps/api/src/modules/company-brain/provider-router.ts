export type ProviderKind = 'cinematic-video' | 'voice' | 'embeddings' | 'quality-evaluation' | 'sensitive-operations' | 'general';
export interface ProviderCandidate {
  id: string; kind: ProviderKind; quality: number; latencyMs: number;
  privacy: 'approved-sensitive' | 'standard' | 'unverified';
  creditsRemaining: number; costPerCallCents: number; rateLimitRemaining: number;
  historicalSuccessRate: number; prepaid: boolean; autoTopUp: boolean;
}
export interface RouteRequest {
  kind: ProviderKind; budgetCents: number; sensitive?: boolean;
  explicitAutoTopUpAuthorization?: boolean;
}
/**
 * Provider router: quality, latency, privacy, remaining credits, cost, rate
 * limits, historical performance. Prepaid-first; automatic top-ups are never
 * enabled without explicit owner authorization. Unknown/insufficient credits
 * fail closed; sensitive work requires an approved provider/data policy.
 */
export function CompanyBrainRouteProvider(candidates: ProviderCandidate[], req: RouteRequest): ProviderCandidate | undefined {
  if (!Number.isFinite(req.budgetCents) || req.budgetCents < 0) return undefined;
  const eligible = candidates.filter((c) => c.kind === req.kind
    && [c.costPerCallCents, c.creditsRemaining, c.rateLimitRemaining, c.quality, c.latencyMs, c.historicalSuccessRate].every(Number.isFinite)
    && c.costPerCallCents >= 0 && c.costPerCallCents <= req.budgetCents
    && c.creditsRemaining >= c.costPerCallCents && c.rateLimitRemaining > 0
    && (c.costPerCallCents === 0 || c.prepaid)
    && c.latencyMs >= 0 && c.quality >= 0 && c.quality <= 1
    && c.historicalSuccessRate >= 0 && c.historicalSuccessRate <= 1
    && (!req.sensitive || c.privacy === 'approved-sensitive')
    && (!c.autoTopUp || req.explicitAutoTopUpAuthorization === true));
  const score = (c: ProviderCandidate): number =>
    c.quality * 0.35 + c.historicalSuccessRate * 0.25
    + Math.max(0, 1 - c.latencyMs / 10000) * 0.15
    + Math.max(0, 1 - c.costPerCallCents / Math.max(1, req.budgetCents)) * 0.15
    + (c.prepaid ? 0.1 : 0);
  return eligible.sort((a, b) => Number(b.costPerCallCents === 0) - Number(a.costPerCallCents === 0) || score(b) - score(a) || a.id.localeCompare(b.id))[0];
}
