/**
 * MUSE SUPREME strategic evolution layer (2026-12-23) — enhance-only over
 * muse-commerce / orchestra / scorecard. No competing orchestrator, no
 * publish/send/spend/Stripe/payout/outbound. Projections are never revenue;
 * $500k/month profit is a target, not a guarantee. Owner gates unchanged.
 */
export interface LaneEconomics {
  id: string; priceMinor: number; marginBps: number; // contribution margin
  conversionBps: number; // qualified traffic -> buyer
  capacityUnitsPerMonth: number; demandEvidence: number; // 0..100
  fulfillmentReady: boolean; recurring: boolean;
}
export interface Scenario {
  laneId: string; profitPerUnitMinor: number; unitsForTarget: number;
  trafficForTarget: number; capacityShareBps: number;
  credibleAlone: boolean; invalidators: string[];
}
export function laneScenario(l: LaneEconomics, targetProfitMinor = 50_000_000): Scenario {
  if (l.priceMinor <= 0 || l.marginBps <= 0 || l.marginBps > 10000) throw new Error("invalid lane economics");
  const profitPerUnitMinor = Math.floor((l.priceMinor * l.marginBps) / 10000);
  const unitsForTarget = Math.ceil(targetProfitMinor / profitPerUnitMinor);
  const trafficForTarget = l.conversionBps > 0 ? Math.ceil((unitsForTarget * 10000) / l.conversionBps) : Number.POSITIVE_INFINITY;
  const invalidators: string[] = [];
  if (!l.fulfillmentReady) invalidators.push("fulfillment not ready");
  if (l.demandEvidence < 30) invalidators.push("demand evidence weak (<30): validate before scaling");
  if (unitsForTarget > l.capacityUnitsPerMonth) invalidators.push("required units exceed monthly capacity");
  if (l.conversionBps === 0) invalidators.push("no measured conversion");
  return { laneId: l.id, profitPerUnitMinor, unitsForTarget, trafficForTarget,
    capacityShareBps: l.capacityUnitsPerMonth > 0 ? Math.round((unitsForTarget * 10000) / l.capacityUnitsPerMonth) : 999999,
    credibleAlone: invalidators.length === 0, invalidators };
}
export function portfolioMix(lanes: LaneEconomics[], targetProfitMinor = 50_000_000) {
  const scenarios = lanes.map((l) => laneScenario(l, targetProfitMinor));
  const maxProfitAtCapacity = lanes.reduce((s, l) => s + Math.floor((l.priceMinor * l.marginBps) / 10000) * l.capacityUnitsPerMonth, 0);
  return { scenarios, maxProfitAtCapacityMinor: maxProfitAtCapacity,
    reachesTargetAtCapacity: maxProfitAtCapacity >= targetProfitMinor,
    verdict: maxProfitAtCapacity >= targetProfitMinor ? "capacity_credible_evidence_pending" : "not_credible_at_current_capacity",
    note: "Capacity math only. Credibility requires measured demand, conversion, retention and fulfillment evidence." };
}
/** Conservative/base/optimistic: scale conversion+margin, never invent demand. */
export function scenarioBand(l: LaneEconomics) {
  const mk = (m: number, c: number) => laneScenario({ ...l, marginBps: Math.min(10000, Math.round(l.marginBps * m)), conversionBps: Math.round(l.conversionBps * c) });
  return { conservative: mk(0.8, 0.5), base: mk(1, 1), optimistic: mk(1.1, 2) };
}

/* Initiative engine: rank by bottleneck relief x evidence / cost, gates first. */
export interface Initiative {
  id: string; title: string; bottleneckRelief: number; evidence: number;
  costMinor: number; ownerGate: "none" | "exact_publish" | "stripe_live" | "payout" | "spend" | "identity";
  dependencyReady: boolean; pausedByTitan: boolean;
}
export function rankInitiatives(items: Initiative[]) {
  return items.map((i) => ({ ...i,
    score: Math.round(i.bottleneckRelief * 0.5 + i.evidence * 0.4 - Math.min(20, i.costMinor / 500)),
    executableNow: i.dependencyReady && !i.pausedByTitan && i.ownerGate === "none",
    blockedReason: i.pausedByTitan ? "TITAN pause" : !i.dependencyReady ? "dependency not ready" : i.ownerGate !== "none" ? `owner gate: ${i.ownerGate}` : null,
  })).sort((a, b) => b.score - a.score);
}
export function greatestBottleneck(signals: Record<string, number>): string {
  const e = Object.entries(signals).sort((a, b) => b[1] - a[1])[0];
  return e ? e[0] : "none";
}

/* Demand radar: purchase intent + pain + spend, public/authorized signals only. */
export interface DemandSignal { id: string; segment: string; pain: number; existingSpend: number; purchaseIntent: number; reachableConsented: boolean; source: string; }
export function scoreDemand(s: DemandSignal) {
  const score = Math.round(s.pain * 0.35 + s.existingSpend * 0.35 + s.purchaseIntent * 0.3);
  return { ...s, score, hypothesis: score >= 70 && s.reachableConsented ? "validate_now" : score >= 50 ? "watch" : "ignore",
    note: "Signal is a hypothesis, not demand proof. No scraping personal data, no unconsented outreach." };
}

