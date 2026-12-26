import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import { LIFECYCLE_GATES, type LifecycleGate } from "../revenue-engine/portfolio-autonomy.js";

/** 11-step money loop (§4) mapped onto the canonical 17 lifecycle gates. */
export const MONEY_LOOP = [
  { step: "discover", gates: ["discovery"] },
  { step: "validate", gates: ["validation", "economics"] },
  { step: "create", gates: ["authorization", "provisioning", "production"] },
  { step: "certify", gates: ["quality"] },
  { step: "launch", gates: ["funnel"] },
  { step: "distribute", gates: ["marketing", "leads"] },
  { step: "convert", gates: ["sales"] },
  { step: "collect", gates: ["verified_payment"] },
  { step: "deliver", gates: ["fulfillment", "support"] },
  { step: "optimize", gates: ["reconciliation", "learning"] },
  { step: "scale_or_stop", gates: ["scale_or_terminate"] },
] as const satisfies readonly { step: string; gates: readonly LifecycleGate[] }[];

export interface MoneyLoopEvidence {
  step: string; evidenceRef: string;
  evidenceKind: "real" | "sandbox" | "simulated" | "test_mode";
  qualityScore?: number; criticalDefects?: number; approvalGranted?: boolean;
}
/**
 * Sequential money-loop evaluator. Simulated/test-mode evidence can never
 * pass collect or scale_or_stop (a $61 test-mode order is not revenue).
 * Certify enforces the brand standard >=92 with zero critical defects.
 * Distribute/convert/scale require approval (publishing batch / outbound /
 * scale decisions stay owner-gated; hard stops unchanged).
 */
export function evaluateMoneyLoop(evidence: MoneyLoopEvidence[]) {
  const byStep = new Map(evidence.map((e) => [e.step, e]));
  const results: Array<{ step: string; passed: boolean; reason: string }> = [];
  let blocked = false;
  for (const { step } of MONEY_LOOP) {
    const e = byStep.get(step);
    if (blocked) { results.push({ step, passed: false, reason: "prior step not passed (sequential loop)" }); continue; }
    if (!e || !e.evidenceRef?.trim()) {
      results.push({ step, passed: false, reason: "no execution evidence recorded" }); blocked = true; continue;
    }
    if ((step === "collect" || step === "scale_or_stop") &&
        (e.evidenceKind === "simulated" || e.evidenceKind === "test_mode")) {
      results.push({ step, passed: false, reason: `${e.evidenceKind} evidence cannot pass ${step}; verified collected revenue stays USD 0` });
      blocked = true; continue;
    }
    if (step === "certify" && ((e.qualityScore ?? 0) < 92 || (e.criticalDefects ?? 1) > 0)) {
      results.push({ step, passed: false, reason: "brand standard: score >=92 and zero critical defects required" });
      blocked = true; continue;
    }
    if ((step === "distribute" || step === "convert" || step === "scale_or_stop") && !e.approvalGranted) {
      results.push({ step, passed: false, reason: `${step} requires owner approval (publishing/outbound/scale hard stops)` });
      blocked = true; continue;
    }
    results.push({ step, passed: true, reason: `evidence ${e.evidenceKind}` });
  }
  const passed = results.filter((r) => r.passed).length;
  return { results, passed, total: MONEY_LOOP.length,
    nextStep: MONEY_LOOP[passed]?.step ?? null,
    revenueVerified: results.find((r) => r.step === "collect")?.passed === true &&
      byStep.get("collect")?.evidenceKind === "real",
    honesty: "Loop pass in sandbox/test-mode is not live or revenue verification." };
}
export function moneyLoopGateCoverage(): { mapped: number; total: number; unmapped: string[] } {
  const mapped = new Set(MONEY_LOOP.flatMap((s) => s.gates as readonly string[]));
  const unmapped = LIFECYCLE_GATES.filter((g) => !mapped.has(g));
  return { mapped: mapped.size, total: LIFECYCLE_GATES.length, unmapped };
}

