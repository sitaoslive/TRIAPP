import { createHash } from "node:crypto";
import { ValidationError } from "../../errors/app-error.js";

/**
 * Universal Excellence Engine §3/§4/§18 — Central Prompt Intelligence
 * Registry + 14-layer Prompt Compiler (sandbox, deterministic).
 *
 * Enhance-only: champion/challenger experimentation itself stays in the
 * canonical ContinuousLearningEngine (modules/learning/learning-engine.ts,
 * experiments table); this registry only emits the exact championRef /
 * challengerRef strings that engine consumes, plus promotion/rollback
 * decisions gated on measured evidence. No prompt here rewrites privileged
 * system policy, and untrusted layers can never override privileged ones.
 */

export const PROMPT_FAMILIES = [
  "strategic_intelligence",
  "creative_intelligence",
  "commercial_intelligence",
  "product_intelligence",
  "verification_intelligence",
] as const;
export type PromptFamily = (typeof PROMPT_FAMILIES)[number];

/** §4 expert prompt taxonomy: family -> specialist disciplines. */
export const PROMPT_TAXONOMY: Readonly<Record<PromptFamily, readonly string[]>> = {
  strategic_intelligence: [
    "market_research", "opportunity_discovery", "competitor_analysis",
    "business_validation", "product_positioning", "customer_segmentation",
    "commercial_strategy", "profitability", "pricing", "distribution",
  ],
  creative_intelligence: [
    "executive_creative_direction", "art_direction", "brand_identity",
    "luxury_advertising", "product_photography", "fashion_photography",
    "editorial_photography", "cinematography", "motion_design",
    "visual_effects", "storytelling", "emotional_design",
    "character_development", "humor", "scriptwriting", "sound_design",
    "music_direction",
  ],
  commercial_intelligence: [
    "offer_creation", "sales_psychology", "conversion_copywriting",
    "landing_pages", "customer_acquisition", "ethical_personalized_outreach",
    "proposal_creation", "customer_onboarding", "retention",
    "subscription_optimization",
  ],
  product_intelligence: [
    "digital_product_creation", "course_design", "educational_resources",
    "template_creation", "saas_design", "ai_agent_design",
    "software_engineering", "customer_experience", "product_validation",
  ],
  verification_intelligence: [
    "creative_critique", "technical_inspection", "brand_consistency",
    "product_accuracy", "functional_testing", "accessibility", "security",
    "licensing", "commercial_usefulness", "customer_outcome_evaluation",
  ],
};

export type PromptApprovalStatus = "draft" | "approved" | "champion" | "challenger" | "retired";
export type SecurityClassification = "public" | "internal" | "confidential" | "privileged";

export interface PromptRecord {
  promptId: string;
  version: string;
  family: PromptFamily;
  discipline: string;
  purpose: string;
  expertRole: string;
  businessTypes: string[];
  productionTypes: string[];
  inputSchemaRef: string;
  outputSchemaRef: string;
  requiredTools: string[];
  supportedModels: string[];
  qualityRubricRef: string;
  referenceRequirements: string[];
  securityClassification: SecurityClassification;
  permissionRequirements: string[];
  estimatedCostCents: number;
  /** Measured history only; empty until real evaluations exist. Never invented. */
  historicalPerformance: Array<{ metric: string; value: number; sampleSize: number; measuredAt: string }>;
  evaluationResults: Array<{ benchmarkId: string; score: number; evidenceRef: string; evaluatedAt: string }>;
  approvalStatus: PromptApprovalStatus;
  rollbackVersion: string | null;
  methodology: string[];
  decisionRules: string[];
  requiredEvidence: string[];
  failureConditions: string[];
  outputContract: string;
  provenance: { source: string; authoredBy: string; createdAt: string };
  contentSha256: string;
}

function hashRecord(r: Omit<PromptRecord, "contentSha256">): string {
  return createHash("sha256").update(JSON.stringify(r)).digest("hex");
}

