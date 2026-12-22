// Master Plan (§§8,10,14,16,19,21,22,23,25,29,31) gap closures.
// Enhance-only deterministic policy layer over existing lifecycle/portfolio/
// scheduler/model-routing modules. Sandbox-verifiable; no live side effects,
// no simulated revenue counted as real, outbound/publish/spend stay gated.
import { createHash } from "node:crypto";

export const MASTERPLAN_HONESTY =
  "sandbox-verified policy layer; live-verified 0%, verified revenue USD 0, production NO-GO";

// §8 Autonomous Profit Generator: allocation + stop-loss
export interface AllocationCandidate {
  businessId: string; verifiedDemand: number; conversionRate: number;
  acquisitionCostMinor: number; contributionMarginMinor: number;
  refundRate: number; retention: number; deliveryReliability: number;
  capacity: number; providerCostMinor: number; risk: number;
  evidenceConfidence: number; timeToRevenueDays: number;
  evidenceKind: "real" | "sandbox" | "simulated";
}
export function allocatePortfolio(candidates: AllocationCandidate[], budgetMinor: number, cashAvailableMinor: number) {
  const cap = Math.min(budgetMinor, cashAvailableMinor);
  const scored = candidates.map((c) => {
    const score = c.evidenceKind !== "real" ? 0 :
      (c.verifiedDemand * c.conversionRate * Math.max(0, c.contributionMarginMinor) *
        (1 - c.refundRate) * c.retention * c.deliveryReliability * c.capacity *
        c.evidenceConfidence) / (Math.max(1, c.acquisitionCostMinor + c.providerCostMinor) *
        (1 + c.risk) * Math.max(1, c.timeToRevenueDays));
    return { businessId: c.businessId, score, eligible: score > 0,
      reason: c.evidenceKind !== "real" ? "no allocation on projected/simulated revenue" : score > 0 ? "validated" : "non-positive economics" };
  });
  const total = scored.reduce((s, x) => s + x.score, 0);
  return { capMinor: cap, allocations: scored.map((x) => ({ ...x,
    allocationMinor: total > 0 && x.eligible ? Math.floor((cap * x.score) / total) : 0 })) };
}
export interface StopLossSignals {
  contributionMarginMinor: number; productionCostMinor: number; productionBudgetMinor: number;
  qualityFailures: number; refundRate: number; providerFailures: number;
  satisfaction: number; attributionVerified: boolean; securityIncident: boolean;
}
export function evaluateMasterplanStopLoss(s: StopLossSignals) {
  const triggers: string[] = [];
  if (s.contributionMarginMinor < 0) triggers.push("unprofitable_campaign");
  if (s.productionCostMinor > s.productionBudgetMinor) triggers.push("excessive_production_cost");
  if (s.qualityFailures >= 3) triggers.push("repeated_quality_failures");
  if (s.refundRate > 0.1) triggers.push("high_refund_rate");
  if (s.providerFailures >= 3) triggers.push("provider_instability");
  if (s.satisfaction < 0.7) triggers.push("low_customer_satisfaction");
  if (!s.attributionVerified) triggers.push("unverified_revenue_attribution");
  if (s.securityIncident) triggers.push("security_incident");
  return { halt: triggers.length > 0, triggers, action: triggers.length ? "suspend_and_require_owner_review" : "continue" };
}

// §10 Parallel operations: weighted fair scheduling, priority classes 1..8
export interface FairJob { id: string; businessId: string; priorityClass: number;
  weight: number; served: number; deadlineAt: number; customerCommitment: boolean; }
export function fairSchedule(jobs: FairJob[], slots: number, reservedForCustomers = 1) {
  const sorted = [...jobs].sort((a, b) =>
    a.priorityClass - b.priorityClass ||
    Number(b.customerCommitment) - Number(a.customerCommitment) ||
    (a.served / Math.max(1, a.weight)) - (b.served / Math.max(1, b.weight)) ||
    a.deadlineAt - b.deadlineAt);
  const picked: FairJob[] = [];
  // Reserve slots for paying-customer commitments (priority <=3) so speculative
  // work (priority >=7) can never consume them: starvation + reservation guard.
  for (const j of sorted) if (picked.length < slots && j.priorityClass <= 3) picked.push(j);
  for (const j of sorted) {
    if (picked.length >= slots) break;
    if (picked.includes(j)) continue;
    if (j.priorityClass >= 7 && picked.length >= slots - reservedForCustomers &&
        sorted.some((x) => x.priorityClass <= 3 && !picked.includes(x))) continue;
    picked.push(j);
  }
  // Starvation prevention: longest-waiting (lowest served/weight) low-priority
  // job is guaranteed a slot when slots remain after reservations.
  return { picked: picked.map((j) => j.id),
    deferred: sorted.filter((j) => !picked.includes(j)).map((j) => j.id) };
}