/** Workforce (§6): departments/specialists provisioned per mission, never idle fleets. */
export const WORKFORCE: Record<string, readonly string[]> = {
  executive: ["ceo","strategist","portfolio_manager","chief_of_staff"],
  research: ["trend_analyst","competitor_analyst","market_researcher","demand_validator"],
  product: ["product_architect","product_designer","pricing_specialist","packaging_specialist"],
  creative: ["creative_director","art_director","copywriter","photographer","cinematographer"],
  video: ["scriptwriter","storyboard_artist","director","editor","sound_designer"],
  engineering: ["architect","frontend_engineer","backend_engineer","database_engineer"],
  growth: ["seo_specialist","social_strategist","funnel_architect","conversion_specialist"],
  sales: ["prospect_researcher","qualification_specialist","sales_assistant"],
  customer_success: ["onboarding_specialist","support_agent","retention_specialist"],
  finance: ["cfo","cost_controller","reconciliation_agent","profitability_analyst"],
  quality: ["visual_critic","functional_tester","brand_inspector","security_auditor"],
  operations: ["infrastructure_engineer","incident_responder","scheduler","recovery_specialist"],
  learning: ["performance_analyst","experiment_designer","knowledge_curator"],
};
export interface MissionContract {
  objective: string; department: string; role: string; deliverable: string;
  businessKey: string; authorizedDataScopes: string[]; tools: string[]; models: string[];
  maxMinutes: number; maxCostCents: number; brandGuidelineRef: string;
  acceptanceCriteria: string[]; mandatoryTests: string[];
  recoveryProcedure: string; escalationRule: string; evidenceRequired: string[];
  producerId: string; verifierId: string;
}
export function validateMissionContract(m: MissionContract): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const roles = WORKFORCE[m.department];
  if (!roles) errors.push(`unknown department: ${m.department}`);
  else if (!roles.includes(m.role)) errors.push(`role ${m.role} not in department ${m.department}`);
  for (const f of ["objective","deliverable","businessKey","brandGuidelineRef","recoveryProcedure","escalationRule"] as const)
    if (!m[f]?.trim()) errors.push(`${f} required`);
  if (!m.authorizedDataScopes.length) errors.push("authorizedDataScopes required (workspace isolation)");
  if (!m.acceptanceCriteria.length) errors.push("acceptanceCriteria required");
  if (!m.mandatoryTests.length) errors.push("mandatoryTests required");
  if (!m.evidenceRequired.length) errors.push("evidenceRequired required before completion");
  if (!(m.maxMinutes > 0)) errors.push("maxMinutes must be positive");
  if (!Number.isInteger(m.maxCostCents) || m.maxCostCents < 0 || m.maxCostCents > 500)
    errors.push("maxCostCents integer 0..500 (prepaid ceiling)");
  if (m.producerId && m.producerId === m.verifierId)
    errors.push("agents never mark their own work independently verified (producer != verifier)");
  return { valid: errors.length === 0, errors };
}

/** Opportunity factory (§7): weighted score is a filter, never launch proof. */
export const OPPORTUNITY_WEIGHTS = {
  demandEvidence: 20, willingnessToPay: 20, profitPotential: 20,
  differentiation: 10, automationFeasibility: 10, distributionFeasibility: 10,
  speedToLaunch: 5, lowRisk: 5,
} as const;
export function scoreOpportunity(scores: Record<keyof typeof OPPORTUNITY_WEIGHTS, number>,
  demandEvidenceRef?: string) {
  let total = 0;
  for (const [k, w] of Object.entries(OPPORTUNITY_WEIGHTS)) {
    const v = scores[k as keyof typeof OPPORTUNITY_WEIGHTS];
    if (!(v >= 0 && v <= 100)) throw new ValidationError(`score ${k} must be 0..100`);
    total += (v * w) / 100;
  }
  const rounded = Math.round(total * 10) / 10;
  return { score: rounded,
    decision: rounded >= 85 ? "validate_demand" : rounded >= 70 ? "research_further" : "reject",
    launchAuthorized: false,
    honesty: demandEvidenceRef
      ? "Score is a preliminary filter; launch still needs genuine demand evidence + profitable acquisition proof."
      : "No demand evidence reference: score alone never authorizes launch." };
}

