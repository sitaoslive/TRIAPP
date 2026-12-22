import { ValidationError } from "../../errors/app-error.js";

/**
 * Excellence §17 model recipes, §22 production data contract, §23 parallel
 * production planner. Free-first and fail-closed: uncommissioned providers
 * are never selected, paid steps need explicit budget authorization inside
 * the USD 5/day prepaid ceiling, deterministic tools win where reliable.
 * Canonical routing stays in providers/model-gateway + AI Optimizer; these
 * recipes describe production usage, they do not route live traffic.
 */

export interface ModelRecipe {
  recipeId: string;
  provider: string;
  model: string;
  capabilities: string[];
  optimalInputFormat: string;
  referenceRequirements: string[];
  promptSyntax: string;
  negativeInstructionsSupported: boolean;
  outputSettings: Record<string, string>;
  knownWeaknesses: string[];
  costCentsPerUnit: number;
  latencyClass: "deterministic" | "fast" | "standard" | "slow";
  /** Measured only; null until real production data exists. */
  historicalQualityScore: number | null;
  fallbackRecipeId: string | null;
  deterministic: boolean;
  commissioned: boolean;
}

export const SEED_MODEL_RECIPES: ModelRecipe[] = [
  {
    recipeId: "recipe.deterministic.ffmpeg-post", provider: "local", model: "ffmpeg",
    capabilities: ["timeline_assembly", "audio_mixing", "subtitle_rendering", "color_transform", "multi_format_export", "thumbnail"],
    optimalInputFormat: "project manifest + source assets", referenceRequirements: ["source asset ids"],
    promptSyntax: "none (deterministic)", negativeInstructionsSupported: false,
    outputSettings: { reproducibility: "manifest-pinned" }, knownWeaknesses: ["no generative repair"],
    costCentsPerUnit: 0, latencyClass: "deterministic", historicalQualityScore: null,
    fallbackRecipeId: null, deterministic: true, commissioned: true,
  },
  {
    recipeId: "recipe.deterministic.typography", provider: "local", model: "deterministic-design-tools",
    capabilities: ["typography_integration", "brand_overlay", "end_card", "platform_safe_crop"],
    optimalInputFormat: "brand DNA + approved assets", referenceRequirements: ["brand DNA version"],
    promptSyntax: "none (deterministic)", negativeInstructionsSupported: false,
    outputSettings: { text: "exact" }, knownWeaknesses: ["requires approved brand assets"],
    costCentsPerUnit: 0, latencyClass: "deterministic", historicalQualityScore: null,
    fallbackRecipeId: null, deterministic: true, commissioned: true,
  },
  {
    recipeId: "recipe.free-first.text", provider: "omniroute", model: "free-first-routed",
    capabilities: ["scriptwriting", "copywriting", "concept_planning", "critique_draft"],
    optimalInputFormat: "compiled 14-layer prompt", referenceRequirements: ["prompt registry version"],
    promptSyntax: "layered sections", negativeInstructionsSupported: true,
    outputSettings: { format: "structured_json" }, knownWeaknesses: ["quality varies by routed model; council inspection required"],
    costCentsPerUnit: 0, latencyClass: "standard", historicalQualityScore: null,
    fallbackRecipeId: null, deterministic: false, commissioned: false,
  },
  {
    recipeId: "recipe.premium.image", provider: "authorized-image-provider", model: "owner-commissioned-only",
    capabilities: ["reference_guided_image", "product_photography", "luxury_advertising", "inpainting", "outpainting"],
    optimalInputFormat: "structured image prompt spec + approved references",
    referenceRequirements: ["approved product/character references", "rights status"],
    promptSyntax: "structured spec (cinema/providers buildStructuredImagePrompt)",
    negativeInstructionsSupported: true, outputSettings: { export: "final graded asset + checksum" },
    knownWeaknesses: ["text rendering unreliable: use deterministic typography", "geometry drift without references"],
    costCentsPerUnit: 0, latencyClass: "slow", historicalQualityScore: null,
    fallbackRecipeId: "recipe.deterministic.typography", deterministic: false, commissioned: false,
  },
  {
    recipeId: "recipe.premium.video", provider: "authorized-video-provider", model: "owner-commissioned-only",
    capabilities: ["shot_generation", "motion_control", "character_consistency"],
    optimalInputFormat: "shot list with start/end frame references",
    referenceRequirements: ["character sheet", "product references", "continuity constraints"],
    promptSyntax: "structured motion prompt spec (cinema/providers buildLtxMotionPrompt)",
    negativeInstructionsSupported: true, outputSettings: { export: "per-shot inspectable asset" },
    knownWeaknesses: ["temporal continuity drift", "lip-sync requires inspection"],
    costCentsPerUnit: 0, latencyClass: "slow", historicalQualityScore: null,
    fallbackRecipeId: "recipe.deterministic.ffmpeg-post", deterministic: false, commissioned: false,
  },
];

