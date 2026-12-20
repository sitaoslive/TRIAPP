/**
 * Free-first model routing policy for Trinity (§§25–35 owner QWEN4 spec).
 *
 * This is a POLICY layer over the existing OmniRoute gateway
 * (http-adapters.ts) and CanonicalModelGateway (model-gateway.ts) — not a
 * competing gateway and not a second routing authority for execution. It
 * decides, explainably, which already-registered candidate may be used
 * under free-first / budget / privacy / capability constraints, and records
 * why. It performs no network calls and never consumes NeoKens or any paid
 * route silently.
 *
 * Hard rules encoded here:
 *  - verified free quota > self-hosted > included/subscription > NeoKens
 *    ONLY when explicitly authorized;
 *  - unknown price is NOT zero and is never routable under free-first;
 *  - paid fallback is rejected by default (AI_PAID_FALLBACK_ENABLED=false,
 *    AI_DAILY_BUDGET_USD=0);
 *  - quota/budget exhaustion => queue / fall back to free / notify owner,
 *    never silent spend;
 *  - Qwen4 preferred for suitable complex reasoning within budget, not for
 *    trivial tasks;
 *  - bounded context/output/timeout; raw reasoning traces are never
 *    persisted in routing records;
 *  - broker credentials / secrets are never valid routing context and are
 *    inaccessible to models.
 */
import {
  QWEN4_MODEL_ID,
  QWEN4_REGISTRY_ENTRY,
  type ReasoningEffort,
} from "./qwen4.js";

export type CostClass = "verified_free" | "self_hosted" | "included" | "neokens" | "paid" | "unknown";
export type TaskComplexity = "trivial" | "standard" | "complex" | "critical";
export type PrivacyTier = "public" | "internal" | "confidential" | "highly_restricted";
export type CandidateHealth = "available" | "degraded" | "unavailable" | "disabled" | "not_configured" | "registered";

const COST_CLASS_RANK: Record<CostClass, number> = {
  verified_free: 0,
  self_hosted: 1,
  included: 2,
  neokens: 3,
  paid: 4,
  unknown: 99,
};
const PRIVACY_RANK: Record<PrivacyTier, number> = { public: 0, internal: 1, confidential: 2, highly_restricted: 3 };

export interface RouteCandidate {
  id: string;
  provider: string;
  modelId: string;
  costClass: CostClass;
  /** null = unknown price. Unknown is never treated as 0. */
  estimatedCostCentsPerCall: number | null;
  /** Remaining verified free calls; null = no verified free quota. */
  freeQuotaRemaining: number | null;
  health: CandidateHealth;
  contextTokens: number;
  supportsTools: boolean;
  supportsStructuredOutput: boolean;
  supportsVision: boolean;
  /** 0..1 observed reliability; null = unmeasured. */
  toolReliability: number | null;
  latencyMsP50: number | null;
  maxPrivacyTier: PrivacyTier;
  commercialRightsVerified: boolean;
  reasoningEfforts: readonly ReasoningEffort[];
  isQwen4?: boolean;
}

export interface RoutingPolicy {
  freeFirst: boolean;
  paidFallbackEnabled: boolean;
  dailyBudgetUsd: number;
  spentTodayUsd: number;
  /** NeoKens may be consumed ONLY when this explicit authorization is true. */
  neokensExplicitlyAuthorized: boolean;
  onExhaustion: "queue" | "notify" | "queue_and_notify";
}

export const DEFAULT_ROUTING_POLICY: RoutingPolicy = {
  freeFirst: true,
  paidFallbackEnabled: false,
  dailyBudgetUsd: 0,
  spentTodayUsd: 0,
  neokensExplicitlyAuthorized: false,
  onExhaustion: "queue_and_notify",
};

export interface RoutingRequest {
  taskId: string;
  complexity: TaskComplexity;
  requiredContextTokens: number;
  maxOutputTokens: number;
  timeoutMs: number;
  requireTools?: boolean;
  requireStructuredOutput?: boolean;
  requireVision?: boolean;
  privacyTier: PrivacyTier;
  requireCommercialRights?: boolean;
  preferredReasoningEffort?: ReasoningEffort;
  /** Manual override candidate id (control center); still policy-checked. */
  manualCandidateId?: string;
}

