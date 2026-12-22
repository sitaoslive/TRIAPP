import { ValidationError } from "../../errors/app-error.js";
import type { QualityClassification } from "./critic-council.js";

/**
 * Excellence §20 provisioning checklist, §21 APEX Creative Command Center
 * intent planning, §24 production certification, §25 benchmark suite.
 * Benchmark fixtures are synthetic and labelled as such; they calibrate
 * the deterministic machinery, never claim live/premium quality.
 */

export const BENCHMARK_TASKS = [
  "luxury_product_image", "cinematic_product_commercial",
  "consistent_animated_character", "comedy_podcast_episode",
  "premium_landing_page", "functional_saas_application",
  "digital_educational_product", "customer_service_voice_agent",
  "brand_identity_package", "social_media_campaign",
] as const;
export type BenchmarkTask = (typeof BENCHMARK_TASKS)[number];

export interface BenchmarkFixture {
  benchmarkId: string;
  task: BenchmarkTask;
  fixtureKind: "synthetic_sandbox";
  acceptanceCriteria: string[];
  minimumClassification: QualityClassification;
  expertReviewed: false;
  note: string;
}

export function benchmarkSuite(): BenchmarkFixture[] {
  return BENCHMARK_TASKS.map((task) => ({
    benchmarkId: `benchmark.${task}.v1`,
    task,
    fixtureKind: "synthetic_sandbox" as const,
    acceptanceCriteria: [
      "council aggregate with all 12 roles and SENTINEL verdict",
      "zero critical defects",
      "production data contract complete with license and attribution",
      "actual cost recorded within reservation",
    ],
    minimumClassification: "premium_candidate" as const,
    expertReviewed: false as const,
    note: "synthetic sandbox fixture; expert-reviewed reference outcomes are an owner calibration gate, not claimed here",
  }));
}

export function evaluateBenchmarkRegression(input: {
  benchmarkId: string;
  baselineScore: number;
  candidateScore: number;
  maxRegressionPoints?: number;
}): { regression: boolean; delta: number; reasons: string[] } {
  if (!benchmarkSuite().some((b) => b.benchmarkId === input.benchmarkId)) {
    throw new ValidationError(`unknown benchmark ${input.benchmarkId}`);
  }
  const delta = Number((input.candidateScore - input.baselineScore).toFixed(2));
  const max = input.maxRegressionPoints ?? 2;
  return {
    regression: delta < -max,
    delta,
    reasons: delta < -max
      ? [`candidate regresses ${Math.abs(delta)} points beyond allowed ${max}; promotion blocked`]
      : ["no benchmark regression beyond tolerance"],
  };
}

/* ---------------- §24 Automated production certification ---------------- */

export interface CertificationInput {
  sourceAssetsExist: boolean;
  brandDnaValid: boolean;
  promptVersionsApproved: boolean;
  providerConnectivityVerified: boolean;
  budgetAuthorized: boolean;
  artifactsInspectable: boolean;
  classification: QualityClassification;
  criticalDefects: string[];
  licensingValid: boolean;
  customerRequirementsSatisfied: boolean;
  deliveryFormatCorrect: boolean;
  actualCostRecorded: boolean;
  calibrated: boolean;
}

export function certifyProduction(input: CertificationInput): {
  certified: boolean; level: "sandbox_certified" | "not_certified"; checks: Array<{ check: string; passed: boolean }>; reasons: string[];
} {
  const checks = [
    { check: "source_assets_exist", passed: input.sourceAssetsExist },
    { check: "brand_dna_valid", passed: input.brandDnaValid },
    { check: "prompt_versions_approved", passed: input.promptVersionsApproved },
    { check: "provider_connectivity_verified", passed: input.providerConnectivityVerified },
    { check: "budget_authorized", passed: input.budgetAuthorized },
    { check: "artifacts_inspectable", passed: input.artifactsInspectable },
    { check: "quality_gate_premium_or_flagship", passed: input.classification === "premium_candidate" || input.classification === "flagship_candidate" },
    { check: "critical_defects_absent", passed: input.criticalDefects.length === 0 },
    { check: "licensing_valid", passed: input.licensingValid },
    { check: "customer_requirements_satisfied", passed: input.customerRequirementsSatisfied },
    { check: "delivery_format_correct", passed: input.deliveryFormatCorrect },
    { check: "actual_cost_recorded", passed: input.actualCostRecorded },
    { check: "scoring_calibrated", passed: input.calibrated },
  ];
  const failed = checks.filter((c) => !c.passed).map((c) => c.check);
  return {
    certified: failed.length === 0,
    level: failed.length === 0 ? "sandbox_certified" : "not_certified",
    checks,
    reasons: failed.length ? [`failed checks: ${failed.join(", ")}`] : ["all §24 checks pass at sandbox level; live certification requires commissioned providers and owner GO"],
  };
}