export function selectRecipe(input: {
  capability: string;
  recipes?: ModelRecipe[];
  budgetCents: number;
  paidAuthorized: boolean;
}): { selected: ModelRecipe | null; reasons: string[] } {
  const recipes = input.recipes ?? SEED_MODEL_RECIPES;
  const candidates = recipes.filter((r) => r.capabilities.includes(input.capability));
  const reasons: string[] = [];
  // Deterministic first, then free commissioned, then paid commissioned.
  const ranked = [...candidates].sort((a, b) =>
    Number(b.deterministic) - Number(a.deterministic) || a.costCentsPerUnit - b.costCentsPerUnit);
  for (const r of ranked) {
    if (!r.commissioned) { reasons.push(`${r.recipeId} not commissioned (owner gate); fail-closed`); continue; }
    if (r.costCentsPerUnit > 0 && !input.paidAuthorized) { reasons.push(`${r.recipeId} paid without authorization`); continue; }
    if (r.costCentsPerUnit > input.budgetCents || r.costCentsPerUnit > 500) { reasons.push(`${r.recipeId} exceeds budget/ceiling`); continue; }
    return { selected: r, reasons };
  }
  return { selected: null, reasons: [...reasons, `no commissioned recipe for ${input.capability}`] };
}

/* ---------------- §22 Production data contract ---------------- */

export interface ProductionRecord {
  businessId: string;
  missionId: string;
  productionId: string;
  productId: string | null;
  tenantId: string;
  creativeBrief: string;
  brandDnaVersion: string;
  promptVersions: string[];
  referenceAssetIds: string[];
  providerModelVersions: string[];
  recipeId: string;
  generatedAssetIds: string[];
  qualityEvaluations: Array<{ evaluationId: string; score: number; classification: string }>;
  correctionHistory: string[];
  costReservationCents: number;
  actualCostCents: number | null;
  finalCertification: string | null;
  distributionRecords: string[];
  commercialPerformance: Array<{ metric: string; value: number; measuredAt: string }>;
  learningRecordIds: string[];
  license: string;
  attribution: string;
  version: string;
}

export function validateProductionRecord(record: ProductionRecord, requestingTenantId: string): {
  valid: boolean; problems: string[];
} {
  const problems: string[] = [];
  if (record.tenantId !== requestingTenantId) problems.push("tenant isolation: record belongs to another tenant");
  for (const f of ["businessId", "missionId", "productionId", "creativeBrief", "brandDnaVersion", "recipeId", "license", "attribution", "version"] as const) {
    if (!record[f]?.trim()) problems.push(`missing ${f}`);
  }
  if (!record.promptVersions.length) problems.push("promptVersions required for lineage");
  if (record.costReservationCents < 0 || record.costReservationCents > 500) problems.push("cost reservation outside USD 5/day ceiling");
  if (record.actualCostCents !== null && record.actualCostCents > record.costReservationCents) {
    problems.push("actual cost exceeds reservation");
  }
  if (record.finalCertification && record.actualCostCents === null) problems.push("certification requires recorded actual cost");
  if (record.finalCertification && !record.qualityEvaluations.length) problems.push("certification requires quality evaluations");
  return { valid: problems.length === 0, problems };
}