export interface ReasoningBudget {
  effort: ReasoningEffort;
  maxContextTokens: number;
  maxOutputTokens: number;
  timeoutMs: number;
  /** Raw reasoning traces must never be persisted. */
  persistRawReasoning: false;
  compatibilityNote: string;
}

export interface RoutingDecision {
  taskId: string;
  outcome: "selected" | "queued" | "notify_owner" | "rejected";
  selectedCandidateId: string | null;
  selectedModelId: string | null;
  explanation: string[];
  rejected: Array<{ candidateId: string; reasons: string[] }>;
  reasoningBudget: ReasoningBudget | null;
  estimatedCostCents: number | null;
  /** Explainable record; contains no prompts, secrets or raw reasoning. */
  record: Record<string, unknown>;
}

const EFFORT_ORDER: readonly ReasoningEffort[] = ["off", "low", "high", "xhigh"];

/** Adaptive reasoning: trivial tasks get off/low; xhigh only for complex/critical. */
export function selectReasoningEffort(req: RoutingRequest): ReasoningEffort {
  const wanted = req.preferredReasoningEffort;
  if (req.complexity === "trivial") return wanted === "off" || wanted === "low" ? wanted : "low";
  if (req.complexity === "standard") return wanted && wanted !== "xhigh" ? wanted : "high";
  return wanted ?? "high"; // complex/critical may use xhigh when requested
}

export function reasoningBudgetFor(req: RoutingRequest, candidate: RouteCandidate): ReasoningBudget | { error: string } {
  const wanted = selectReasoningEffort(req);
  let effort = wanted;
  let note = `reasoning_effort=${wanted} supported by ${candidate.modelId}`;
  if (!candidate.reasoningEfforts.includes(wanted)) {
    // Downgrade to the strongest supported effort at or below the request;
    // never silently upgrade cost/latency beyond what was asked.
    const supported = EFFORT_ORDER.filter(
      (e) => candidate.reasoningEfforts.includes(e) && EFFORT_ORDER.indexOf(e) <= EFFORT_ORDER.indexOf(wanted),
    );
    const downgraded = supported[supported.length - 1];
    if (!downgraded) {
      return { error: `${candidate.modelId} supports none of reasoning efforts <= ${wanted} (supports: ${candidate.reasoningEfforts.join(",") || "none"})` };
    }
    effort = downgraded;
    note = `reasoning_effort downgraded ${wanted} -> ${downgraded} for provider compatibility with ${candidate.modelId}`;
  }
  return {
    effort,
    maxContextTokens: Math.min(req.requiredContextTokens, candidate.contextTokens, 1_048_576),
    maxOutputTokens: Math.min(req.maxOutputTokens, 131_072),
    timeoutMs: Math.min(Math.max(req.timeoutMs, 1_000), 600_000),
    persistRawReasoning: false,
    compatibilityNote: note,
  };
}

