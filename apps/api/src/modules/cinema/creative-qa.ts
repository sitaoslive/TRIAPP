import { ValidationError } from "../../errors/app-error.js";
import type { BrandViolation } from "./brand-tokens.js";

/**
 * P0-07 — Independent creative QA rubric (blueprint §10.2).
 *
 * 100-point calibrated rubric, independently scored with evidence:
 * 92/100 premium minimum, >96/100 flagship (Dani 2026-12-25). No critical defect is
 * allowed at any score. An evaluator cannot approve its own generation
 * (evaluatorId !== producerId, enforced by throwing). Provenance/rights
 * linkage is required: rights evidence hash + provenance references + the
 * exact artifact checksums that were evaluated. Brand-token violations
 * (P1-14) force a fail and are reported, never silently waived.
 *
 * Scores are engineering targets with recorded evidence, not proof of
 * artistic quality; human calibration remains an owner process (§10.2).
 */

export const QA_RUBRIC_VERSION = "creative-qa-rubric-v1-blueprint-10.2";
export const PREMIUM_MINIMUM_SCORE = 92;
export const FLAGSHIP_TARGET_SCORE = 97; // Dani flagship law: strictly above 96

export const QA_DIMENSIONS = [
  { id: "creative_concept", label: "Creative concept & buyer relevance", weight: 15 },
  { id: "product_identity_fidelity", label: "Product/identity fidelity", weight: 20 },
  { id: "art_direction", label: "Art direction", weight: 15 },
  { id: "typography_design", label: "Typography/design", weight: 10 },
  { id: "technical_integrity", label: "Technical integrity", weight: 15 },
  { id: "narrative_timing_audio", label: "Narrative, timing and audio", weight: 10 },
  { id: "rights_factuality_accessibility", label: "Rights, factuality and accessibility", weight: 10 },
  { id: "deliverable_completeness", label: "Deliverable completeness", weight: 5 },
] as const;

export type QaDimensionId = (typeof QA_DIMENSIONS)[number]["id"];

/** Blueprint §10.2 critical defects: each one forces fail regardless of score. */
export const CRITICAL_DEFECTS = [
  "wrong_product_logo_price_or_legal_claim",
  "misleading_words",
  "copyright_trademark_or_likeness_issue",
  "data_leakage",
  "unreadable_mandatory_text",
  "corrupted_asset_or_decode_failure",
  "wrong_anatomy_object_or_temporal_continuity",
  "unsafe_or_failed_render",
  "unauthorized_publication",
  "missing_customer_deliverable",
  "rights_provenance_not_linked",
] as const;

export type CriticalDefect = (typeof CRITICAL_DEFECTS)[number];

export interface CreativeQaInput {
  /** Who produced the work (pipeline/model/operator id). */
  producerId: string;
  /** Independent evaluator; must differ from producerId. */
  evaluatorId: string;
  evaluatorVersion: string;
  /** 0..1 evaluator confidence, recorded for calibration audits. */
  confidence: number;
  targetTier?: "premium" | "flagship";
  /** Points awarded per dimension, 0..weight. Every dimension required. */
  scores: Partial<Record<QaDimensionId, number>>;
  /** Evidence reference per dimension (frame samples, OCR report, decode log...). */
  evidence: Partial<Record<QaDimensionId, string>>;
  criticalDefects?: CriticalDefect[];
  /** Provenance/rights linkage: all three are required to pass. */
  rightsEvidenceSha256: string | undefined;
  provenanceRefs: string[];
  /** Exact artifact checksums (sha256 of actual bytes) that were evaluated. */
  artifactChecksums: string[];
  brandViolations?: BrandViolation[];
}

export interface CreativeQaReport {
  rubricVersion: string;
  producerId: string;
  evaluatorId: string;
  evaluatorVersion: string;
  confidence: number;
  targetTier: "premium" | "flagship";
  threshold: number;
  totalScore: number;
  maxScore: 100;
  dimensionScores: Array<{ id: QaDimensionId; weight: number; awarded: number; evidence: string }>;
  criticalDefects: CriticalDefect[];
  brandViolations: BrandViolation[];
  artifactChecksums: string[];
  rightsEvidenceSha256: string | undefined;
  provenanceRefs: string[];
  passed: boolean;
  /** Human-readable reasons; empty when passed. */
  failReasons: string[];
  evaluatedAt: string;
}

const SHA256_RE = /^[a-f0-9]{64}$/i;