/* ---------------- §23 Parallel production planner ---------------- */

export interface ProductionJob {
  jobId: string;
  businessId: string;
  priority: "flagship_customer" | "customer" | "routine" | "speculative";
  provider: string;
  estimatedCostCents: number;
  dependsOn: string[];
  dedupKey: string;
  cancelled?: boolean | undefined;
}

export interface ParallelPlan {
  scheduled: Array<{ jobId: string; wave: number; reservedCents: number }>;
  deferred: Array<{ jobId: string; reasons: string[] }>;
  totalReservedCents: number;
  deduplicated: string[];
}

const PRIORITY_RANK = { flagship_customer: 0, customer: 1, routine: 2, speculative: 3 } as const;

/**
 * Priority scheduling with per-business quotas, provider concurrency,
 * cost reservations, dependency waves, dedup and cancellation. Planning
 * only: execution leases/heartbeats stay in canonical NEXUS.
 */
export function planParallelProduction(input: {
  jobs: ProductionJob[];
  budgetCents: number;
  perBusinessQuota: number;
  providerConcurrency: Record<string, number>;
}): ParallelPlan {
  if (input.budgetCents < 0 || input.budgetCents > 500) {
    throw new ValidationError("parallel budget must be within USD 5/day prepaid ceiling (0..500 cents)");
  }
  const seenDedup = new Set<string>();
  const deduplicated: string[] = [];
  const deferred: ParallelPlan["deferred"] = [];
  const jobs = [...input.jobs]
    .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.jobId.localeCompare(b.jobId))
    .filter((j) => {
      if (j.cancelled) { deferred.push({ jobId: j.jobId, reasons: ["cancelled"] }); return false; }
      if (seenDedup.has(j.dedupKey)) { deduplicated.push(j.jobId); return false; }
      seenDedup.add(j.dedupKey); return true;
    });
  const scheduled: ParallelPlan["scheduled"] = [];
  const scheduledIds = new Set<string>();
  const businessCounts = new Map<string, number>();
  let totalReservedCents = 0;
  let remaining = [...jobs];
  let wave = 0;
  while (remaining.length && wave < 100) {
    wave += 1;
    const depsSatisfiedAtWaveStart = new Set(scheduledIds);
    const providerCounts = new Map<string, number>();
    const next: ProductionJob[] = [];
    let progressed = false;
    for (const job of remaining) {
      if (!job.dependsOn.every((d) => depsSatisfiedAtWaveStart.has(d))) { next.push(job); continue; }
      const providerLimit = input.providerConcurrency[job.provider] ?? 1;
      if ((providerCounts.get(job.provider) ?? 0) >= providerLimit) { next.push(job); continue; }
      if ((businessCounts.get(job.businessId) ?? 0) >= input.perBusinessQuota) {
        deferred.push({ jobId: job.jobId, reasons: ["per-business quota reached"] }); progressed = true; continue;
      }
      if (totalReservedCents + job.estimatedCostCents > input.budgetCents) {
        deferred.push({ jobId: job.jobId, reasons: ["cost reservation would exceed authorized budget"] }); progressed = true; continue;
      }
      providerCounts.set(job.provider, (providerCounts.get(job.provider) ?? 0) + 1);
      businessCounts.set(job.businessId, (businessCounts.get(job.businessId) ?? 0) + 1);
      totalReservedCents += job.estimatedCostCents;
      scheduled.push({ jobId: job.jobId, wave, reservedCents: job.estimatedCostCents });
      scheduledIds.add(job.jobId);
      progressed = true;
    }
    remaining = next;
    if (!progressed) break;
  }
  for (const job of remaining) {
    deferred.push({ jobId: job.jobId, reasons: ["unresolved dependencies (cycle or deferred dependency)"] });
  }
  return { scheduled, deferred, totalReservedCents, deduplicated };
}