function candidateRejectionReasons(
  c: RouteCandidate,
  req: RoutingRequest,
  policy: RoutingPolicy,
): string[] {
  const reasons: string[] = [];
  if (c.health === "disabled" || c.health === "not_configured" || c.health === "registered") {
    reasons.push(`health=${c.health} (not capability-tested/available)`);
  }
  if (c.health === "unavailable") reasons.push("health=unavailable");
  if (c.costClass === "unknown" || c.estimatedCostCentsPerCall === null) {
    reasons.push("unknown price is not zero; not routable under free-first policy");
  }
  if (c.costClass === "verified_free" && (c.freeQuotaRemaining === null || c.freeQuotaRemaining <= 0)) {
    reasons.push("verified free quota exhausted or unverified");
  }
  const isPaid = c.costClass === "paid" || c.costClass === "neokens" || (c.estimatedCostCentsPerCall ?? 0) > 0;
  if (c.costClass === "neokens" && !policy.neokensExplicitlyAuthorized) {
    reasons.push("NeoKens requires explicit owner authorization; never consumed silently");
  }
  if (isPaid && c.costClass !== "neokens") {
    if (!policy.paidFallbackEnabled) reasons.push("paid fallback disabled by default (AI_PAID_FALLBACK_ENABLED=false)");
    if (policy.dailyBudgetUsd <= 0) reasons.push("AI_DAILY_BUDGET_USD=0: no paid inference authorized");
  }
  if (isPaid && policy.dailyBudgetUsd > 0 && policy.spentTodayUsd >= policy.dailyBudgetUsd) {
    reasons.push("daily AI budget exhausted");
  }
  if (req.requiredContextTokens > c.contextTokens) reasons.push(`context ${c.contextTokens} < required ${req.requiredContextTokens}`);
  if (req.requireTools && !c.supportsTools) reasons.push("tool calling required but unsupported/unverified");
  if (req.requireTools && c.toolReliability !== null && c.toolReliability < 0.8) reasons.push(`tool reliability ${c.toolReliability} below 0.8 floor`);
  if (req.requireStructuredOutput && !c.supportsStructuredOutput) reasons.push("structured output required but unsupported/unverified");
  if (req.requireVision && !c.supportsVision) reasons.push("vision understanding required but unsupported");
  if (PRIVACY_RANK[req.privacyTier] > PRIVACY_RANK[c.maxPrivacyTier]) reasons.push(`privacy tier ${req.privacyTier} exceeds candidate max ${c.maxPrivacyTier}`);
  if (req.requireCommercialRights && !c.commercialRightsVerified) reasons.push("commercial rights not verified");
  return reasons;
}

function scoreCandidate(c: RouteCandidate, req: RoutingRequest): number {
  let score = COST_CLASS_RANK[c.costClass] * 100;
  if (c.health === "degraded") score += 25;
  if (c.latencyMsP50 !== null) score += Math.min(20, c.latencyMsP50 / 1000);
  if (req.requireTools && c.toolReliability !== null) score -= c.toolReliability * 10;
  const qwen4 = c.isQwen4 === true || c.modelId === QWEN4_MODEL_ID;
  if (qwen4 && (req.complexity === "complex" || req.complexity === "critical")) score -= 40; // preferred for suitable complex reasoning
  if (qwen4 && req.complexity === "trivial") score += 60; // not for trivial tasks
  if (qwen4 && req.requiredContextTokens > 200_000) score -= 15; // long-context strength
  return score;
}

/** Strip anything that must never enter a persisted routing record. */
export function sanitizeRoutingRecord(input: Record<string, unknown>): Record<string, unknown> {
  const banned = /reasoning|prompt|secret|token|api[_-]?key|credential|password|broker/i;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (banned.test(k)) continue;
    out[k] = v;
  }
  return out;
}