/** Product factory (§8): finished-output checklist; plans/manifests are not products. */
export const PRODUCT_OUTPUTS: Record<string, readonly string[]> = {
  ebook: ["edited_manuscript","original_cover","epub_or_pdf","tested_downloads"],
  course: ["lessons","videos","exercises","assessments","customer_access"],
  template_pack: ["editable_files","instructions","examples","license"],
  ai_agent: ["working_deployment","knowledge_base","tools","conversation_tests"],
  website: ["responsive_app","working_forms","analytics","deployment"],
  saas: ["authentication","backend","database","billing","onboarding","support"],
  creative_campaign: ["image_video_files","multiple_formats","campaign_copy"],
  kdp_book: ["print_ready_interior","print_ready_cover","bleed_typography_verification"],
  digital_artwork: ["high_resolution_files","provenance","usage_rights"],
  subscription_service: ["recurring_billing","entitlements","cancellation","delivery"],
};
export function evaluateProductCompleteness(type: string, present: string[],
  meta: { identity?: string; version?: string; costRecorded?: boolean; qualityScore?: number;
    customerProfile?: string; license?: string }) {
  const required = PRODUCT_OUTPUTS[type];
  if (!required) throw new ValidationError(`unknown product type: ${type}`);
  const missing = required.filter((r) => !present.includes(r));
  const metaMissing = [
    ...(!meta.identity ? ["permanent_identity"] : []),
    ...(!meta.version ? ["version_history"] : []),
    ...(!meta.costRecorded ? ["cost_record"] : []),
    ...((meta.qualityScore ?? 0) < 92 ? ["quality_score>=92"] : []),
    ...(!meta.customerProfile ? ["customer_profile"] : []),
    ...(!meta.license ? ["commercial_license"] : []),
  ];
  return { complete: missing.length === 0 && metaMissing.length === 0,
    missingOutputs: missing, missingMeta: metaMissing,
    honesty: "Metadata existence is not a finished product; artifacts must be inspected." };
}

/** Creative factory rubric (§9) — complements excellence council/gates. */
export const CREATIVE_RUBRIC = {
  artDirection: 15, emotionalImpact: 15, originality: 15, technicalExecution: 15,
  brandConsistency: 10, commercialEffectiveness: 10, compositionTypography: 10, productAccuracy: 10,
} as const;
export const AUTO_REJECT_DEFECTS = [
  "distorted_product","inconsistent_character","incorrect_typography","generation_artifacts",
  "unauthorized_ip","poor_audio","broken_motion","misleading_claims","generic_concept",
] as const;
export function scoreCreative(scores: Record<keyof typeof CREATIVE_RUBRIC, number>, defects: string[]) {
  let total = 0;
  for (const [k, w] of Object.entries(CREATIVE_RUBRIC)) {
    const v = scores[k as keyof typeof CREATIVE_RUBRIC];
    if (!(v >= 0 && v <= 100)) throw new ValidationError(`score ${k} must be 0..100`);
    total += (v * w) / 100;
  }
  const critical = defects.filter((d) => (AUTO_REJECT_DEFECTS as readonly string[]).includes(d));
  const score = Math.round(total * 10) / 10;
  return { score, criticalDefects: critical,
    accepted: score >= 92 && critical.length === 0,
    publishable: false,
    honesty: "AI score is not proof of commercial design; calibrated examples + customer data required. Publishing stays batch-approved." };
}

/**
 * GHL canonical identity (§12 / P1-12): one permanent ID per customer,
 * product, subscription, license, consent — mapped to external identities.
 * GHL reporting alone never grants entitlement; verified payment only.
 */