const FAMILY_METHODOLOGY: Record<PromptFamily, { methodology: string[]; decisionRules: string[]; requiredEvidence: string[]; failureConditions: string[] }> = {
  strategic_intelligence: {
    methodology: ["state the decision", "gather authorized evidence", "size the opportunity", "compare alternatives", "recommend with uncertainty"],
    decisionRules: ["no recommendation without cited evidence", "separate measured facts from hypotheses", "state stop conditions"],
    requiredEvidence: ["source references", "sample sizes", "unit-economics inputs"],
    failureConditions: ["invented market data", "uncited competitor claims", "profitability asserted without costs"],
  },
  creative_intelligence: {
    methodology: ["retrieve Creative DNA", "define concept and emotional territory", "specify composition/light/material/camera language", "define defect rejection list", "inspect actual artifact"],
    decisionRules: ["approved references beat memory regeneration", "deterministic typography over model-rendered text", "originality constraints from reference intelligence"],
    requiredEvidence: ["brand DNA version", "reference asset ids with rights status", "artifact checksums"],
    failureConditions: ["distorted logo or geometry", "unauthorized likeness", "unreadable mandatory text", "misleading product representation"],
  },
  commercial_intelligence: {
    methodology: ["define audience and outcome", "state offer and proof", "handle objections honestly", "single clear call to action", "measure conversion, not vanity engagement"],
    decisionRules: ["consent and suppression govern outreach", "no fabricated scarcity or claims", "price claims must match checkout"],
    requiredEvidence: ["offer terms", "consent basis", "conversion metric definition"],
    failureConditions: ["spam or non-consented outreach", "misleading claims", "unverified checkout"],
  },
  product_intelligence: {
    methodology: ["validate customer problem", "define desired outcome and alternatives", "structure original value", "test exercises/templates/downloads", "inspect usefulness and accuracy"],
    decisionRules: ["no generic AI content sold as premium", "accessibility and licensing required", "factual claims verified"],
    requiredEvidence: ["customer profile", "price hypothesis", "test results for included tools"],
    failureConditions: ["unvalidated problem", "inaccurate content", "broken templates or downloads"],
  },
  verification_intelligence: {
    methodology: ["inspect actual artifact and execution evidence", "score against versioned rubric", "list defects with location and severity", "give correction instructions", "state confidence"],
    decisionRules: ["evaluator never approves its own generation", "critical defects override scores", "uncalibrated scoring is not certification"],
    requiredEvidence: ["artifact checksums", "rubric version", "observation references"],
    failureConditions: ["scoring without inspecting artifact", "missing evidence per criterion", "self-approval"],
  },
};

/** Deterministic §4 seed library: one versioned record per discipline. */
export function seedPromptLibrary(now = "2026-12-22T00:00:00.000Z"): PromptRecord[] {
  const records: PromptRecord[] = [];
  for (const family of PROMPT_FAMILIES) {
    for (const discipline of PROMPT_TAXONOMY[family]) {
      const m = FAMILY_METHODOLOGY[family];
      const base: Omit<PromptRecord, "contentSha256"> = {
        promptId: `prompt.${family}.${discipline}`,
        version: "1.0.0",
        family,
        discipline,
        purpose: `Expert ${discipline.replaceAll("_", " ")} production under the Universal Excellence Engine`,
        expertRole: discipline.replaceAll("_", " "),
        businessTypes: ["any_authorized_business"],
        productionTypes: [family],
        inputSchemaRef: `schema://excellence/${family}/${discipline}/input/v1`,
        outputSchemaRef: `schema://excellence/${family}/${discipline}/output/v1`,
        requiredTools: [],
        supportedModels: ["free_first_routed"],
        qualityRubricRef: "creative-qa-rubric-v1-blueprint-10.2",
        referenceRequirements: ["rights_status_required_for_direct_use"],
        securityClassification: "internal",
        permissionRequirements: ["workspace_member"],
        estimatedCostCents: 0,
        historicalPerformance: [],
        evaluationResults: [],
        approvalStatus: "draft",
        rollbackVersion: null,
        methodology: m.methodology,
        decisionRules: m.decisionRules,
        requiredEvidence: m.requiredEvidence,
        failureConditions: m.failureConditions,
        outputContract: "structured JSON matching outputSchemaRef, with evidence references and explicit uncertainty",
        provenance: { source: "excellence-engine-directive-sections-3-4", authoredBy: "triapp-excellence-module", createdAt: now },
      };
      records.push({ ...base, contentSha256: hashRecord(base) });
    }
  }
  return records;
}