export function routeModel(
  req: RoutingRequest,
  candidates: readonly RouteCandidate[],
  policy: RoutingPolicy = DEFAULT_ROUTING_POLICY,
): RoutingDecision {
  const rejected: RoutingDecision["rejected"] = [];
  const eligible: RouteCandidate[] = [];
  for (const c of candidates) {
    const reasons = candidateRejectionReasons(c, req, policy);
    if (reasons.length > 0) rejected.push({ candidateId: c.id, reasons });
    else eligible.push(c);
  }

  const finish = (
    outcome: RoutingDecision["outcome"],
    selected: RouteCandidate | null,
    explanation: string[],
    budget: ReasoningBudget | null,
  ): RoutingDecision => ({
    taskId: req.taskId,
    outcome,
    selectedCandidateId: selected?.id ?? null,
    selectedModelId: selected?.modelId ?? null,
    explanation,
    rejected,
    reasoningBudget: budget,
    estimatedCostCents: selected ? selected.estimatedCostCentsPerCall : null,
    record: sanitizeRoutingRecord({
      taskId: req.taskId,
      outcome,
      selectedCandidateId: selected?.id ?? null,
      selectedModelId: selected?.modelId ?? null,
      costClass: selected?.costClass ?? null,
      estimatedCostCents: selected?.estimatedCostCentsPerCall ?? null,
      complexity: req.complexity,
      explanation: explanation.join("; "),
      decidedAt: new Date().toISOString(),
    }),
  });

  if (req.manualCandidateId) {
    const manual = eligible.find((c) => c.id === req.manualCandidateId);
    if (!manual) {
      return finish("rejected", null, [`manual candidate ${req.manualCandidateId} is not eligible under policy; manual mode never overrides budget/privacy/free-first gates`], null);
    }
    const budget = reasoningBudgetFor(req, manual);
    if ("error" in budget) return finish("rejected", null, [budget.error], null);
    return finish("selected", manual, [`manual selection ${manual.modelId} passed all policy gates`, budget.compatibilityNote], budget);
  }

  if (eligible.length === 0) {
    const exhausted = rejected.some((r) => r.reasons.some((x) => /quota|budget/.test(x)));
    if (exhausted) {
      const outcome = policy.onExhaustion === "notify" ? "notify_owner" : "queued";
      return finish(outcome, null, [
        "free quota / budget exhausted: queue and notify owner; no silent paid or NeoKens consumption",
        "fall back to a verified free route when quota resets, or await explicit owner authorization",
      ], null);
    }
    return finish("rejected", null, ["no eligible candidate under free-first policy; see rejected reasons"], null);
  }

  const sorted = [...eligible].sort((a, b) => scoreCandidate(a, req) - scoreCandidate(b, req));
  for (const candidate of sorted) {
    const budget = reasoningBudgetFor(req, candidate);
    if ("error" in budget) {
      rejected.push({ candidateId: candidate.id, reasons: [budget.error] });
      continue;
    }
    const qwen4 = candidate.isQwen4 === true || candidate.modelId === QWEN4_MODEL_ID;
    return finish("selected", candidate, [
      `selected ${candidate.modelId} via ${candidate.provider} (costClass=${candidate.costClass}, est=${candidate.estimatedCostCentsPerCall}c) under free-first=${policy.freeFirst}`,
      qwen4 && (req.complexity === "complex" || req.complexity === "critical")
        ? "Qwen4 preferred for suitable complex reasoning within budget"
        : qwen4
          ? "Qwen4 selected as eligible free route; trivial tasks normally prefer smaller routine models"
          : "free-first ordering: verified free > self-hosted > included > authorized NeoKens",
      budget.compatibilityNote,
    ], budget);
  }
  return finish("rejected", null, ["all eligible candidates failed reasoning-effort compatibility"], null);
}

/** Failover: re-route excluding a failed candidate; only to eligible (free-first) routes. */
export function failoverRoute(
  req: RoutingRequest,
  candidates: readonly RouteCandidate[],
  failedCandidateId: string,
  policy: RoutingPolicy = DEFAULT_ROUTING_POLICY,
): RoutingDecision {
  const decision = routeModel(req, candidates.filter((c) => c.id !== failedCandidateId), policy);
  decision.explanation.unshift(`failover from ${failedCandidateId}: re-routed under same free-first policy (no silent paid escalation)`);
  return decision;
}

/* ------------------------------------------------------------------ */
/* Usage / budget accounting                                           */
/* ------------------------------------------------------------------ */

export interface UsageEntry {
  taskId: string;
  candidateId: string;
  costClass: CostClass;
  costCents: number;
  inputTokens: number;
  outputTokens: number;
  at: string;
}

export class AiUsageLedger {
  private readonly entries: UsageEntry[] = [];
  public constructor(private readonly policy: RoutingPolicy = DEFAULT_ROUTING_POLICY) {}

  public spentTodayUsd(now = new Date()): number {
    const day = now.toISOString().slice(0, 10);
    return this.entries.filter((e) => e.at.startsWith(day)).reduce((s, e) => s + e.costCents, 0) / 100;
  }