export type IdentityKind = "customer" | "product" | "subscription" | "license" | "consent";
export class CanonicalIdentityRegistry {
  private readonly byCanonical = new Map<string, Map<string, string>>();
  private readonly byExternal = new Map<string, string>();
  private static key(parts: string[]): string { return JSON.stringify(parts); }
  public register(workspaceId: string, kind: IdentityKind, canonicalId: string,
                  external: Record<string, string>) {
    if (!workspaceId?.trim()) throw new ValidationError("workspaceId required");
    if (!canonicalId?.trim()) throw new ValidationError("canonicalId required");
    workspaceId = workspaceId.trim(); canonicalId = canonicalId.trim();
    const key = CanonicalIdentityRegistry.key([workspaceId, kind, canonicalId]);
    const existing = new Map(this.byCanonical.get(key) ?? []);
    const pendingExternal = new Map<string, string>();
    for (const [rawSystem, rawExternalId] of Object.entries(external)) {
      const system = rawSystem?.trim(); const externalId = rawExternalId?.trim();
      if (!system) throw new ValidationError("external system required");
      if (!externalId) throw new ValidationError(`external id for ${system} required`);
      const extKey = CanonicalIdentityRegistry.key([workspaceId, kind, system, externalId]);
      const owner = this.byExternal.get(extKey) ?? pendingExternal.get(extKey);
      if (owner && owner !== canonicalId)
        throw new PolicyBlockedError(
          `identity conflict: ${system} id already mapped to another ${kind} (duplicate-contact prevention)`,
          "APPROVAL_REQUIRED", 409);
      const prior = existing.get(system);
      if (prior && prior !== externalId)
        throw new PolicyBlockedError(
          `identity conflict: ${kind} already has a different ${system} id`, "APPROVAL_REQUIRED", 409);
      existing.set(system, externalId);
      pendingExternal.set(extKey, canonicalId);
    }
    for (const [extKey, owner] of pendingExternal) this.byExternal.set(extKey, owner);
    this.byCanonical.set(key, existing);
    return { workspaceId, kind, canonicalId, external: Object.fromEntries(existing) };
  }
  public resolve(workspaceId: string, kind: IdentityKind, system: string,
                 externalId: string): string | null {
    return this.byExternal.get(CanonicalIdentityRegistry.key(
      [workspaceId?.trim() ?? "", kind, system?.trim() ?? "", externalId?.trim() ?? ""])) ?? null;
  }
  public grantEntitlement(input: { canonicalCustomerId: string; canonicalProductId: string;
    paymentEvidenceKind: "verified_payment" | "ghl_report" | "test_mode" | "simulated" }) {
    if (input.paymentEvidenceKind !== "verified_payment")
      throw new PolicyBlockedError(
        "entitlement requires verified payment evidence; GHL reporting/test/simulated never grants access",
        "APPROVAL_REQUIRED", 403);
    return { granted: true, customer: input.canonicalCustomerId, product: input.canonicalProductId };
  }
}

/** Cadence (§21): single scheduler authority; every job lease+heartbeat+retry. */
export const OPERATING_CADENCE = [
  { frequency: "event_driven", operation: "payment_verification_fulfillment" },
  { frequency: "event_driven", operation: "customer_support_incoming_leads" },
  { frequency: "continuous", operation: "security_runtime_worker_health" },
  { frequency: "every_15m", operation: "queue_recovery_critical_incidents" },
  { frequency: "hourly", operation: "cost_reconciliation_provider_health" },
  { frequency: "every_4h", operation: "opportunity_discovery_trend_analysis" },
  { frequency: "daily", operation: "business_performance_profitability" },
  { frequency: "daily", operation: "content_production_distribution" },
  { frequency: "daily", operation: "sales_pipeline_optimization" },
  { frequency: "daily", operation: "product_quality_customer_feedback" },
  { frequency: "daily", operation: "executive_morning_evening_briefings" },
  { frequency: "weekly", operation: "business_experiments_offer_evaluation" },
  { frequency: "weekly", operation: "creative_performance_benchmarking" },
  { frequency: "weekly", operation: "engineering_dependency_audit" },
  { frequency: "monthly", operation: "portfolio_capital_allocation_strategic_review" },
] as const;
export function validateCadenceJob(job: { operation: string; schedulerAuthority: string;
  executionId?: string; leaseHolder?: string; heartbeatSeconds?: number; retryPolicy?: string }) {
  const errors: string[] = [];
  if (!OPERATING_CADENCE.some((c) => c.operation === job.operation))
    errors.push(`unknown cadence operation: ${job.operation}`);
  if (!job.schedulerAuthority?.trim()) errors.push("single scheduler authority required (no duplicate execution across Render/n8n/Contabo/workers)");
  if (!job.executionId?.trim()) errors.push("unique execution identity required");
  if (!job.leaseHolder?.trim()) errors.push("lease holder required");
  if (!(job.heartbeatSeconds && job.heartbeatSeconds > 0)) errors.push("heartbeat required");
  if (!job.retryPolicy?.trim()) errors.push("retry + reconciliation policy required");
  return { valid: errors.length === 0, errors,
    adaptivity: "Cadence adapts to resources/provider limits/activity; idle businesses do not burn support infrastructure." };
}