/* Pre-mortem + executive opposition (constructive, no manufactured unanimity). */
export function preMortem(l: LaneEconomics) {
  const s = laneScenario(l);
  const risks = [...s.invalidators];
  if (!l.recurring) risks.push("one-time revenue: acquisition must repeat monthly");
  if (l.priceMinor < 5000) risks.push("low ticket: volume/traffic burden dominates");
  if (l.priceMinor >= 40000) risks.push("high ticket: trust/proof/fulfillment capacity dominates");
  return { laneId: l.id, risks, experiment: risks[0] ? `test first: ${risks[0]}` : "small paid-evidence experiment within $5/day cap" };
}
export function executiveReview(scores: Record<string, number>) {
  const vals = Object.values(scores);
  const min = Math.min(...vals), avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  const dissent = Object.entries(scores).filter(([, v]) => v < 60).map(([k]) => k);
  return { average: avg, weakest: min, dissentingPerspectives: dissent,
    decision: dissent.length === 0 && avg >= 75 ? "proceed_experiment" : "resolve_dissent_first" };
}

/* Pricing + LTV (no fake scarcity/discounts; no-extra-upsell respected upstream). */
export function ltvMinor(priceMinor: number, marginBps: number, repeatPurchases: number, retentionBps: number, supportCostMinor: number) {
  const per = Math.floor((priceMinor * marginBps) / 10000) - supportCostMinor;
  return Math.round(per * (1 + repeatPurchases * (retentionBps / 10000)));
}
export function pricingExperiment(currentMinor: number, candidateMinor: number, measuredConversionBps: number) {
  return { currentMinor, candidateMinor, measuredConversionBps,
    allowed: measuredConversionBps > 0, rule: "price tests need measured baseline, honest framing, owner tap for live price change" };
}

/* Partnerships/IP/research/predictive/benchmark/feedback: registries with gates. */
export function partnershipGate(p: { audienceFit: number; reputation: number; consentToContact: boolean; bindingTerms: boolean }) {
  return { pursue: p.audienceFit >= 70 && p.reputation >= 70 && p.consentToContact && !p.bindingTerms,
    reason: p.bindingTerms ? "binding terms need owner/legal" : !p.consentToContact ? "no consented contact path" : "fit/reputation scored" };
}
export function ipRecord(a: { id: string; owner: string; rightsClear: boolean; customerOwned: boolean }) {
  return { ...a, licensable: a.rightsClear && !a.customerOwned && a.owner.length > 0 };
}
export function researchPromotion(r: { experimentRun: boolean; measuredImprovementBps: number; rollbackReady: boolean }) {
  return r.experimentRun && r.measuredImprovementBps > 0 && r.rollbackReady ? "promote" : "keep_in_lab";
}
export function predictiveAlert(m: { errorRateBps: number; spendTodayMinor: number; capMinor: number; churnBps: number }) {
  const alerts: string[] = [];
  if (m.errorRateBps > 500) alerts.push("provider/fulfillment instability");
  if (m.spendTodayMinor >= m.capMinor) alerts.push("budget cap reached: stop spend");
  if (m.churnBps > 1000) alerts.push("churn risk: retention review");
  return { alerts, confidence: "signal_only_not_forecast" };
}
export function benchmarkGate(score: number, criticalDefects: number) {
  return score >= 92 && criticalDefects === 0 ? "pass" : "redo";
}
export function feedbackEvidence(kind: "purchase" | "retention" | "interview" | "beta" | "ai_simulated") {
  return { kind, countsAsDemandProof: kind === "purchase" || kind === "retention" };
}
export function selfImprovementGate(c: { tested: boolean; betterBps: number; rollbackReady: boolean; weakensPermissions: boolean }) {
  return c.tested && c.betterBps > 0 && c.rollbackReady && !c.weakensPermissions ? "promote" : "reject";
}

/* Institutional memory + contingency + resource waste. */
export class DecisionMemory {
  private rows: { id: string; decision: string; evidence: string; outcome: string }[] = [];
  record(r: { id: string; decision: string; evidence: string; outcome: string }) {
    if (this.rows.some((x) => x.id === r.id)) throw new Error(`duplicate decision ${r.id}`);
    this.rows.push(r); return r;
  }
  get size() { return this.rows.length; }
}
export function contingencyPlan(failure: string) {
  const map: Record<string, string> = {
    provider_outage: "queue + retry idempotent, alternative compliant provider",
    payment_failure: "hold fulfillment, reconcile, never deliver unpaid",
    fulfillment_failure: "pause offer, refund path, support notice",
    credential_expired: "owner secure re-entry, no bypass",
    budget_exhausted: "stop spend, organic lanes only",
    reach_decline: "owned email/community/partners, no fake engagement",
  };
  return map[failure] ?? "pause, diagnose, owner decision if consequential";
}
export function resourceWaste(r: { name: string; monthlyCostMinor: number; usedLast30d: boolean; revenueLinked: boolean }) {
  return { ...r, verdict: r.monthlyCostMinor === 0 ? "keep_free" : r.usedLast30d && r.revenueLinked ? "keep" : "pause_or_cancel_owner_tap",
    annualSavingMinor: r.usedLast30d && r.revenueLinked ? 0 : r.monthlyCostMinor * 12 };
}

/* Release gate + executive scorecard: verified separated from projected. */
export function releaseGate(c: Record<string, boolean>) {
  const missing = Object.entries(c).filter(([, v]) => !v).map(([k]) => k);
  return { complete: missing.length === 0, missing,
    rule: "isolated tests != functioning business; test payments != revenue" };
}
export function executiveScorecard(s: {
  verifiedRevenueMinor: number; verifiedProfitMinor: number; recurringMinor: number;
  affiliateVerifiedMinor: number; projectedMinor: number; experimentsActive: number;
  ownerInterventions: number; independentlyDiscoveredMinor: number;
}) {
  return { ...s, verifiedTotalMinor: s.verifiedRevenueMinor + s.affiliateVerifiedMinor,
    projectedExcludedFromVerified: true,
    targetProgressBps: Math.round((s.verifiedProfitMinor * 10000) / 50_000_000) };
}