export function evaluateCreativeQa(input: CreativeQaInput, now: Date = new Date()): CreativeQaReport {
  const producerId = input.producerId.trim();
  const evaluatorId = input.evaluatorId.trim();
  if (!producerId || !evaluatorId) {
    throw new ValidationError("creative QA requires producerId and evaluatorId");
  }
  if (producerId.toLowerCase() === evaluatorId.toLowerCase()) {
    throw new ValidationError(
      `creative QA evaluator (${evaluatorId}) cannot approve its own generation; independent evaluation required`,
    );
  }
  if (!input.evaluatorVersion.trim()) throw new ValidationError("creative QA requires evaluatorVersion");
  if (!Number.isFinite(input.confidence) || input.confidence < 0 || input.confidence > 1) {
    throw new ValidationError("creative QA confidence must be between 0 and 1");
  }

  if (input.targetTier !== undefined && input.targetTier !== "premium" && input.targetTier !== "flagship") {
    throw new ValidationError("unknown creative QA target tier");
  }
  const failReasons: string[] = [];
  const dimensionScores: CreativeQaReport["dimensionScores"] = [];
  let totalScore = 0;
  for (const dimension of QA_DIMENSIONS) {
    const awarded = input.scores[dimension.id];
    const evidence = input.evidence[dimension.id]?.trim() ?? "";
    if (awarded === undefined || !Number.isFinite(awarded)) {
      failReasons.push(`missing score for ${dimension.id} (weight ${dimension.weight})`);
      dimensionScores.push({ id: dimension.id, weight: dimension.weight, awarded: 0, evidence });
      continue;
    }
    if (awarded < 0 || awarded > dimension.weight) {
      throw new ValidationError(
        `score for ${dimension.id} must be between 0 and ${dimension.weight}, got ${awarded}`,
      );
    }
    if (!evidence) failReasons.push(`missing evidence for ${dimension.id}`);
    totalScore += awarded;
    dimensionScores.push({ id: dimension.id, weight: dimension.weight, awarded, evidence });
  }

  const criticalDefects = [...new Set(input.criticalDefects ?? [])];
  for (const defect of criticalDefects) {
    if (!(CRITICAL_DEFECTS as readonly string[]).includes(defect)) {
      throw new ValidationError(`unknown critical defect: ${defect}`);
    }
  }

  // Provenance/rights linkage is mandatory, not a scored nicety.
  const provenanceLinked =
    Boolean(input.rightsEvidenceSha256 && SHA256_RE.test(input.rightsEvidenceSha256)) &&
    input.provenanceRefs.length > 0 &&
    input.provenanceRefs.every((ref) => typeof ref === "string" && ref.trim().length > 0) &&
    input.artifactChecksums.length > 0 &&
    input.artifactChecksums.every((sum) => SHA256_RE.test(sum));
  if (!provenanceLinked && !criticalDefects.includes("rights_provenance_not_linked")) {
    criticalDefects.push("rights_provenance_not_linked");
  }
  if (!provenanceLinked) {
    failReasons.push(
      "provenance/rights not linked: requires rights evidence sha256, provenance references and evaluated artifact checksums",
    );
  }

  const brandViolations = input.brandViolations ?? [];
  if (brandViolations.length > 0) {
    failReasons.push(
      `brand token violations: ${brandViolations.map((v) => `${v.kind}:${v.value || "undeclared"}`).join(", ")}`,
    );
  }
  if (criticalDefects.length > 0) {
    failReasons.push(`critical defects present: ${criticalDefects.join(", ")}`);
  }

  const targetTier = input.targetTier ?? "premium";
  const threshold = targetTier === "flagship" ? FLAGSHIP_TARGET_SCORE : PREMIUM_MINIMUM_SCORE;
  if (totalScore < threshold) {
    failReasons.push(`score ${totalScore}/100 below ${targetTier} threshold ${threshold}`);
  }

  return {
    rubricVersion: QA_RUBRIC_VERSION,
    producerId,
    evaluatorId,
    evaluatorVersion: input.evaluatorVersion.trim(),
    confidence: input.confidence,
    targetTier,
    threshold,
    totalScore,
    maxScore: 100,
    dimensionScores,
    criticalDefects,
    brandViolations,
    artifactChecksums: [...input.artifactChecksums],
    rightsEvidenceSha256: input.rightsEvidenceSha256,
    provenanceRefs: [...input.provenanceRefs],
    passed: failReasons.length === 0,
    failReasons,
    evaluatedAt: now.toISOString(),
  };
}