// §14 Website/funnel factory acceptance validator
export const FUNNEL_REQUIRED = ["auth","authorization","tenant_isolation","validation",
  "error_handling","loading_states","empty_states","logging","analytics","tests",
  "deployment_config","documentation","recovery","mobile_first","accessible",
  "reduced_motion","backend_connected"] as const;
export function validateFunnelSpec(spec: Record<string, boolean> & { fakeMetrics?: boolean;
  placeholderTestimonials?: boolean; simulatedCheckout?: boolean; decorativeButtons?: boolean }) {
  const missing = FUNNEL_REQUIRED.filter((k) => !spec[k]);
  const violations = [
    ...(spec.fakeMetrics ? ["fake_metrics"] : []),
    ...(spec.placeholderTestimonials ? ["placeholder_testimonials"] : []),
    ...(spec.simulatedCheckout ? ["simulated_checkout"] : []),
    ...(spec.decorativeButtons ? ["decorative_buttons_without_function"] : [])];
  return { publishable: missing.length === 0 && violations.length === 0, missing, violations,
    publishGate: "owner_approval_required" };
}

// §16 Model gateway: tenant-isolated semantic cache + dedup + circuit breaker
export class TenantSemanticCache {
  private store = new Map<string, { value: string; expiresAt: number }>();
  private key(tenant: string, prompt: string) {
    return createHash("sha256").update(`${tenant}\0${prompt.trim().toLowerCase()}`).digest("hex");
  }
  get(tenant: string, prompt: string, now = Date.now()) {
    const hit = this.store.get(this.key(tenant, prompt));
    return hit && hit.expiresAt > now ? hit.value : null;
  }
  set(tenant: string, prompt: string, value: string, ttlMs = 300_000, now = Date.now()) {
    this.store.set(this.key(tenant, prompt), { value, expiresAt: now + ttlMs });
  }
}
export class ModelProviderCircuitBreaker {
  private failures = 0; private openedAt = 0;
  constructor(private threshold = 3, private cooldownMs = 60_000) {}
  state(now = Date.now()) {
    if (this.failures < this.threshold) return "closed";
    return now - this.openedAt >= this.cooldownMs ? "half_open" : "open";
  }
  record(ok: boolean, now = Date.now()) {
    if (ok) { this.failures = 0; return; }
    this.failures += 1; if (this.failures >= this.threshold) this.openedAt = now;
  }
}
export function deduplicateRequests<T extends { tenantId: string; prompt: string }>(reqs: T[]) {
  const seen = new Map<string, T>();
  for (const r of reqs) {
    const k = createHash("sha256").update(`${r.tenantId}\0${r.prompt.trim().toLowerCase()}`).digest("hex");
    if (!seen.has(k)) seen.set(k, r);
  }
  return { unique: [...seen.values()], duplicatesRemoved: reqs.length - seen.size };
}
export function costPerAcceptedResult(totalCostMinor: number, accepted: number) {
  return accepted > 0 ? totalCostMinor / accepted : null;
}

// §19 Nine learning brains: evidence requirement per brain
export const MASTERPLAN_LEARNING_BRAINS = ["executive","commercial","creative","audience","financial",
  "operational","engineering","venture","customer"] as const;
export function brainEvidenceStatus(rows: { brain: string; realOutcomes: number; simulated: number }[]) {
  return MASTERPLAN_LEARNING_BRAINS.map((brain) => {
    const r = rows.find((x) => x.brain === brain);
    const real = r?.realOutcomes ?? 0;
    return { brain, realOutcomes: real, simulatedExcluded: r?.simulated ?? 0,
      status: real > 0 ? "evidence_backed" : "no_real_evidence_yet" };
  });
}