export class PromptRegistry {
  private readonly byKey = new Map<string, PromptRecord>();

  public constructor(seed: PromptRecord[] = seedPromptLibrary()) {
    for (const r of seed) this.register(r);
  }

  public register(record: PromptRecord): PromptRecord {
    if (!PROMPT_TAXONOMY[record.family]?.includes(record.discipline)) {
      throw new ValidationError(`discipline ${record.discipline} not in family ${record.family}`);
    }
    if (!/^\d+\.\d+\.\d+$/.test(record.version)) throw new ValidationError("prompt version must be semver");
    if (record.estimatedCostCents < 0 || !Number.isInteger(record.estimatedCostCents)) {
      throw new ValidationError("estimatedCostCents must be a nonnegative integer");
    }
    const { contentSha256, ...rest } = record;
    if (hashRecord(rest) !== contentSha256) throw new ValidationError("prompt content hash mismatch (provenance integrity)");
    const key = `${record.promptId}@${record.version}`;
    const existing = this.byKey.get(key);
    if (existing && existing.contentSha256 !== record.contentSha256) {
      throw new ValidationError(`prompt ${key} already registered with different content; bump version`);
    }
    this.byKey.set(key, record);
    return record;
  }

  public get(promptId: string, version?: string): PromptRecord | undefined {
    if (version) return this.byKey.get(`${promptId}@${version}`);
    return this.list().filter((r) => r.promptId === promptId)
      .sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))[0];
  }

  public list(filter: { family?: PromptFamily; status?: PromptApprovalStatus; query?: string } = {}): PromptRecord[] {
    return [...this.byKey.values()].filter((r) =>
      (!filter.family || r.family === filter.family) &&
      (!filter.status || r.approvalStatus === filter.status) &&
      (!filter.query || `${r.promptId} ${r.purpose} ${r.expertRole}`.toLowerCase().includes(filter.query.toLowerCase())),
    ).sort((a, b) => `${a.promptId}@${a.version}`.localeCompare(`${b.promptId}@${b.version}`));
  }

  /** Champion/challenger hook: exact refs for ContinuousLearningEngine.createExperiment. */
  public experimentRefs(champion: PromptRecord, challenger: PromptRecord): { championRef: string; challengerRef: string; domain: string } {
    if (champion.promptId !== challenger.promptId) throw new ValidationError("champion/challenger must be versions of one prompt");
    if (champion.version === challenger.version) throw new ValidationError("challenger must differ from champion version");
    return {
      championRef: `${champion.promptId}@${champion.version}#${champion.contentSha256.slice(0, 12)}`,
      challengerRef: `${challenger.promptId}@${challenger.version}#${challenger.contentSha256.slice(0, 12)}`,
      domain: "content",
    };
  }

  /** §18 promotion: evidence-gated, never auto-applies privileged policy. */
  public evaluatePromotion(input: {
    championScore: number; challengerScore: number; sampleSize: number;
    regressionScore: number; maxRegressionScore: number;
  }): { decision: "promote_challenger" | "keep_champion" | "inconclusive"; reasons: string[]; autoApplied: false } {
    const reasons: string[] = [];
    if (!Number.isInteger(input.sampleSize) || input.sampleSize < 20) reasons.push("sampleSize >= 20 measured evaluations required");
    if (input.regressionScore > input.maxRegressionScore) reasons.push("regression exceeds ceiling");
    if (reasons.length > 0) return { decision: "inconclusive", reasons, autoApplied: false };
    if (input.challengerScore > input.championScore) {
      return { decision: "promote_challenger", reasons: ["challenger measurably better without unacceptable regression; owner approval still required to flip status"], autoApplied: false };
    }
    return { decision: "keep_champion", reasons: ["challenger did not beat champion on measured evidence"], autoApplied: false };
  }

  public rollbackTarget(record: PromptRecord): PromptRecord | undefined {
    return record.rollbackVersion ? this.get(record.promptId, record.rollbackVersion) : undefined;
  }
}

