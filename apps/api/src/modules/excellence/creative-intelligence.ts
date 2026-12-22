import { ValidationError } from "../../errors/app-error.js";
import type { BrandProfile } from "../cinema/brand-tokens.js";

/**
 * Excellence §5 Creative DNA, §6 Reference Intelligence, §7 Concept
 * Laboratory. Enhances canonical cinema brand tokens (BrandProfile /
 * validateBrandUsage in modules/cinema/brand-tokens.ts) and cinema product
 * references; no parallel brand store is created here — DNA records embed
 * the canonical BrandProfile shape and reference approved asset ids.
 */

export type DnaProfileKind =
  | "business" | "product" | "character" | "campaign" | "website"
  | "software_interface" | "educational_product" | "voice_agent" | "content_channel";

export interface CreativeDnaRecord {
  dnaId: string;
  businessId: string;
  kind: DnaProfileKind;
  version: string;
  brandPurpose: string;
  positioning: string;
  personality: string[];
  targetAudience: string;
  customerAspirations: string[];
  emotionalTerritory: string;
  competitiveDifferentiation: string;
  /** Canonical cinema brand tokens (palette/typography/logo rules). */
  brandProfile: BrandProfile;
  visualReferences: string[];
  compositionLanguage: string;
  lightingLanguage: string;
  cameraLanguage: string;
  materialLanguage: string;
  motionLanguage: string;
  soundLanguage: string;
  copywritingStyle: string;
  approvedAssetIds: string[];
  forbiddenStyles: string[];
  qualityBenchmarkRefs: string[];
  commercialObjectives: string[];
  history: Array<{ version: string; changedAt: string; changeSummary: string }>;
}

const DNA_REQUIRED_TEXT: Array<keyof CreativeDnaRecord> = [
  "dnaId", "businessId", "version", "brandPurpose", "positioning",
  "targetAudience", "emotionalTerritory", "competitiveDifferentiation",
  "compositionLanguage", "lightingLanguage", "cameraLanguage",
  "materialLanguage", "motionLanguage", "soundLanguage", "copywritingStyle",
];

export function validateCreativeDna(dna: CreativeDnaRecord): { valid: boolean; problems: string[] } {
  const problems: string[] = [];
  for (const field of DNA_REQUIRED_TEXT) {
    const v = dna[field];
    if (typeof v !== "string" || !v.trim()) problems.push(`missing ${field}`);
  }
  if (!dna.personality.length) problems.push("personality must not be empty");
  if (!dna.approvedAssetIds.length && dna.kind !== "business") {
    problems.push("specialized DNA requires approved reference assets (never regenerate from memory alone)");
  }
  if (!dna.qualityBenchmarkRefs.length) problems.push("qualityBenchmarkRefs required");
  if (!dna.commercialObjectives.length) problems.push("commercialObjectives required");
  if (!dna.history.some((h) => h.version === dna.version)) problems.push("history must contain current version");
  return { valid: problems.length === 0, problems };
}

/** Forbidden-style gate used before generation and during critique. */
export function checkForbiddenStyles(dna: CreativeDnaRecord, declaredStyles: string[]): string[] {
  const forbidden = new Set(dna.forbiddenStyles.map((s) => s.toLowerCase()));
  return declaredStyles.filter((s) => forbidden.has(s.toLowerCase()));
}

/* ---------------- §6 Reference Intelligence (rights-gated) ---------------- */

export type ReferenceRights = "licensed_direct_use" | "owned" | "public_domain" | "inspiration_only" | "unknown";

export interface ReferenceRecord {
  referenceId: string;
  source: string;
  /** How it was obtained; scraping is never an authorized source here. */
  acquisition: "owner_supplied" | "licensed_library" | "authorized_research" | "public_domain_archive";
  rights: ReferenceRights;
  licenseRef: string | null;
  technique: string;
  compositionAnalysis: string;
  lightingAnalysis: string;
  colorAnalysis: string;
  narrativeAnalysis: string;
  technicalCharacteristics: string;
  applicability: string[];
  originalityConstraints: string[];
}