/* ---------------- §20 Provisioning + §21 Command Center ---------------- */

export const PROVISIONING_ITEMS = [
  "business_dna", "audience_intelligence", "brand_identity", "product_strategy",
  "expert_prompt_configurations", "production_workflows", "quality_rubrics",
  "reference_requirements", "model_recipes", "marketing_strategy",
  "sales_workflows", "customer_delivery", "learning_loops",
] as const;

export function provisioningPlan(input: { businessId: string; existing: string[] }): {
  businessId: string; reuse: string[]; toProvision: string[]; inheritsCertifiedInfrastructure: true;
} {
  if (!input.businessId.trim()) throw new ValidationError("businessId required");
  const existing = new Set(input.existing);
  return {
    businessId: input.businessId,
    reuse: PROVISIONING_ITEMS.filter((i) => existing.has(i)),
    toProvision: PROVISIONING_ITEMS.filter((i) => !existing.has(i)),
    inheritsCertifiedInfrastructure: true,
  };
}

export type CommandIntent =
  | "create_campaign" | "luxury_image" | "cinematic_commercial"
  | "digital_product" | "website_experience" | "character_universe"
  | "improve_quality" | "explain_rejection" | "best_creative_direction"
  | "most_profitable_workflow" | "unknown";

const INTENT_PATTERNS: Array<{ intent: CommandIntent; pattern: RegExp; workflow: string }> = [
  { intent: "explain_rejection", pattern: /why.*(reject|rejected)|explain.*rejection/i, workflow: "council-verdict-explanation" },
  { intent: "best_creative_direction", pattern: /best.*(creative|performing) direction/i, workflow: "commercial-learning-review" },
  { intent: "most_profitable_workflow", pattern: /most profitable.*workflow/i, workflow: "commercial-learning-review" },
  { intent: "improve_quality", pattern: /improve.*quality/i, workflow: "correction-engine" },
  { intent: "cinematic_commercial", pattern: /cinematic|commercial.*\d+\s*(s|second)|video/i, workflow: "cinematic-video-factory" },
  { intent: "luxury_image", pattern: /luxury.*(image|campaign)|image.*luxury/i, workflow: "premium-image-factory" },
  { intent: "digital_product", pattern: /digital product|ebook|course/i, workflow: "digital-product-excellence" },
  { intent: "website_experience", pattern: /website|landing page/i, workflow: "website-excellence" },
  { intent: "character_universe", pattern: /character universe|original character/i, workflow: "creative-dna-character" },
  { intent: "create_campaign", pattern: /campaign/i, workflow: "concept-laboratory" },
];

/**
 * §21: owner speaks naturally; APEX plans. Deterministic intent planning
 * only — execution delegates to NEXUS/cinema/creative pipelines, SENTINEL
 * verification is always requested, publishing stays batch-approval.
 */
export function planCommand(input: { utterance: string; businessId?: string }): {
  intent: CommandIntent; workflow: string | null; steps: string[];
  missingEssentialInputs: string[]; requiresSentinel: true; publishing: "batch_approval_only";
} {
  const match = INTENT_PATTERNS.find((p) => p.pattern.test(input.utterance));
  const missing: string[] = [];
  if (!input.businessId?.trim()) missing.push("businessId (to retrieve Creative DNA)");
  if (!match) missing.push("recognizable production objective");
  return {
    intent: match?.intent ?? "unknown",
    workflow: match?.workflow ?? null,
    steps: match ? [
      "retrieve business Creative DNA", "identify missing essential information",
      "assemble expert prompts via 14-layer compiler", "reserve authorized budget (USD 5/day ceiling)",
      "delegate execution through NEXUS", "coordinate production",
      "request SENTINEL verification", "present accepted outputs or explain blockers",
    ] : ["ask owner to clarify objective"],
    missingEssentialInputs: missing,
    requiresSentinel: true,
    publishing: "batch_approval_only",
  };
}