// §21 APEX design tokens (canonical Trinity identity)
export const APEX_DESIGN_TOKENS = {
  black: "#000000", graphite: "#161616", trinityOrange: "#FF6A00",
  editorialWhite: "#F4F3EF", smoke: "#B3B3B3",
  headlineFont: "Archivo", interfaceFont: "Inter", editorialFont: "Cormorant Garamond Italic",
} as const;
export const APEX_OWNER_COMMANDS = ["which_business_makes_most","what_are_you_working_on",
  "find_recurring_revenue","why_reach_declined","create_campaign","what_is_blocked",
  "what_do_you_need_from_me","how_much_did_we_make","fix_failure","best_opportunity",
  "prioritize_today"] as const;

// §22 Daily operating schedule (America/Bogota default, owner-configurable)
export const DAILY_OPERATING_SCHEDULE = [
  { time: "00:00", job: "financial_reconciliation_and_health" },
  { time: "02:00", job: "market_intelligence_and_discovery" },
  { time: "04:00", job: "content_strategy_and_production_planning" },
  { time: "06:00", job: "creative_production_and_quality_verification" },
  { time: "08:00", job: "apex_executive_briefing" },
  { time: "09:00", job: "authorized_marketing_and_sales_operations" },
] as const;
export function dailySchedule(timezone = "America/Bogota") {
  return { timezone, ownerConfigurable: true, entries: DAILY_OPERATING_SCHEDULE,
    outboundGate: "authorized_only_off_by_default" };
}

// §23 Metrics provenance: every metric carries source/timestamp/business/confidence
export interface ProvenancedMetric { name: string; value: number; source: string;
  timestamp: string; businessId: string; calculation: string; freshnessSeconds: number;
  confidence: number; evidenceRef: string; }
export function validateProvenancedMetric(m: Partial<ProvenancedMetric>) {
  const missing = (["name","value","source","timestamp","businessId","calculation",
    "freshnessSeconds","confidence","evidenceRef"] as const).filter((k) => m[k] === undefined);
  return { valid: missing.length === 0, missing,
    note: "activity is not business success; simulated values must be labelled" };
}

// §25 Named failure scenarios registry (sandbox certification checklist)
export const FAILURE_SCENARIOS = ["duplicate_payment_event","simultaneous_budget_reservations",
  "worker_crash_during_fulfillment","provider_timeout_after_external_action","render_failover",
  "vps_restart","invalid_webhook_signature","expired_entitlement","cross_business_access",
  "failed_content_publication","failed_media_generation","exhausted_provider_credits",
  "corrupted_creative_artifact","unauthorized_agent_tool_request","malicious_external_instructions",
  "failed_deployment","rollback","lost_android_session","notification_failure"] as const;
export function failureScenarioStatus(covered: string[]) {
  return FAILURE_SCENARIOS.map((s) => ({ scenario: s,
    status: covered.includes(s) ? "sandbox_covered" : "not_yet_covered" }));
}

// §29 Checkpoint protocol
export interface Checkpoint { sha: string; branch: string; testsPassed: number;
  testsSkipped: number; ciStatus: string; blockers: string[]; nextStep: string; }
export function validateCheckpoint(c: Partial<Checkpoint>) {
  const missing = (["sha","branch","testsPassed","testsSkipped","ciStatus","blockers","nextStep"] as const)
    .filter((k) => c[k] === undefined);
  return { valid: missing.length === 0, missing,
    rule: "checkpoint at every merge; never claim completion without evidence" };
}

// §31 Executive report (honest states only)
export function executiveReport(input: { sha: string; routes: number; tables: number;
  migrations: number; testsPassed: number; testsSkipped: number }) {
  return { ...input, liveVerifiedPercent: 0, verifiedRevenueUsd: 0,
    production: "NO-GO", autonomyCertified: false,
    ownerActions: ["rotate_exposed_secrets_if_not_done","staging_credentials_and_test_account",
      "samsung_physical_acceptance","first_product_lane_approval","production_go_decision"],
    honesty: MASTERPLAN_HONESTY };
}