export function classifyReferenceUse(ref: ReferenceRecord): {
  directUseAllowed: boolean; inspirationAllowed: boolean; reasons: string[];
} {
  const reasons: string[] = [];
  const directUseAllowed =
    (ref.rights === "licensed_direct_use" || ref.rights === "owned" || ref.rights === "public_domain") &&
    Boolean(ref.licenseRef?.trim() || ref.rights !== "licensed_direct_use");
  if (ref.rights === "unknown") reasons.push("unknown rights: neither direct use nor production guidance until resolved");
  if (ref.rights === "inspiration_only") reasons.push("inspiration only: extract transferable principles, never copy protected work");
  if (ref.rights === "licensed_direct_use" && !ref.licenseRef?.trim()) reasons.push("licensed direct use requires a license reference");
  if (!ref.originalityConstraints.length) reasons.push("originality constraints required");
  return {
    directUseAllowed: directUseAllowed && ref.originalityConstraints.length > 0,
    inspirationAllowed: ref.rights !== "unknown" && ref.originalityConstraints.length > 0,
    reasons,
  };
}

/* ---------------- §7 Concept Laboratory ---------------- */

export const CONCEPT_CRITERIA = [
  "audience_relevance", "emotional_impact", "originality", "brand_fit",
  "commercial_purpose", "technical_feasibility", "differentiation", "memorability",
] as const;
export type ConceptCriterion = (typeof CONCEPT_CRITERIA)[number];

export interface ConceptCandidate {
  conceptId: string;
  title: string;
  direction: string;
  /** 0..10 per criterion, from independent evaluation. */
  scores: Partial<Record<ConceptCriterion, number>>;
  estimatedProductionCostCents: number;
  evaluatorId: string;
  producerId: string;
}

export interface ConceptEvaluation {
  ranked: Array<{ conceptId: string; weightedScore: number; estimatedProductionCostCents: number }>;
  selectedConceptId: string | null;
  rejected: Array<{ conceptId: string; reasons: string[] }>;
  /** Planning is cheap; paid generation only for the selected concept. */
  paidGenerationAuthorizedFor: string[];
}

export function evaluateConcepts(input: {
  concepts: ConceptCandidate[];
  budgetCents: number;
  weights?: Partial<Record<ConceptCriterion, number>>;
}): ConceptEvaluation {
  if (input.budgetCents < 0 || input.budgetCents > 500) {
    throw new ValidationError("concept budget must be within USD 5/day prepaid ceiling (0..500 cents)");
  }
  const rejected: ConceptEvaluation["rejected"] = [];
  const ranked: ConceptEvaluation["ranked"] = [];
  for (const c of input.concepts) {
    const reasons: string[] = [];
    if (c.evaluatorId === c.producerId) reasons.push("independent evaluation required (evaluator != producer)");
    let weighted = 0; let weightTotal = 0;
    for (const criterion of CONCEPT_CRITERIA) {
      const score = c.scores[criterion];
      if (score === undefined || !Number.isFinite(score) || score < 0 || score > 10) {
        reasons.push(`missing/invalid score ${criterion}`);
        continue;
      }
      const w = input.weights?.[criterion] ?? 1;
      weighted += score * w; weightTotal += w;
    }
    if (c.estimatedProductionCostCents > input.budgetCents) reasons.push("estimated cost exceeds authorized budget");
    if (reasons.length) { rejected.push({ conceptId: c.conceptId, reasons }); continue; }
    ranked.push({
      conceptId: c.conceptId,
      weightedScore: Number((weighted / weightTotal).toFixed(3)),
      estimatedProductionCostCents: c.estimatedProductionCostCents,
    });
  }
  ranked.sort((a, b) => b.weightedScore - a.weightedScore || a.estimatedProductionCostCents - b.estimatedProductionCostCents);
  const selected = ranked[0]?.conceptId ?? null;
  return { ranked, selectedConceptId: selected, rejected, paidGenerationAuthorizedFor: selected ? [selected] : [] };
}