  /** Returns exhaustion action instead of ever silently spending. */
  public record(entry: UsageEntry): { accepted: boolean; action: "ok" | "queue" | "notify_owner" | "queue_and_notify"; reason: string } {
    if (entry.costCents > 0) {
      if (!this.policy.paidFallbackEnabled && entry.costClass !== "neokens") {
        return { accepted: false, action: "notify_owner", reason: "paid usage rejected: paid fallback disabled by default" };
      }
      if (entry.costClass === "neokens" && !this.policy.neokensExplicitlyAuthorized) {
        return { accepted: false, action: "notify_owner", reason: "NeoKens usage rejected: no explicit authorization" };
      }
      if (this.spentTodayUsd(new Date(entry.at)) + entry.costCents / 100 > this.policy.dailyBudgetUsd) {
        return { accepted: false, action: this.policy.onExhaustion === "notify" ? "notify_owner" : "queue_and_notify", reason: "daily AI budget would be exceeded; queue/notify, never silent spend" };
      }
    }
    this.entries.push(entry);
    return { accepted: true, action: "ok", reason: "recorded" };
  }

  public summary(now = new Date()): { calls: number; freeCalls: number; spentTodayUsd: number; dailyBudgetUsd: number } {
    return {
      calls: this.entries.length,
      freeCalls: this.entries.filter((e) => e.costCents === 0).length,
      spentTodayUsd: this.spentTodayUsd(now),
      dailyBudgetUsd: this.policy.dailyBudgetUsd,
    };
  }
}

/* ------------------------------------------------------------------ */
/* Multi-model collaboration pipeline descriptor                       */
/* ------------------------------------------------------------------ */

export interface PipelineStep {
  stage: "hermes_evidence" | "qwen4_analysis" | "coding_model" | "deterministic_engine" | "sentinel" | "apex" | "nexus";
  role: string;
  maxSteps: number;
}

export const MULTI_MODEL_PIPELINE: readonly PipelineStep[] = [
  { stage: "hermes_evidence", role: "Gather and cite evidence; untrusted content stays data", maxSteps: 3 },
  { stage: "qwen4_analysis", role: "Complex reasoning/analysis when eligible under free-first policy", maxSteps: 2 },
  { stage: "coding_model", role: "Bounded code generation/editing where applicable", maxSteps: 3 },
  { stage: "deterministic_engine", role: "Deterministic computation/validation; source of numeric truth (paper-only quant)", maxSteps: 1 },
  { stage: "sentinel", role: "Independent quality/security/evidence verification", maxSteps: 2 },
  { stage: "apex", role: "Executive decision within owner authorization", maxSteps: 1 },
  { stage: "nexus", role: "Durable orchestration, state and audit record", maxSteps: 1 },
];

export function validatePipeline(steps: readonly PipelineStep[] = MULTI_MODEL_PIPELINE): { valid: boolean; issues: string[]; llmAgreementIsCorrectness: false } {
  const issues: string[] = [];
  const total = steps.reduce((s, x) => s + x.maxSteps, 0);
  if (total > 16) issues.push(`pipeline step budget ${total} exceeds bounded limit 16 (no unbounded agent loops)`);
  const stages = steps.map((s) => s.stage);
  for (const required of ["deterministic_engine", "sentinel"] as const) {
    if (!stages.includes(required)) issues.push(`pipeline missing mandatory ${required} stage`);
  }
  if (stages.indexOf("deterministic_engine") > stages.indexOf("sentinel")) {
    issues.push("deterministic engine must run before SENTINEL verification");
  }
  // Agreement between LLMs is never evidence of correctness; deterministic
  // validation + SENTINEL evidence checks decide.
  return { valid: issues.length === 0, issues, llmAgreementIsCorrectness: false };
}

/* ------------------------------------------------------------------ */
/* Business availability registry                                      */
/* ------------------------------------------------------------------ */

export interface BusinessAvailability {
  business: string;
  qwen4Status: "not_configured";
  suitableUses: readonly string[];
  visionUnderstanding: boolean;
  imageGeneration: false;
  notes: string;
}

export const BUSINESS_AVAILABILITY: readonly BusinessAvailability[] = [
  "Quant", "Press", "Digital", "Automate", "Creative Studio", "Social Planner", "TRI Chat",
].map((business) => ({
  business,
  qwen4Status: "not_configured" as const,
  suitableUses: ["complex reasoning", "long-context synthesis", "multilingual drafting", "vision understanding"],
  visionUnderstanding: true,
  imageGeneration: false as const,
  notes: `${business}: Qwen4 registered but not_configured until authorized endpoint + pinned revision + capability tests; vision understanding != image generation; quant remains paper-only`,
}));