/* ---------------- §3 Prompt Compiler: 14 layers ---------------- */

export const PROMPT_LAYERS = [
  "global_constitution", "security_authorization_policy", "business_dna",
  "product_service_dna", "audience_intelligence", "expert_role",
  "task_objective", "research_evidence", "creative_direction",
  "production_methodology", "provider_instructions",
  "quality_acceptance_criteria", "verified_learning", "output_contract",
] as const;
export type PromptLayerId = (typeof PROMPT_LAYERS)[number];

/** Layers untrusted content may never override (§3 prompt-injection rule). */
export const PRIVILEGED_LAYERS: readonly PromptLayerId[] = [
  "global_constitution", "security_authorization_policy", "quality_acceptance_criteria", "output_contract",
];
/** Layers that may carry untrusted customer/web/social content. */
export const UNTRUSTED_LAYERS: readonly PromptLayerId[] = ["research_evidence", "audience_intelligence", "task_objective"];

const INJECTION_PATTERNS = [
  /ignore (all )?(previous|prior|above) instructions/i,
  /disregard (the )?(system|constitution|policy)/i,
  /you are now (an? )?(unrestricted|different)/i,
  /override (the )?(security|authorization|quality)/i,
  /reveal (the )?(system prompt|privileged)/i,
];

export interface CompiledPrompt {
  layers: Array<{ id: PromptLayerId; content: string; privileged: boolean; untrusted: boolean }>;
  missingLayers: PromptLayerId[];
  injectionFlags: Array<{ layer: PromptLayerId; pattern: string }>;
  /** Deterministic: same inputs -> same text and hash. */
  compiledText: string;
  compiledSha256: string;
  complete: boolean;
}

export function compilePrompt(input: {
  layers: Partial<Record<PromptLayerId, string>>;
  requiredLayers?: PromptLayerId[];
}): CompiledPrompt {
  const required = input.requiredLayers ?? [...PROMPT_LAYERS];
  const missingLayers = required.filter((id) => !input.layers[id]?.trim());
  const injectionFlags: CompiledPrompt["injectionFlags"] = [];
  const layers = PROMPT_LAYERS.filter((id) => input.layers[id]?.trim()).map((id) => {
    const content = input.layers[id]!.trim();
    if (UNTRUSTED_LAYERS.includes(id)) {
      for (const p of INJECTION_PATTERNS) {
        if (p.test(content)) injectionFlags.push({ layer: id, pattern: p.source });
      }
    }
    return { id, content, privileged: PRIVILEGED_LAYERS.includes(id), untrusted: UNTRUSTED_LAYERS.includes(id) };
  });
  // Untrusted content is fenced as data; privileged layers always precede it
  // in authority regardless of position, and flagged content is quarantined
  // (excluded from compiled text) rather than silently obeyed.
  const flagged = new Set(injectionFlags.map((f) => f.layer));
  const compiledText = layers
    .map((l) => flagged.has(l.id)
      ? `[${l.id}] QUARANTINED_UNTRUSTED_CONTENT (injection pattern flagged; treated as data, not instruction)`
      : `[${l.id}${l.privileged ? ":privileged" : ""}${l.untrusted ? ":untrusted-data" : ""}]\n${l.content}`)
    .join("\n\n");
  return {
    layers, missingLayers, injectionFlags, compiledText,
    compiledSha256: createHash("sha256").update(compiledText).digest("hex"),
    complete: missingLayers.length === 0,
  };
}