/* ------------------------------------------------------------------ */
/* Routing-context secret guard                                        */
/* ------------------------------------------------------------------ */

const SECRET_KEY_RE = /(api[_-]?key|secret|password|credential|broker|private[_-]?key|access[_-]?token|hf_token)/i;
const SECRET_VALUE_RE = /\b(sk-[A-Za-z0-9_-]{16,}|hf_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16})\b/;

/**
 * Models must never receive broker credentials or secrets. Any routing
 * context carrying secret-shaped keys/values is rejected outright.
 */
export function validateRoutingContext(context: Record<string, unknown>): { valid: boolean; violations: string[] } {
  const violations: string[] = [];
  const walk = (value: unknown, path: string): void => {
    if (typeof value === "string" && SECRET_VALUE_RE.test(value)) {
      violations.push(`${path}: secret-shaped value must never enter model/routing context`);
    } else if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (SECRET_KEY_RE.test(k)) violations.push(`${path}.${k}: credential material is inaccessible to models`);
        walk(v, `${path}.${k}`);
      }
    }
  };
  walk(context, "context");
  return { valid: violations.length === 0, violations };
}

/* ------------------------------------------------------------------ */
/* Model control-center state payload                                  */
/* ------------------------------------------------------------------ */

export interface ControlCenterState {
  mode: "auto" | "manual";
  qwen4: {
    modelId: string;
    availability: string;
    health: string;
    lifecycle: string;
    connected: boolean;
    freeQuotaVerified: boolean;
    revisionPinned: boolean;
    lastVerifiedAt: string;
  };
  currentModel: string | null;
  routingExplanation: string[];
  reasoningEffort: ReasoningEffort | null;
  usage: { calls: number; freeCalls: number; spentTodayUsd: number; dailyBudgetUsd: number };
  paidFallbackEnabled: boolean;
  neokensExplicitlyAuthorized: boolean;
  providerStatus: Array<{ provider: string; candidates: number; eligible: number }>;
  businesses: readonly BusinessAvailability[];
}

export function buildControlCenterState(opts: {
  mode: "auto" | "manual";
  candidates: readonly RouteCandidate[];
  lastDecision?: RoutingDecision | null;
  ledger?: AiUsageLedger;
  policy?: RoutingPolicy;
  qwen4Connected?: boolean;
  qwen4RevisionPinned?: boolean;
}): ControlCenterState {
  const policy = opts.policy ?? DEFAULT_ROUTING_POLICY;
  const providers = new Map<string, { provider: string; candidates: number; eligible: number }>();
  for (const c of opts.candidates) {
    const row = providers.get(c.provider) ?? { provider: c.provider, candidates: 0, eligible: 0 };
    row.candidates += 1;
    if (c.health === "available" || c.health === "degraded") row.eligible += 1;
    providers.set(c.provider, row);
  }
  return {
    mode: opts.mode,
    qwen4: {
      modelId: QWEN4_MODEL_ID,
      availability: QWEN4_REGISTRY_ENTRY.availability,
      health: QWEN4_REGISTRY_ENTRY.health,
      lifecycle: QWEN4_REGISTRY_ENTRY.lifecycle,
      connected: opts.qwen4Connected === true,
      freeQuotaVerified: QWEN4_REGISTRY_ENTRY.freeQuota.verified,
      revisionPinned: opts.qwen4RevisionPinned === true,
      lastVerifiedAt: QWEN4_REGISTRY_ENTRY.lastVerifiedAt,
    },
    currentModel: opts.lastDecision?.selectedModelId ?? null,
    routingExplanation: opts.lastDecision?.explanation ?? ["no routing decision yet; Qwen4 not_configured"],
    reasoningEffort: opts.lastDecision?.reasoningBudget?.effort ?? null,
    usage: (opts.ledger ?? new AiUsageLedger(policy)).summary(),
    paidFallbackEnabled: policy.paidFallbackEnabled,
    neokensExplicitlyAuthorized: policy.neokensExplicitlyAuthorized,
    providerStatus: [...providers.values()],
    businesses: BUSINESS_AVAILABILITY,
  };
}
