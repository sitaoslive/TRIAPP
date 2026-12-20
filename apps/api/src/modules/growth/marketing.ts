import {
  ConflictError,
  NotFoundError,
  PolicyBlockedError,
  ValidationError,
} from "../../errors/app-error.js";
import type { BrandId } from "../revenue-engine/business-registry.js";
import {
  assertCurrency,
  assertMonthBucket,
  assertNonEmpty,
  assertNonNegativeMinor,
  cloneRecord,
  divRoundHalfUp,
  monthBucket,
  normalizeFingerprintText,
  parseIsoDate,
  systemClock,
  uuidIdGenerator,
  type CurrencyCode,
  type EngineClock,
  type IdGenerator,
} from "../revenue-engine/types.js";

/**
 * GROWTH partition G4 — marketing context / workflow / analytics /
 * experimentation / financial intelligence (directive §§13, 15, 26-30).
 *
 * Constitutional invariants:
 * - Per-business isolation: a marketing context belongs to exactly one
 *   (workspace, business); using business A's context for business B is
 *   rejected, never silently reused (AGENTS.md rule 17).
 * - Quant isolation: marketing never accesses trading credentials or
 *   trading/risk policies. Inputs carrying such fields are rejected, and
 *   guaranteed-return / performance advertising is always rejected by the
 *   claim validator, substantiation or not.
 * - No fake success: channel descriptors (Creative Studio, Social
 *   Planner, GoHighLevel, ...) are honestly `not_configured` until an
 *   evidence reference is recorded, and even then they are not claimed
 *   live-verified. The workflow can reach `publication_authorized` only
 *   with explicit owner approval AND EXTERNAL_PUBLICATION_ENABLED; it
 *   never claims anything was actually published live.
 * - No fabricated metrics/attribution/income: observed vs estimate is
 *   always labeled and never blended; attribution requires evidence
 *   references; pipeline/simulated/forecast money is never income.
 * - Money is integer minor units; deterministic; no network, no secrets.
 */

export const EXTERNAL_PUBLICATION_ENV_VAR = "EXTERNAL_PUBLICATION_ENABLED";

/** Publication is blocked by default; only an explicit "true" enables it. */
export function isExternalPublicationEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env[EXTERNAL_PUBLICATION_ENV_VAR] === "true";
}

// ---------------------------------------------------------------------------
// Claim / copy / tactic validators
// ---------------------------------------------------------------------------

export type MarketingViolationCode =
  | "guaranteed_return_claim"
  | "performance_claim_quant_limited"
  | "fake_review_tactic"
  | "rank_manipulation_tactic"
  | "deceptive_urgency"
  | "deceptive_scarcity"
  | "dark_pattern"
  | "unsubstantiated_claim";

export interface MarketingViolation {
  code: MarketingViolationCode;
  message: string;
  matched: string;
}

export interface MarketingValidationResult {
  ok: boolean;
  violations: MarketingViolation[];
}

interface PatternRule {
  code: MarketingViolationCode;
  message: string;
  patterns: readonly RegExp[];
}

/**
 * Patterns run against normalizeFingerprintText output (lowercase,
 * accent-stripped, punctuation removed), in English and Spanish.
 * Guaranteed-return, fake-review and rank-manipulation rules are absolute:
 * no evidence reference can make them acceptable.
 */
const ABSOLUTE_RULES: readonly PatternRule[] = [
  {
    code: "guaranteed_return_claim",
    message: "Guaranteed-return / risk-free-profit advertising is prohibited",
    patterns: [
      /\bguaranteed (returns?|profits?|income|earnings|roi)\b/,
      /\b(returns?|profits?|income|earnings) guaranteed\b/,
      /\bguaranteed to (earn|make|profit|double)\b/,
      /\b(risk free|no risk) (profits?|returns?|income|investment|earnings)\b/,
      /\bdouble your money\b/,
      /\b100 (percent )?guaranteed (profits?|returns?|income)\b/,
      /\bpassive income guaranteed\b/,
      /\b(ganancias|ingresos|rendimientos) garantizad[oa]s\b/,
      /\bretorno garantizado\b/,
      /\b(inversion|ganancia) sin riesgo\b/,
      /\bduplica tu dinero\b/,
    ],
  },
  {
    code: "fake_review_tactic",
    message: "Fake, purchased, exchanged or incentivized reviews are prohibited (KDP policy guard)",
    patterns: [
      /\bfake reviews?\b/,
      /\bbuy (fake )?(reviews|ratings)\b/,
      /\breviews? for sale\b/,
      /\breview exchange\b/,
      /\bincentivized reviews?\b/,
      /\b5 star reviews? (package|service|for sale)\b/,
      /\bsockpuppet/,
      /\bastroturf/,
      /\bresenas falsas\b/,
      /\bcomprar resenas\b/,
      /\bintercambio de resenas\b/,
    ],
  },
  {
    code: "rank_manipulation_tactic",
    message: "Rank/algorithm manipulation is prohibited (KDP policy guard)",
    patterns: [
      /\brank manipulation\b/,
      /\bmanipulate (the )?(ranking|rank|algorithm|also bought)\b/,
      /\bclick farm\b/,
      /\bbot traffic\b/,
      /\bkeyword stuffing\b/,
      /\bincentivized downloads\b/,
      /\balso bought manipulation\b/,
      /\bmanipular el ranking\b/,
      /\bgranja de clics\b/,
      /\btrafico de bots\b/,
    ],
  },
];

const QUANT_PERFORMANCE_RULE: PatternRule = {
  code: "performance_claim_quant_limited",
  message: "Quant-limited marketing must not advertise trading performance or returns",
  patterns: [
    /\b\d+ (percent )?(monthly |annual |yearly )?(returns?|roi|profits?)\b/,
    /\b(outperform|beat) (the )?market\b/,
    /\bwinning (trades|strategy|bot)\b/,
    /\bwin rate of \d+/,
    /\brentabilidad del \d+/,
  ],
};

/**
 * Urgency/scarcity copy is deceptive unless backed by evidence (a real
 * deadline, real inventory). With evidence references it is allowed.
 */
const EVIDENCE_GATED_RULES: readonly PatternRule[] = [
  {
    code: "deceptive_urgency",
    message: "Urgency claim without evidence of a real deadline is deceptive",
    patterns: [
      /\bact now or miss out\b/,
      /\blast chance\b/,
      /\boffer ends (tonight|today|soon)\b/,
      /\bhurry (up )?offer ends\b/,
      /\bcountdown timer\b/,
      /\bultima oportunidad\b/,
      /\bantes de que se acabe\b/,
    ],
  },
  {
    code: "deceptive_scarcity",
    message: "Scarcity claim without inventory/capacity evidence is deceptive",
    patterns: [
      /\bonly \d+ (left|spots left|seats left|copies left)\b/,
      /\balmost sold out\b/,
      /\bselling fast\b/,
      /\bsolo quedan \d+\b/,
    ],
  },
];

function scanRules(
  normalized: string,
  rules: readonly PatternRule[],
  violations: MarketingViolation[],
): void {
  for (const rule of rules) {
    for (const pattern of rule.patterns) {
      const match = pattern.exec(normalized);
      if (match) {
        violations.push({ code: rule.code, message: rule.message, matched: match[0] });
        break; // one violation per rule is enough signal
      }
    }
  }
}

export interface MarketingCopyOptions {
  /** Evidence for urgency/scarcity claims (real deadline / inventory). */
  evidenceRefs?: readonly string[];
  /** Quant-limited context: performance claims are also rejected. */
  quantLimited?: boolean;
}

export function validateMarketingCopy(
  text: string,
  options?: MarketingCopyOptions,
): MarketingValidationResult {
  const normalized = normalizeFingerprintText(assertNonEmpty(text, "text"));
  const violations: MarketingViolation[] = [];
  scanRules(normalized, ABSOLUTE_RULES, violations);
  if (options?.quantLimited) {
    scanRules(normalized, [QUANT_PERFORMANCE_RULE], violations);
  }
  const hasEvidence = (options?.evidenceRefs ?? []).some((ref) => ref.trim().length > 0);
  if (!hasEvidence) {
    scanRules(normalized, EVIDENCE_GATED_RULES, violations);
  }
  return { ok: violations.length === 0, violations };
}

export function assertMarketingCopy(text: string, options?: MarketingCopyOptions): void {
  const result = validateMarketingCopy(text, options);
  if (!result.ok) {
    throw new ValidationError(
      `Marketing copy rejected: ${result.violations.map((v) => `${v.code} ("${v.matched}")`).join(", ")}`,
      { violations: result.violations.map((v) => v.code) },
    );
  }
}

/** A claim is only usable with substantiation, and never if it is absolute-prohibited. */
export function validateMarketingClaim(input: {
  text: string;
  substantiationRefs?: readonly string[];
  quantLimited?: boolean;
}): MarketingValidationResult {
  const refs = (input.substantiationRefs ?? []).filter((ref) => ref.trim().length > 0);
  const result = validateMarketingCopy(input.text, {
    evidenceRefs: refs,
    ...(input.quantLimited !== undefined ? { quantLimited: input.quantLimited } : {}),
  });
  if (refs.length === 0) {
    result.violations.push({
      code: "unsubstantiated_claim",
      message: "Marketing claims require substantiation evidence references",
      matched: input.text.trim().slice(0, 80),
    });
    result.ok = false;
  }
  return result;
}

export function assertMarketingClaim(input: {
  text: string;
  substantiationRefs?: readonly string[];
  quantLimited?: boolean;
}): void {
  const result = validateMarketingClaim(input);
  if (!result.ok) {
    throw new ValidationError(
      `Marketing claim rejected: ${result.violations.map((v) => `${v.code} ("${v.matched}")`).join(", ")}`,
      { violations: result.violations.map((v) => v.code) },
    );
  }
}

/** Validate a proposed tactic (free text) against the absolute prohibitions. */
export function validateMarketingTactic(
  tactic: string,
  options?: { quantLimited?: boolean },
): MarketingValidationResult {
  return validateMarketingCopy(tactic, {
    // A tactic description is not customer copy; urgency words alone are
    // not the issue here, absolute prohibitions are.
    evidenceRefs: ["tactic-description"],
    ...(options?.quantLimited !== undefined ? { quantLimited: options.quantLimited } : {}),
  });
}

export function assertMarketingTacticAllowed(
  tactic: string,
  options?: { quantLimited?: boolean },
): void {
  const result = validateMarketingTactic(tactic, options);
  if (!result.ok) {
    throw new ValidationError(
      `Marketing tactic rejected: ${result.violations.map((v) => `${v.code} ("${v.matched}")`).join(", ")}`,
      { violations: result.violations.map((v) => v.code) },
    );
  }
}

// ---------------------------------------------------------------------------
// Website / CRO checklist validator (dark patterns)
// ---------------------------------------------------------------------------

export interface CroChecklistInput {
  /** Total price (incl. fees/taxes where known) shown before checkout. */
  totalPriceShownUpfront: boolean;
  hiddenFees: boolean;
  urgencyClaims?: readonly { text: string; evidenceRef?: string }[];
  scarcityClaims?: readonly { text: string; evidenceRef?: string }[];
  countdownTimer?: { present: boolean; realDeadlineEvidenceRef?: string };
  consent: { preCheckedBoxes: boolean; explicitOptIn: boolean };
  cancellation: { selfServe: boolean; steps: number };
  /** e.g. confirmshaming decline copy ("No, I hate saving money"). */
  declineCopy?: readonly string[];
  disguisedAds: boolean;
  forcedContinuity: boolean;
  baitAndSwitch: boolean;
}

const CONFIRMSHAMING_PATTERNS: readonly RegExp[] = [
  /\bno (thanks )?i (hate|don t want|prefer to pay more|love paying full price)\b/,
  /\bno gracias (odio|no quiero) ahorrar\b/,
];

export function validateCroChecklist(input: CroChecklistInput): MarketingValidationResult {
  const violations: MarketingViolation[] = [];
  const add = (message: string, matched: string): void => {
    violations.push({ code: "dark_pattern", message, matched });
  };
  if (!input.totalPriceShownUpfront) add("Total price must be shown upfront", "totalPriceShownUpfront=false");
  if (input.hiddenFees) add("Hidden fees are a dark pattern", "hiddenFees=true");
  if (input.consent.preCheckedBoxes) add("Pre-checked consent boxes are a dark pattern", "preCheckedBoxes=true");
  if (!input.consent.explicitOptIn) add("Consent must be explicit opt-in", "explicitOptIn=false");
  if (!input.cancellation.selfServe) add("Cancellation must be self-serve (no roach motel)", "selfServe=false");
  if (!Number.isInteger(input.cancellation.steps) || input.cancellation.steps < 0) {
    add("cancellation.steps must be a non-negative integer", String(input.cancellation.steps));
  } else if (input.cancellation.steps > 3) {
    add("Cancellation taking more than 3 steps is a dark pattern", `steps=${input.cancellation.steps}`);
  }
  if (input.disguisedAds) add("Disguised ads are a dark pattern", "disguisedAds=true");
  if (input.forcedContinuity) add("Forced continuity is a dark pattern", "forcedContinuity=true");
  if (input.baitAndSwitch) add("Bait-and-switch is a dark pattern", "baitAndSwitch=true");
  if (input.countdownTimer?.present && !input.countdownTimer.realDeadlineEvidenceRef?.trim()) {
    violations.push({
      code: "deceptive_urgency",
      message: "Countdown timer without a real deadline is deceptive urgency",
      matched: "countdownTimer",
    });
  }
  for (const claim of input.urgencyClaims ?? []) {
    const result = validateMarketingCopy(claim.text, {
      evidenceRefs: claim.evidenceRef ? [claim.evidenceRef] : [],
    });
    violations.push(...result.violations);
    if (!claim.evidenceRef?.trim()) {
      violations.push({
        code: "deceptive_urgency",
        message: "Urgency claim requires deadline evidence",
        matched: claim.text.slice(0, 80),
      });
    }
  }
  for (const claim of input.scarcityClaims ?? []) {
    const result = validateMarketingCopy(claim.text, {
      evidenceRefs: claim.evidenceRef ? [claim.evidenceRef] : [],
    });
    violations.push(...result.violations);
    if (!claim.evidenceRef?.trim()) {
      violations.push({
        code: "deceptive_scarcity",
        message: "Scarcity claim requires inventory/capacity evidence",
        matched: claim.text.slice(0, 80),
      });
    }
  }
  for (const copy of input.declineCopy ?? []) {
    const normalized = normalizeFingerprintText(copy);
    if (CONFIRMSHAMING_PATTERNS.some((pattern) => pattern.test(normalized))) {
      add("Confirmshaming decline copy is a dark pattern", copy.slice(0, 80));
    }
  }
  return { ok: violations.length === 0, violations };
}

export function assertCroChecklist(input: CroChecklistInput): void {
  const result = validateCroChecklist(input);
  if (!result.ok) {
    throw new ValidationError(
      `CRO checklist rejected: ${result.violations.map((v) => `${v.code}: ${v.message}`).join("; ")}`,
      { violations: result.violations.map((v) => v.code) },
    );
  }
}

// ---------------------------------------------------------------------------
// Channel descriptors (honest not_configured)
// ---------------------------------------------------------------------------

export type MarketingChannelId =
  | "creative_studio"
  | "social_planner"
  | "gohighlevel"
  | "website"
  | "email"
  | "kdp"
  | "marketplace_listing";

export interface MarketingChannelDescriptor {
  id: MarketingChannelId;
  displayName: string;
  /** Never "live": evidence recorded is not live verification. */
  status: "not_configured" | "evidence_recorded_not_live_verified";
  publicationCapable: boolean;
  evidenceRef: string | null;
  note: string;
}

const CHANNEL_DEFS: readonly { id: MarketingChannelId; displayName: string; note: string }[] = [
  { id: "creative_studio", displayName: "Creative Studio", note: "Asset generation pipeline (cinema/creative-studio); publication still requires owner approval + EXTERNAL_PUBLICATION_ENABLED." },
  { id: "social_planner", displayName: "Social Planner", note: "Scheduled social publication; no live connection is claimed here." },
  { id: "gohighlevel", displayName: "GoHighLevel", note: "CRM / campaigns / funnels; commercial records layer, not configured by this module." },
  { id: "website", displayName: "Website", note: "Owned website / landing pages; CRO checklist applies." },
  { id: "email", displayName: "Email", note: "Consent-based email only; suppression rules apply." },
  { id: "kdp", displayName: "Amazon KDP", note: "Guided manual publishing; KDP policy guards apply (no fake/incentivized reviews, no rank manipulation)." },
  { id: "marketplace_listing", displayName: "Marketplace listing", note: "Etsy/Gumroad-class listings; marketplace policy applies." },
];

export function listMarketingChannels(
  evidenceRefs?: Partial<Record<MarketingChannelId, string>>,
): MarketingChannelDescriptor[] {
  return CHANNEL_DEFS.map((def) => getMarketingChannel(def.id, evidenceRefs));
}

export function getMarketingChannel(
  channelId: MarketingChannelId,
  evidenceRefs?: Partial<Record<MarketingChannelId, string>>,
): MarketingChannelDescriptor {
  const def = CHANNEL_DEFS.find((c) => c.id === channelId);
  if (!def) {
    throw new ValidationError(`Unknown marketing channel: ${channelId}`);
  }
  const evidenceRef = evidenceRefs?.[channelId]?.trim() || null;
  return {
    id: def.id,
    displayName: def.displayName,
    status: evidenceRef ? "evidence_recorded_not_live_verified" : "not_configured",
    publicationCapable: evidenceRef !== null,
    evidenceRef,
    note: def.note,
  };
}

// ---------------------------------------------------------------------------
// Business growth workflow templates
// ---------------------------------------------------------------------------

export type GrowthTemplateId =
  | "press"
  | "digital"
  | "automate"
  | "labs"
  | "media"
  | "quant_limited";

export interface GrowthWorkflowTemplate {
  id: GrowthTemplateId;
  displayName: string;
  brandId: BrandId | null;
  allowedChannels: readonly MarketingChannelId[];
  guardrails: readonly string[];
  prohibitedTactics: readonly string[];
  /** Extra policy guards, e.g. KDP for Press. */
  policyGuards: readonly string[];
  quantLimited: boolean;
}

export const GROWTH_WORKFLOW_TEMPLATES: readonly GrowthWorkflowTemplate[] = [
  {
    id: "press",
    displayName: "TRINITY PRESS — books & publishing growth",
    brandId: "TRINITY_PRESS",
    allowedChannels: ["kdp", "website", "email", "social_planner", "creative_studio"],
    guardrails: [
      "Honest metadata: title/subtitle/keywords describe the actual book",
      "Reviews only from genuine readers; never solicited with incentives",
      "Claims about outcomes substantiated or removed",
    ],
    prohibitedTactics: ["fake reviews", "incentivized reviews", "review exchange", "rank manipulation", "keyword stuffing"],
    policyGuards: [
      "KDP: no fake, purchased, exchanged or incentivized reviews",
      "KDP: no rank/category manipulation, click farms or incentivized downloads",
      "KDP: no misleading metadata, keyword stuffing or duplicate content",
      "KDP: AI-generated content disclosure where KDP requires it",
    ],
    quantLimited: false,
  },
  {
    id: "digital",
    displayName: "TRINITY DIGITAL — downloadable products growth",
    brandId: "TRINITY_DIGITAL",
    allowedChannels: ["marketplace_listing", "website", "email", "social_planner", "creative_studio", "gohighlevel"],
    guardrails: ["Accurate previews of the actual product", "Clear license terms", "No deceptive urgency/scarcity"],
    prohibitedTactics: ["fake reviews", "bait-and-switch pricing", "deceptive scarcity"],
    policyGuards: ["Marketplace policy of the listing channel applies"],
    quantLimited: false,
  },
  {
    id: "automate",
    displayName: "TRINITY AUTOMATE — AI automation packages growth",
    brandId: "TRINITY_AUTOMATE",
    allowedChannels: ["website", "email", "gohighlevel", "social_planner", "creative_studio"],
    guardrails: [
      "Demo/sandbox evidence before capability claims",
      "No guaranteed ROI or savings claims; ranges need substantiation",
      "Consent-based outbound only",
    ],
    prohibitedTactics: ["guaranteed ROI claims", "spam outbound", "fake case studies"],
    policyGuards: ["Client data never used in marketing without written consent"],
    quantLimited: false,
  },
  {
    id: "labs",
    displayName: "TRINITY LABS — micro-SaaS / tools growth",
    brandId: "TRINITY_LABS",
    allowedChannels: ["website", "email", "social_planner", "gohighlevel"],
    guardrails: ["Honest feature/pricing pages", "Self-serve cancellation", "Experiment guardrails enforced"],
    prohibitedTactics: ["dark patterns", "forced continuity", "fake testimonials"],
    policyGuards: ["CRO checklist must pass before publication"],
    quantLimited: false,
  },
  {
    id: "media",
    displayName: "TRINITY MEDIA — newsletters / directories / affiliate growth",
    brandId: "TRINITY_MEDIA",
    allowedChannels: ["website", "email", "social_planner", "creative_studio"],
    guardrails: [
      "Affiliate/sponsored content disclosed clearly",
      "Double opt-in for email lists",
      "No purchased lists",
    ],
    prohibitedTactics: ["undisclosed affiliate links", "purchased email lists", "fake subscriber counts"],
    policyGuards: ["Affiliate disclosure required on every monetized recommendation"],
    quantLimited: false,
  },
  {
    id: "quant_limited",
    displayName: "TRINITY QUANT (limited) — education-only marketing",
    brandId: null,
    allowedChannels: ["website", "email"],
    guardrails: [
      "Educational content only; no performance, return or win-rate advertising",
      "No guaranteed-return or risk-free language, ever",
      "Marketing never accesses trading credentials, broker accounts or trading/risk policies",
      "Owner approval required for every publication; paper/simulated results labeled as such and never presented as income",
    ],
    prohibitedTactics: ["guaranteed returns", "performance advertising", "signal selling with return promises"],
    policyGuards: ["Quant isolation: no trading credentials/policies in any marketing input"],
    quantLimited: true,
  },
];

export function getGrowthTemplate(templateId: GrowthTemplateId): GrowthWorkflowTemplate {
  const found = GROWTH_WORKFLOW_TEMPLATES.find((t) => t.id === templateId);
  if (!found) {
    throw new ValidationError(`Unknown growth workflow template: ${templateId}`);
  }
  return cloneRecord(found);
}

/** Template-aware tactic validation (Press adds KDP guards, Quant adds performance ban). */
export function validateTemplateTactic(
  templateId: GrowthTemplateId,
  tactic: string,
): MarketingValidationResult {
  const template = getGrowthTemplate(templateId);
  return validateMarketingTactic(tactic, { quantLimited: template.quantLimited });
}

export function assertTemplateTacticAllowed(templateId: GrowthTemplateId, tactic: string): void {
  const result = validateTemplateTactic(templateId, tactic);
  if (!result.ok) {
    throw new ValidationError(
      `Tactic rejected for template ${templateId}: ${result.violations.map((v) => v.code).join(", ")}`,
      { violations: result.violations.map((v) => v.code), templateId },
    );
  }
}

// ---------------------------------------------------------------------------
// Per-business marketing context registry (anti cross-contamination)
// ---------------------------------------------------------------------------

const FORBIDDEN_INPUT_KEYS: ReadonlySet<string> = new Set([
  "apikey",
  "api_key",
  "tradingcredential",
  "tradingcredentials",
  "trading_credential",
  "trading_credentials",
  "brokerpassword",
  "broker_password",
  "brokerapikey",
  "quantpolicy",
  "quant_policy",
  "tradingpolicy",
  "trading_policy",
  "riskpolicy",
  "risk_policy",
  "privatekey",
  "private_key",
  "password",
  "secret",
  "credential",
  "credentials",
]);

/**
 * Quant isolation: marketing inputs must never carry trading credentials or
 * trading/risk policies, at any nesting level.
 */
export function assertNoTradingSecrets(value: unknown, path = "input"): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoTradingSecrets(item, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_INPUT_KEYS.has(key.toLowerCase())) {
        throw new ValidationError(
          `Marketing must never access trading credentials or policies; forbidden field at ${path}.${key}`,
        );
      }
      assertNoTradingSecrets(nested, `${path}.${key}`);
    }
  }
}

export interface SubstantiatedClaim {
  id: string;
  text: string;
  substantiationRefs: string[];
  status: "substantiated";
}

export interface MarketingContext {
  id: string;
  workspaceId: string;
  businessId: string;
  brandId: BrandId | null;
  /** "quant" contexts are quant-limited (no performance advertising). */
  businessKind: string;
  quantLimited: boolean;
  positioning: string;
  audience: { description: string; segments: string[] };
  offer: { name: string; description: string; priceMinor: number | null; currency: CurrencyCode | null };
  voice: { tone: string; doNotSay: string[] };
  claims: SubstantiatedClaim[];
  prohibitedClaims: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface RegisterMarketingContextInput {
  workspaceId: string;
  businessId: string;
  brandId?: BrandId;
  businessKind?: string;
  positioning: string;
  audience: { description: string; segments?: string[] };
  offer: { name: string; description: string; priceMinor?: number; currency?: string };
  voice: { tone: string; doNotSay?: string[] };
  claims?: { text: string; substantiationRefs: string[] }[];
  prohibitedClaims?: string[];
  now?: Date;
}

export interface MarketingContextSnapshot {
  contexts: MarketingContext[];
}

export class MarketingContextRegistry {
  private readonly contexts = new Map<string, MarketingContext>();
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;

  public constructor(options?: { clock?: EngineClock; ids?: IdGenerator }) {
    this.clock = options?.clock ?? systemClock;
    this.ids = options?.ids ?? uuidIdGenerator;
  }

  private buildContext(
    input: RegisterMarketingContextInput,
    existing: MarketingContext | null,
  ): MarketingContext {
    assertNoTradingSecrets(input);
    const workspaceId = assertNonEmpty(input.workspaceId, "workspaceId");
    const businessId = assertNonEmpty(input.businessId, "businessId");
    const businessKind = (input.businessKind ?? "standard").trim().toLowerCase() || "standard";
    const quantLimited = businessKind === "quant";
    const positioning = assertNonEmpty(input.positioning, "positioning");
    const audienceDescription = assertNonEmpty(input.audience.description, "audience.description");
    const offerName = assertNonEmpty(input.offer.name, "offer.name");
    const offerDescription = assertNonEmpty(input.offer.description, "offer.description");
    const tone = assertNonEmpty(input.voice.tone, "voice.tone");
    // Customer-facing context text is copy: absolute prohibitions apply.
    for (const text of [positioning, audienceDescription, offerName, offerDescription]) {
      assertMarketingCopy(text, { quantLimited });
    }
    const claims: SubstantiatedClaim[] = (input.claims ?? []).map((claim) => {
      const refs = claim.substantiationRefs.map((ref) => assertNonEmpty(ref, "substantiationRef"));
      assertMarketingClaim({ text: claim.text, substantiationRefs: refs, quantLimited });
      return {
        id: this.ids.next("claim"),
        text: assertNonEmpty(claim.text, "claim.text"),
        substantiationRefs: refs,
        status: "substantiated" as const,
      };
    });
    const nowIso = (input.now ?? this.clock.now()).toISOString();
    return {
      id: existing?.id ?? this.ids.next("mctx"),
      workspaceId,
      businessId,
      brandId: input.brandId ?? existing?.brandId ?? null,
      businessKind,
      quantLimited,
      positioning,
      audience: {
        description: audienceDescription,
        segments: (input.audience.segments ?? []).map((s) => assertNonEmpty(s, "audience.segment")),
      },
      offer: {
        name: offerName,
        description: offerDescription,
        priceMinor:
          input.offer.priceMinor !== undefined
            ? assertNonNegativeMinor(input.offer.priceMinor, "offer.priceMinor")
            : null,
        currency: input.offer.currency !== undefined ? assertCurrency(input.offer.currency) : null,
      },
      voice: {
        tone,
        doNotSay: (input.voice.doNotSay ?? []).map((s) => assertNonEmpty(s, "voice.doNotSay")),
      },
      claims,
      prohibitedClaims: (input.prohibitedClaims ?? []).map((s) =>
        assertNonEmpty(s, "prohibitedClaim"),
      ),
      version: existing ? existing.version + 1 : 1,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
  }

  /** One active context per (workspace, business); re-registering conflicts. */
  public registerContext(input: RegisterMarketingContextInput): MarketingContext {
    const workspaceId = assertNonEmpty(input.workspaceId, "workspaceId");
    const businessId = assertNonEmpty(input.businessId, "businessId");
    for (const existing of this.contexts.values()) {
      if (existing.workspaceId === workspaceId && existing.businessId === businessId) {
        throw new ConflictError(
          `Marketing context already exists for business ${businessId}; use updateContext`,
        );
      }
    }
    const context = this.buildContext(input, null);
    this.contexts.set(context.id, context);
    return cloneRecord(context);
  }

  public updateContext(
    contextId: string,
    input: RegisterMarketingContextInput,
  ): MarketingContext {
    const existing = this.contexts.get(contextId);
    if (!existing) {
      throw new NotFoundError("Marketing context not found");
    }
    if (existing.workspaceId !== input.workspaceId || existing.businessId !== input.businessId) {
      throw new ValidationError(
        "A marketing context cannot be moved to another workspace/business (cross-contamination)",
      );
    }
    const updated = this.buildContext(input, existing);
    this.contexts.set(updated.id, updated);
    return cloneRecord(updated);
  }

  public getContextForBusiness(workspaceId: string, businessId: string): MarketingContext {
    for (const context of this.contexts.values()) {
      if (context.workspaceId === workspaceId && context.businessId === businessId) {
        return cloneRecord(context);
      }
    }
    throw new NotFoundError("No marketing context registered for this business");
  }

  /**
   * Anti cross-contamination gate: resolve a context for use by a business.
   * Business A's context can never be used for business B (or another
   * workspace), even if the caller knows the context id.
   */
  public resolveContextForUse(input: {
    contextId: string;
    workspaceId: string;
    businessId: string;
  }): MarketingContext {
    const context = this.contexts.get(input.contextId);
    if (!context) {
      throw new NotFoundError("Marketing context not found");
    }
    if (context.workspaceId !== input.workspaceId || context.businessId !== input.businessId) {
      throw new PolicyBlockedError(
        `Marketing context ${context.id} belongs to business ${context.businessId} in workspace ${context.workspaceId}; it cannot be used for business ${input.businessId} (cross-contamination)`,
        "APPROVAL_REQUIRED",
        403,
        { contextId: context.id, ownerBusinessId: context.businessId, requestedBusinessId: input.businessId },
      );
    }
    return cloneRecord(context);
  }

  public listContexts(workspaceId: string): MarketingContext[] {
    return [...this.contexts.values()]
      .filter((c) => c.workspaceId === workspaceId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((c) => cloneRecord(c));
  }

  public snapshot(): MarketingContextSnapshot {
    return cloneRecord({ contexts: [...this.contexts.values()] });
  }

  public static restore(
    snapshot: MarketingContextSnapshot,
    options?: { clock?: EngineClock; ids?: IdGenerator },
  ): MarketingContextRegistry {
    const registry = new MarketingContextRegistry(options);
    for (const context of snapshot.contexts) {
      registry.contexts.set(context.id, cloneRecord(context));
    }
    return registry;
  }
}

// ---------------------------------------------------------------------------
// Marketing workflow engine (state machine)
// ---------------------------------------------------------------------------

export const MARKETING_WORKFLOW_STAGES = [
  "objective",
  "research",
  "positioning",
  "offer",
  "brief",
  "assets",
  "campaign",
  "compliance",
  "approval",
  "publication_authorized",
  "analytics",
  "optimization",
  "completed",
] as const;

export type MarketingWorkflowStage = (typeof MARKETING_WORKFLOW_STAGES)[number];

export interface WorkflowArtifact {
  stage: MarketingWorkflowStage;
  evidenceRefs: string[];
  note: string;
  at: string;
}

export interface WorkflowApproval {
  approvedBy: string;
  approvalRef: string;
  role: "owner";
  approvedAt: string;
}

export interface ComplianceReport {
  passed: true;
  croChecklistPassed: boolean;
  evidenceRefs: string[];
  reportedAt: string;
}

export interface MarketingWorkflow {
  id: string;
  workspaceId: string;
  businessId: string;
  contextId: string;
  templateId: GrowthTemplateId | null;
  channelId: MarketingChannelId;
  objective: string;
  stage: MarketingWorkflowStage;
  status: "in_progress" | "completed" | "cancelled";
  artifacts: WorkflowArtifact[];
  copyText: string | null;
  complianceReport: ComplianceReport | null;
  approval: WorkflowApproval | null;
  publication: {
    authorizedAt: string;
    channelId: MarketingChannelId;
    channelStatus: MarketingChannelDescriptor["status"];
    /** This module authorizes; it never claims a live publication happened. */
    livePublished: false;
    note: string;
  } | null;
  history: { from: MarketingWorkflowStage; to: MarketingWorkflowStage; at: string }[];
  createdAt: string;
  updatedAt: string;
}

export interface MarketingWorkflowSnapshot {
  workflows: MarketingWorkflow[];
}

/**
 * Linear state machine:
 * objective → research → positioning → offer → brief → assets → campaign →
 * compliance → approval → publication_authorized → analytics →
 * optimization → completed.
 *
 * Gates: evidence required to leave research/assets/analytics; validated
 * copy required to enter compliance; a passing compliance report to enter
 * approval; owner approval + EXTERNAL_PUBLICATION_ENABLED + a channel with
 * recorded evidence to enter publication_authorized (blocked by default).
 */
export class MarketingWorkflowEngine {
  private readonly workflows = new Map<string, MarketingWorkflow>();
  private readonly contexts: MarketingContextRegistry;
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;
  private readonly externalPublicationEnabled: boolean;
  private readonly channelEvidenceRefs: Partial<Record<MarketingChannelId, string>>;

  public constructor(options: {
    contexts: MarketingContextRegistry;
    clock?: EngineClock;
    ids?: IdGenerator;
    /** Defaults to the EXTERNAL_PUBLICATION_ENABLED env flag (default off). */
    externalPublicationEnabled?: boolean;
    channelEvidenceRefs?: Partial<Record<MarketingChannelId, string>>;
  }) {
    this.contexts = options.contexts;
    this.clock = options.clock ?? systemClock;
    this.ids = options.ids ?? uuidIdGenerator;
    this.externalPublicationEnabled =
      options.externalPublicationEnabled ?? isExternalPublicationEnabled();
    this.channelEvidenceRefs = options.channelEvidenceRefs ?? {};
  }

  public channelDescriptor(channelId: MarketingChannelId): MarketingChannelDescriptor {
    return getMarketingChannel(channelId, this.channelEvidenceRefs);
  }

  public createWorkflow(input: {
    workspaceId: string;
    businessId: string;
    contextId: string;
    objective: string;
    channelId: MarketingChannelId;
    templateId?: GrowthTemplateId;
    now?: Date;
  }): MarketingWorkflow {
    assertNoTradingSecrets(input);
    const workspaceId = assertNonEmpty(input.workspaceId, "workspaceId");
    const businessId = assertNonEmpty(input.businessId, "businessId");
    // Anti cross-contamination: context must belong to this business.
    const context = this.contexts.resolveContextForUse({
      contextId: input.contextId,
      workspaceId,
      businessId,
    });
    const objective = assertNonEmpty(input.objective, "objective");
    assertMarketingCopy(objective, { quantLimited: context.quantLimited });
    const channel = this.channelDescriptor(input.channelId);
    if (input.templateId !== undefined) {
      const template = getGrowthTemplate(input.templateId);
      if (!template.allowedChannels.includes(channel.id)) {
        throw new ValidationError(
          `Channel ${channel.id} is not allowed for template ${template.id} (allowed: ${template.allowedChannels.join(", ")})`,
        );
      }
      assertTemplateTacticAllowed(template.id, objective);
    }
    const nowIso = (input.now ?? this.clock.now()).toISOString();
    const workflow: MarketingWorkflow = {
      id: this.ids.next("mwf"),
      workspaceId,
      businessId,
      contextId: context.id,
      templateId: input.templateId ?? null,
      channelId: channel.id,
      objective,
      stage: "objective",
      status: "in_progress",
      artifacts: [],
      copyText: null,
      complianceReport: null,
      approval: null,
      publication: null,
      history: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.workflows.set(workflow.id, workflow);
    return cloneRecord(workflow);
  }

  private getMutable(workflowId: string): MarketingWorkflow {
    const workflow = this.workflows.get(workflowId);
    if (!workflow) {
      throw new NotFoundError("Marketing workflow not found");
    }
    return workflow;
  }

  public getWorkflow(workspaceId: string, workflowId: string): MarketingWorkflow {
    const workflow = this.getMutable(workflowId);
    if (workflow.workspaceId !== workspaceId) {
      throw new NotFoundError("Marketing workflow not found in workspace");
    }
    return cloneRecord(workflow);
  }

  /** Attach customer-facing copy; absolute prohibitions are enforced here. */
  public attachCopy(workflowId: string, copyText: string, now?: Date): MarketingWorkflow {
    const workflow = this.getMutable(workflowId);
    if (workflow.status !== "in_progress") {
      throw new ConflictError(`Workflow is ${workflow.status}; copy cannot be attached`);
    }
    const allowedStages: MarketingWorkflowStage[] = ["brief", "assets", "campaign", "compliance"];
    if (!allowedStages.includes(workflow.stage)) {
      throw new ConflictError(
        `Copy can only be attached during ${allowedStages.join("/")} (current stage: ${workflow.stage})`,
      );
    }
    const context = this.contexts.resolveContextForUse({
      contextId: workflow.contextId,
      workspaceId: workflow.workspaceId,
      businessId: workflow.businessId,
    });
    assertMarketingCopy(copyText, { quantLimited: context.quantLimited });
    workflow.copyText = assertNonEmpty(copyText, "copyText");
    workflow.updatedAt = (now ?? this.clock.now()).toISOString();
    return cloneRecord(workflow);
  }

  /** Owner approval; only recordable while the workflow is in `approval`. */
  public recordApproval(
    workflowId: string,
    input: { approvedBy: string; approvalRef: string; role: string; now?: Date },
  ): MarketingWorkflow {
    const workflow = this.getMutable(workflowId);
    if (workflow.status !== "in_progress" || workflow.stage !== "approval") {
      throw new ConflictError(
        `Owner approval can only be recorded in the approval stage (current: ${workflow.stage}/${workflow.status})`,
      );
    }
    if (input.role !== "owner") {
      throw new PolicyBlockedError(
        "Publication approval must come from the owner",
        "APPROVAL_REQUIRED",
        403,
        { workflowId: workflow.id, role: input.role },
      );
    }
    workflow.approval = {
      approvedBy: assertNonEmpty(input.approvedBy, "approvedBy"),
      approvalRef: assertNonEmpty(input.approvalRef, "approvalRef"),
      role: "owner",
      approvedAt: (input.now ?? this.clock.now()).toISOString(),
    };
    workflow.updatedAt = workflow.approval.approvedAt;
    return cloneRecord(workflow);
  }

  public advance(
    workflowId: string,
    input?: {
      evidenceRefs?: string[];
      note?: string;
      complianceReport?: { passed: boolean; croChecklistPassed: boolean; evidenceRefs: string[] };
      now?: Date;
    },
  ): MarketingWorkflow {
    const workflow = this.getMutable(workflowId);
    if (workflow.status !== "in_progress") {
      throw new ConflictError(`Workflow is ${workflow.status}; it cannot advance`);
    }
    const index = MARKETING_WORKFLOW_STAGES.indexOf(workflow.stage);
    const next = MARKETING_WORKFLOW_STAGES[index + 1];
    if (!next) {
      throw new ConflictError("Workflow is already at the final stage");
    }
    const evidenceRefs = (input?.evidenceRefs ?? []).filter((ref) => ref.trim().length > 0);
    const requireEvidence = (what: string): void => {
      if (evidenceRefs.length === 0) {
        throw new ValidationError(
          `Advancing ${workflow.stage} → ${next} requires evidence references (${what})`,
        );
      }
    };

    switch (next) {
      case "positioning":
        requireEvidence("research evidence");
        break;
      case "campaign":
        requireEvidence("asset evidence (e.g. Creative Studio project reference)");
        break;
      case "compliance": {
        if (!workflow.copyText) {
          throw new ValidationError(
            "Advancing campaign → compliance requires attached copy (attachCopy) to validate",
          );
        }
        const context = this.contexts.resolveContextForUse({
          contextId: workflow.contextId,
          workspaceId: workflow.workspaceId,
          businessId: workflow.businessId,
        });
        assertMarketingCopy(workflow.copyText, { quantLimited: context.quantLimited });
        break;
      }
      case "approval": {
        const report = input?.complianceReport;
        if (!report || report.passed !== true) {
          throw new PolicyBlockedError(
            "Advancing compliance → approval requires a passing compliance report",
            "APPROVAL_REQUIRED",
            403,
            { workflowId: workflow.id },
          );
        }
        if (workflow.channelId === "website" && report.croChecklistPassed !== true) {
          throw new PolicyBlockedError(
            "Website publication requires a passing CRO checklist in the compliance report",
            "APPROVAL_REQUIRED",
            403,
            { workflowId: workflow.id },
          );
        }
        const refs = report.evidenceRefs.filter((ref) => ref.trim().length > 0);
        if (refs.length === 0) {
          throw new ValidationError("Compliance report requires evidence references");
        }
        workflow.complianceReport = {
          passed: true,
          croChecklistPassed: report.croChecklistPassed === true,
          evidenceRefs: refs,
          reportedAt: (input?.now ?? this.clock.now()).toISOString(),
        };
        break;
      }
      case "publication_authorized": {
        if (!workflow.approval) {
          throw new PolicyBlockedError(
            "Publication requires explicit owner approval (recordApproval) before it can be authorized",
            "APPROVAL_REQUIRED",
            403,
            { workflowId: workflow.id },
          );
        }
        if (!this.externalPublicationEnabled) {
          throw new PolicyBlockedError(
            `External publication is blocked: ${EXTERNAL_PUBLICATION_ENV_VAR} is not enabled`,
            "APPROVAL_REQUIRED",
            403,
            { workflowId: workflow.id, envVar: EXTERNAL_PUBLICATION_ENV_VAR },
          );
        }
        const channel = this.channelDescriptor(workflow.channelId);
        if (channel.status === "not_configured") {
          throw new PolicyBlockedError(
            `Channel ${channel.id} is not_configured; publication cannot be authorized without recorded channel evidence`,
            "TRANSPORT_UNCONFIGURED",
            409,
            { workflowId: workflow.id, channelId: channel.id },
          );
        }
        workflow.publication = {
          authorizedAt: (input?.now ?? this.clock.now()).toISOString(),
          channelId: channel.id,
          channelStatus: channel.status,
          livePublished: false,
          note: "Publication authorized only; this module does not publish and does not claim a live publication.",
        };
        break;
      }
      case "optimization":
        requireEvidence("observed analytics evidence");
        break;
      case "completed":
        if (evidenceRefs.length === 0 && !input?.note?.trim()) {
          throw new ValidationError(
            "Completing the workflow requires an optimization note or evidence references",
          );
        }
        break;
      default:
        break;
    }

    const nowIso = (input?.now ?? this.clock.now()).toISOString();
    workflow.history.push({ from: workflow.stage, to: next, at: nowIso });
    workflow.artifacts.push({
      stage: next,
      evidenceRefs,
      note: input?.note?.trim() ?? "",
      at: nowIso,
    });
    workflow.stage = next;
    if (next === "completed") {
      workflow.status = "completed";
    }
    workflow.updatedAt = nowIso;
    return cloneRecord(workflow);
  }

  public cancel(workflowId: string, reason: string, now?: Date): MarketingWorkflow {
    const workflow = this.getMutable(workflowId);
    if (workflow.status !== "in_progress") {
      throw new ConflictError(`Workflow is ${workflow.status}; it cannot be cancelled`);
    }
    assertNonEmpty(reason, "reason");
    workflow.status = "cancelled";
    workflow.updatedAt = (now ?? this.clock.now()).toISOString();
    return cloneRecord(workflow);
  }

  public snapshot(): MarketingWorkflowSnapshot {
    return cloneRecord({ workflows: [...this.workflows.values()] });
  }

  public static restore(
    snapshot: MarketingWorkflowSnapshot,
    options: {
      contexts: MarketingContextRegistry;
      clock?: EngineClock;
      ids?: IdGenerator;
      externalPublicationEnabled?: boolean;
      channelEvidenceRefs?: Partial<Record<MarketingChannelId, string>>;
    },
  ): MarketingWorkflowEngine {
    const engine = new MarketingWorkflowEngine(options);
    for (const workflow of snapshot.workflows) {
      engine.workflows.set(workflow.id, cloneRecord(workflow));
    }
    return engine;
  }
}

// ---------------------------------------------------------------------------
// Marketing analytics (observed vs estimate; evidence-based attribution)
// ---------------------------------------------------------------------------

export type MetricBasis = "observed" | "estimate";

export interface MetricObservation {
  id: string;
  workspaceId: string;
  businessId: string;
  campaignId: string | null;
  metric: string;
  value: number;
  unit: string;
  basis: MetricBasis;
  sourceRef: string | null;
  assumptions: string[];
  observedAt: string;
  containsPersonalData: boolean;
  consentBasis: string | null;
  privacyFlags: string[];
}

export type AttributionModel =
  | "first_touch"
  | "last_touch"
  | "linear"
  | "time_decay"
  | "self_reported";

export interface AttributionRecord {
  id: string;
  workspaceId: string;
  businessId: string;
  campaignId: string;
  model: AttributionModel;
  /** self_reported attribution is an estimate, never observed fact. */
  basis: MetricBasis;
  conversions: number;
  revenueMinor: number;
  currency: CurrencyCode;
  evidenceRefs: string[];
  assumptions: string[];
  consentStatus: "granted" | "aggregated_no_personal_data";
  recordedAt: string;
}

export interface MetricSummary {
  metric: string;
  unit: string;
  observed: { total: number; count: number };
  estimates: { total: number; count: number; label: "estimate_not_observed" };
  /** Deliberately no blended total: estimates never merge into observed. */
  blendedTotal: null;
}

export interface MarketingAnalyticsSnapshot {
  observations: MetricObservation[];
  attributions: AttributionRecord[];
}

export class MarketingAnalytics {
  private observations: MetricObservation[] = [];
  private attributions: AttributionRecord[] = [];
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;

  public constructor(options?: { clock?: EngineClock; ids?: IdGenerator }) {
    this.clock = options?.clock ?? systemClock;
    this.ids = options?.ids ?? uuidIdGenerator;
  }

  public recordMetric(input: {
    workspaceId: string;
    businessId: string;
    campaignId?: string;
    metric: string;
    value: number;
    unit: string;
    basis: MetricBasis;
    sourceRef?: string;
    assumptions?: string[];
    observedAt: string;
    containsPersonalData?: boolean;
    consentBasis?: string;
    privacyFlags?: string[];
  }): MetricObservation {
    assertNoTradingSecrets(input);
    if (!Number.isFinite(input.value)) {
      throw new ValidationError("value must be a finite number");
    }
    const assumptions = (input.assumptions ?? []).filter((a) => a.trim().length > 0);
    if (input.basis === "observed" && !input.sourceRef?.trim()) {
      throw new ValidationError(
        "Observed metrics require a sourceRef (where the observation came from); otherwise record them as estimates",
      );
    }
    if (input.basis === "estimate" && assumptions.length === 0) {
      throw new ValidationError("Estimated metrics require explicit assumptions and are labeled as estimates");
    }
    const containsPersonalData = input.containsPersonalData === true;
    const privacyFlags = (input.privacyFlags ?? []).map((f) => assertNonEmpty(f, "privacyFlag"));
    if (containsPersonalData) {
      if (!input.consentBasis?.trim()) {
        throw new ValidationError("Metrics containing personal data require a consentBasis");
      }
      if (!privacyFlags.includes("consent_verified")) {
        throw new ValidationError(
          "Metrics containing personal data require the consent_verified privacy flag",
        );
      }
    }
    const observation: MetricObservation = {
      id: this.ids.next("metric"),
      workspaceId: assertNonEmpty(input.workspaceId, "workspaceId"),
      businessId: assertNonEmpty(input.businessId, "businessId"),
      campaignId: input.campaignId?.trim() || null,
      metric: assertNonEmpty(input.metric, "metric").toLowerCase(),
      value: input.value,
      unit: assertNonEmpty(input.unit, "unit"),
      basis: input.basis,
      sourceRef: input.sourceRef?.trim() || null,
      assumptions,
      observedAt: parseIsoDate(input.observedAt, "observedAt").toISOString(),
      containsPersonalData,
      consentBasis: input.consentBasis?.trim() || null,
      privacyFlags,
    };
    this.observations.push(observation);
    return cloneRecord(observation);
  }

  public summarizeMetric(input: {
    workspaceId: string;
    businessId: string;
    metric: string;
    campaignId?: string;
  }): MetricSummary {
    const metric = assertNonEmpty(input.metric, "metric").toLowerCase();
    const rows = this.observations.filter(
      (o) =>
        o.workspaceId === input.workspaceId &&
        o.businessId === input.businessId &&
        o.metric === metric &&
        (input.campaignId === undefined || o.campaignId === input.campaignId),
    );
    const units = new Set(rows.map((r) => r.unit));
    if (units.size > 1) {
      throw new ValidationError(`Metric ${metric} has mixed units (${[...units].join(", ")}); summarize per unit`);
    }
    const observed = rows.filter((r) => r.basis === "observed");
    const estimates = rows.filter((r) => r.basis === "estimate");
    return {
      metric,
      unit: rows[0]?.unit ?? "",
      observed: {
        total: observed.reduce((sum, r) => sum + r.value, 0),
        count: observed.length,
      },
      estimates: {
        total: estimates.reduce((sum, r) => sum + r.value, 0),
        count: estimates.length,
        label: "estimate_not_observed",
      },
      blendedTotal: null,
    };
  }

  /**
   * Attribution is never fabricated: it requires evidence references, a
   * consent status compatible with the data, and self-reported attribution
   * is labeled an estimate with assumptions.
   */
  public recordAttribution(input: {
    workspaceId: string;
    businessId: string;
    campaignId: string;
    model: AttributionModel;
    conversions: number;
    revenueMinor: number;
    currency: string;
    evidenceRefs: string[];
    assumptions?: string[];
    consentStatus: "granted" | "denied" | "unknown" | "aggregated_no_personal_data";
    now?: Date;
  }): AttributionRecord {
    assertNoTradingSecrets(input);
    const evidenceRefs = input.evidenceRefs.filter((ref) => ref.trim().length > 0);
    if (evidenceRefs.length === 0) {
      throw new ValidationError(
        "Attribution requires evidence references; unattributed revenue must not be assigned to a campaign without evidence",
      );
    }
    if (input.consentStatus === "denied" || input.consentStatus === "unknown") {
      throw new ValidationError(
        `Attribution with consentStatus=${input.consentStatus} is rejected; use granted consent or aggregated_no_personal_data`,
      );
    }
    if (!Number.isInteger(input.conversions) || input.conversions < 0) {
      throw new ValidationError("conversions must be a non-negative integer");
    }
    const assumptions = (input.assumptions ?? []).filter((a) => a.trim().length > 0);
    const basis: MetricBasis = input.model === "self_reported" ? "estimate" : "observed";
    if (basis === "estimate" && assumptions.length === 0) {
      throw new ValidationError("Self-reported attribution is an estimate and requires explicit assumptions");
    }
    const record: AttributionRecord = {
      id: this.ids.next("attr"),
      workspaceId: assertNonEmpty(input.workspaceId, "workspaceId"),
      businessId: assertNonEmpty(input.businessId, "businessId"),
      campaignId: assertNonEmpty(input.campaignId, "campaignId"),
      model: input.model,
      basis,
      conversions: input.conversions,
      revenueMinor: assertNonNegativeMinor(input.revenueMinor, "revenueMinor"),
      currency: assertCurrency(input.currency),
      evidenceRefs,
      assumptions,
      consentStatus: input.consentStatus,
      recordedAt: (input.now ?? this.clock.now()).toISOString(),
    };
    this.attributions.push(record);
    return cloneRecord(record);
  }

  public listAttributions(workspaceId: string, businessId: string): AttributionRecord[] {
    return this.attributions
      .filter((a) => a.workspaceId === workspaceId && a.businessId === businessId)
      .map((a) => cloneRecord(a));
  }

  /** Conversion rate in basis points; null when there is no denominator. */
  public static conversionRateBps(input: { visitors: number; conversions: number }): number | null {
    if (!Number.isInteger(input.visitors) || input.visitors < 0) {
      throw new ValidationError("visitors must be a non-negative integer");
    }
    if (!Number.isInteger(input.conversions) || input.conversions < 0) {
      throw new ValidationError("conversions must be a non-negative integer");
    }
    if (input.conversions > input.visitors) {
      throw new ValidationError("conversions cannot exceed visitors for a conversion rate");
    }
    if (input.visitors === 0) return null;
    return divRoundHalfUp(input.conversions * 10_000, input.visitors);
  }

  public snapshot(): MarketingAnalyticsSnapshot {
    return cloneRecord({ observations: this.observations, attributions: this.attributions });
  }

  public static restore(
    snapshot: MarketingAnalyticsSnapshot,
    options?: { clock?: EngineClock; ids?: IdGenerator },
  ): MarketingAnalytics {
    const analytics = new MarketingAnalytics(options);
    analytics.observations = cloneRecord(snapshot.observations);
    analytics.attributions = cloneRecord(snapshot.attributions);
    return analytics;
  }
}

// ---------------------------------------------------------------------------
// Experimentation (hypothesis, guardrails, sample size, no premature winner)
// ---------------------------------------------------------------------------

/** Acklam's inverse-normal approximation; deterministic, no dependencies. */
function inverseNormalCdf(p: number): number {
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285984469534e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239e0];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838e0, -2.549732539343734e0, 4.374664141464968e0, 2.938163982698783e0];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996e0, 3.754408661907416e0];
  const plow = 0.02425;
  const phigh = 1 - plow;
  let q: number;
  let r: number;
  if (p < plow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p > phigh) {
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  q = p - 0.5;
  r = q * q;
  return (((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q /
    (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}

function normalCdf(z: number): number {
  // Abramowitz–Stegun 7.1.26 erf approximation.
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}

/**
 * Per-variant sample size for a two-proportion test:
 * n = (z_{1-alpha/2} + z_{power})^2 * [p1(1-p1) + p2(1-p2)] / (p2-p1)^2.
 */
export function requiredSampleSizePerVariant(input: {
  baselineRate: number;
  minimumDetectableEffect: number;
  alpha?: number;
  power?: number;
}): number {
  const alpha = input.alpha ?? 0.05;
  const power = input.power ?? 0.8;
  if (!(input.baselineRate > 0 && input.baselineRate < 1)) {
    throw new ValidationError("baselineRate must be in (0, 1)");
  }
  if (!(input.minimumDetectableEffect > 0)) {
    throw new ValidationError("minimumDetectableEffect must be > 0 (absolute rate difference)");
  }
  const p1 = input.baselineRate;
  const p2 = p1 + input.minimumDetectableEffect;
  if (p2 >= 1) {
    throw new ValidationError("baselineRate + minimumDetectableEffect must be < 1");
  }
  if (!(alpha > 0 && alpha < 0.5)) {
    throw new ValidationError("alpha must be in (0, 0.5)");
  }
  if (!(power > 0.5 && power < 1)) {
    throw new ValidationError("power must be in (0.5, 1)");
  }
  const zAlpha = inverseNormalCdf(1 - alpha / 2);
  const zPower = inverseNormalCdf(power);
  const numerator = (zAlpha + zPower) ** 2 * (p1 * (1 - p1) + p2 * (1 - p2));
  return Math.ceil(numerator / input.minimumDetectableEffect ** 2);
}

export interface ExperimentGuardrail {
  metric: string;
  direction: "higher_is_better" | "lower_is_better";
  maxRelativeDegradationBps: number;
}

export interface ExperimentVariantResult {
  variantId: string;
  samples: number;
  conversions: number;
  guardrailValues?: Record<string, number>;
}

export interface Experiment {
  id: string;
  workspaceId: string;
  businessId: string;
  hypothesis: string;
  primaryMetric: string;
  variants: string[];
  controlVariantId: string;
  guardrails: ExperimentGuardrail[];
  baselineRate: number;
  minimumDetectableEffect: number;
  alpha: number;
  power: number;
  requiredSamplesPerVariant: number;
  minDurationDays: number;
  status: "running" | "winner_declared" | "inconclusive_closed";
  results: ExperimentVariantResult[] | null;
  elapsedDays: number | null;
  winnerVariantId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExperimentEvaluation {
  experimentId: string;
  status: "insufficient_data" | "not_significant" | "significant" | "guardrail_breached";
  reasons: string[];
  comparisons: {
    variantId: string;
    rate: number;
    controlRate: number;
    zStatistic: number;
    pValue: number;
    samplesSufficient: boolean;
  }[];
}

export class GrowthExperimentRegistry {
  private readonly experiments = new Map<string, Experiment>();
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;

  public constructor(options?: { clock?: EngineClock; ids?: IdGenerator }) {
    this.clock = options?.clock ?? systemClock;
    this.ids = options?.ids ?? uuidIdGenerator;
  }

  public createExperiment(input: {
    workspaceId: string;
    businessId: string;
    hypothesis: string;
    primaryMetric: string;
    variants: string[];
    guardrails?: ExperimentGuardrail[];
    baselineRate: number;
    minimumDetectableEffect: number;
    alpha?: number;
    power?: number;
    minDurationDays: number;
    now?: Date;
  }): Experiment {
    assertNoTradingSecrets(input);
    const variants = input.variants.map((v) => assertNonEmpty(v, "variant"));
    if (variants.length < 2 || new Set(variants).size !== variants.length) {
      throw new ValidationError("An experiment needs at least two distinct variants (first is control)");
    }
    if (!Number.isInteger(input.minDurationDays) || input.minDurationDays < 1) {
      throw new ValidationError("minDurationDays must be a positive integer");
    }
    const guardrails = (input.guardrails ?? []).map((g) => {
      if (
        !Number.isInteger(g.maxRelativeDegradationBps) ||
        g.maxRelativeDegradationBps < 0 ||
        g.maxRelativeDegradationBps > 10_000
      ) {
        throw new ValidationError("maxRelativeDegradationBps must be an integer in [0, 10000]");
      }
      return { ...g, metric: assertNonEmpty(g.metric, "guardrail.metric") };
    });
    const alpha = input.alpha ?? 0.05;
    const power = input.power ?? 0.8;
    const nowIso = (input.now ?? this.clock.now()).toISOString();
    const experiment: Experiment = {
      id: this.ids.next("exp"),
      workspaceId: assertNonEmpty(input.workspaceId, "workspaceId"),
      businessId: assertNonEmpty(input.businessId, "businessId"),
      hypothesis: assertNonEmpty(input.hypothesis, "hypothesis"),
      primaryMetric: assertNonEmpty(input.primaryMetric, "primaryMetric"),
      variants,
      controlVariantId: variants[0]!,
      guardrails,
      baselineRate: input.baselineRate,
      minimumDetectableEffect: input.minimumDetectableEffect,
      alpha,
      power,
      requiredSamplesPerVariant: requiredSampleSizePerVariant({
        baselineRate: input.baselineRate,
        minimumDetectableEffect: input.minimumDetectableEffect,
        alpha,
        power,
      }),
      minDurationDays: input.minDurationDays,
      status: "running",
      results: null,
      elapsedDays: null,
      winnerVariantId: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.experiments.set(experiment.id, experiment);
    return cloneRecord(experiment);
  }

  private getMutable(experimentId: string): Experiment {
    const experiment = this.experiments.get(experimentId);
    if (!experiment) {
      throw new NotFoundError("Experiment not found");
    }
    return experiment;
  }

  public recordResults(
    experimentId: string,
    input: { results: ExperimentVariantResult[]; elapsedDays: number; now?: Date },
  ): Experiment {
    const experiment = this.getMutable(experimentId);
    if (experiment.status !== "running") {
      throw new ConflictError(`Experiment is ${experiment.status}; results are closed`);
    }
    if (!Number.isFinite(input.elapsedDays) || input.elapsedDays < 0) {
      throw new ValidationError("elapsedDays must be a non-negative number");
    }
    for (const result of input.results) {
      if (!experiment.variants.includes(result.variantId)) {
        throw new ValidationError(`Unknown variant in results: ${result.variantId}`);
      }
      if (!Number.isInteger(result.samples) || result.samples < 0) {
        throw new ValidationError("samples must be a non-negative integer");
      }
      if (
        !Number.isInteger(result.conversions) ||
        result.conversions < 0 ||
        result.conversions > result.samples
      ) {
        throw new ValidationError("conversions must be an integer in [0, samples]");
      }
    }
    experiment.results = cloneRecord(input.results);
    experiment.elapsedDays = input.elapsedDays;
    experiment.updatedAt = (input.now ?? this.clock.now()).toISOString();
    return cloneRecord(experiment);
  }

  private guardrailBreaches(experiment: Experiment, variantId: string): string[] {
    const breaches: string[] = [];
    const control = experiment.results?.find((r) => r.variantId === experiment.controlVariantId);
    const variant = experiment.results?.find((r) => r.variantId === variantId);
    if (!control || !variant) return breaches;
    for (const guardrail of experiment.guardrails) {
      const controlValue = control.guardrailValues?.[guardrail.metric];
      const variantValue = variant.guardrailValues?.[guardrail.metric];
      if (controlValue === undefined || variantValue === undefined) {
        breaches.push(`guardrail ${guardrail.metric}: missing values for control/variant`);
        continue;
      }
      if (controlValue === 0) continue;
      const relativeChangeBps = ((variantValue - controlValue) / Math.abs(controlValue)) * 10_000;
      const degradationBps =
        guardrail.direction === "higher_is_better" ? -relativeChangeBps : relativeChangeBps;
      if (degradationBps > guardrail.maxRelativeDegradationBps) {
        breaches.push(
          `guardrail ${guardrail.metric} degraded ${Math.round(degradationBps)}bps > allowed ${guardrail.maxRelativeDegradationBps}bps`,
        );
      }
    }
    return breaches;
  }

  public evaluate(experimentId: string): ExperimentEvaluation {
    const experiment = this.getMutable(experimentId);
    const reasons: string[] = [];
    const comparisons: ExperimentEvaluation["comparisons"] = [];
    if (!experiment.results || experiment.elapsedDays === null) {
      return {
        experimentId,
        status: "insufficient_data",
        reasons: ["no results recorded"],
        comparisons,
      };
    }
    const control = experiment.results.find((r) => r.variantId === experiment.controlVariantId);
    if (!control || control.samples === 0) {
      return {
        experimentId,
        status: "insufficient_data",
        reasons: ["control variant has no samples"],
        comparisons,
      };
    }
    const controlRate = control.conversions / control.samples;
    let allSamplesSufficient = control.samples >= experiment.requiredSamplesPerVariant;
    if (!allSamplesSufficient) {
      reasons.push(
        `control samples ${control.samples} < required ${experiment.requiredSamplesPerVariant}`,
      );
    }
    if (experiment.elapsedDays < experiment.minDurationDays) {
      reasons.push(
        `elapsed ${experiment.elapsedDays}d < minimum duration ${experiment.minDurationDays}d`,
      );
    }
    let anySignificant = false;
    let anyGuardrailBreach = false;
    for (const result of experiment.results) {
      if (result.variantId === experiment.controlVariantId) continue;
      const samplesSufficient = result.samples >= experiment.requiredSamplesPerVariant;
      if (!samplesSufficient) {
        allSamplesSufficient = false;
        reasons.push(
          `variant ${result.variantId} samples ${result.samples} < required ${experiment.requiredSamplesPerVariant}`,
        );
      }
      const rate = result.samples === 0 ? 0 : result.conversions / result.samples;
      const pooled =
        (control.conversions + result.conversions) / (control.samples + result.samples);
      const standardError = Math.sqrt(
        pooled * (1 - pooled) * (1 / control.samples + 1 / Math.max(result.samples, 1)),
      );
      const zStatistic = standardError === 0 ? 0 : (rate - controlRate) / standardError;
      const pValue = 2 * (1 - normalCdf(Math.abs(zStatistic)));
      if (pValue < experiment.alpha && rate > controlRate) {
        anySignificant = true;
      }
      const breaches = this.guardrailBreaches(experiment, result.variantId);
      if (breaches.length > 0) {
        anyGuardrailBreach = true;
        reasons.push(...breaches.map((b) => `variant ${result.variantId}: ${b}`));
      }
      comparisons.push({
        variantId: result.variantId,
        rate,
        controlRate,
        zStatistic,
        pValue,
        samplesSufficient,
      });
    }
    const durationSufficient = experiment.elapsedDays >= experiment.minDurationDays;
    let status: ExperimentEvaluation["status"];
    if (!allSamplesSufficient || !durationSufficient) {
      status = "insufficient_data";
    } else if (anyGuardrailBreach) {
      status = "guardrail_breached";
    } else if (anySignificant) {
      status = "significant";
    } else {
      status = "not_significant";
      reasons.push(`no variant reached significance at alpha=${experiment.alpha}`);
    }
    return { experimentId, status, reasons, comparisons };
  }

  /**
   * No premature winner: declaration requires required sample size,
   * minimum duration, statistical significance, the best rate, and no
   * guardrail breach.
   */
  public declareWinner(experimentId: string, variantId: string, now?: Date): Experiment {
    const experiment = this.getMutable(experimentId);
    if (experiment.status !== "running") {
      throw new ConflictError(`Experiment is ${experiment.status}; winner already decided/closed`);
    }
    if (variantId === experiment.controlVariantId || !experiment.variants.includes(variantId)) {
      throw new ValidationError("Winner must be a non-control variant of the experiment");
    }
    const evaluation = this.evaluate(experimentId);
    if (evaluation.status !== "significant") {
      throw new PolicyBlockedError(
        `Premature winner declaration rejected: experiment is ${evaluation.status} (${evaluation.reasons.join("; ") || "not significant"})`,
        "APPROVAL_REQUIRED",
        409,
        { experimentId, variantId, evaluationStatus: evaluation.status },
      );
    }
    const comparison = evaluation.comparisons.find((c) => c.variantId === variantId);
    const bestRate = Math.max(...evaluation.comparisons.map((c) => c.rate));
    if (!comparison || comparison.pValue >= experiment.alpha || comparison.rate < bestRate) {
      throw new PolicyBlockedError(
        `Variant ${variantId} is not a statistically significant best variant`,
        "APPROVAL_REQUIRED",
        409,
        { experimentId, variantId },
      );
    }
    const breaches = this.guardrailBreaches(experiment, variantId);
    if (breaches.length > 0) {
      throw new PolicyBlockedError(
        `Winner declaration blocked by guardrails: ${breaches.join("; ")}`,
        "APPROVAL_REQUIRED",
        409,
        { experimentId, variantId },
      );
    }
    experiment.status = "winner_declared";
    experiment.winnerVariantId = variantId;
    experiment.updatedAt = (now ?? this.clock.now()).toISOString();
    return cloneRecord(experiment);
  }

  public snapshot(): { experiments: Experiment[] } {
    return cloneRecord({ experiments: [...this.experiments.values()] });
  }

  public static restore(
    snapshot: { experiments: Experiment[] },
    options?: { clock?: EngineClock; ids?: IdGenerator },
  ): GrowthExperimentRegistry {
    const registry = new GrowthExperimentRegistry(options);
    for (const experiment of snapshot.experiments) {
      registry.experiments.set(experiment.id, cloneRecord(experiment));
    }
    return registry;
  }
}

// ---------------------------------------------------------------------------
// Financial intelligence extension (marketing/ads/sales/AI/lead costs, CAC,
// revenue types, refunds/chargebacks/fees, margins, forecasts, pipeline)
// ---------------------------------------------------------------------------

export type GrowthCostKind =
  | "marketing_cost"
  | "ads_cost"
  | "sales_cost"
  | "ai_cost"
  | "lead_cost"
  | "other_cost";

export type GrowthRevenueKind =
  | "product_sale"
  | "subscription_revenue"
  | "service_revenue"
  | "affiliate_revenue"
  | "royalty_revenue"
  | "licensing_revenue";

export type GrowthDeductionKind = "refund" | "chargeback" | "marketplace_fee" | "payment_fee";

export type GrowthFinanceKind = GrowthCostKind | GrowthRevenueKind | GrowthDeductionKind;

/**
 * Money basis. Only `actual` revenue is income. Pipeline, simulated and
 * forecast amounts are reported separately and can never be counted as
 * income (enforced in recordEntry and in every summary).
 */
export type GrowthFinanceBasis = "actual" | "forecast" | "pipeline" | "simulated";

const COST_KINDS: ReadonlySet<string> = new Set([
  "marketing_cost",
  "ads_cost",
  "sales_cost",
  "ai_cost",
  "lead_cost",
  "other_cost",
]);
const REVENUE_KINDS: ReadonlySet<string> = new Set([
  "product_sale",
  "subscription_revenue",
  "service_revenue",
  "affiliate_revenue",
  "royalty_revenue",
  "licensing_revenue",
]);
const DEDUCTION_KINDS: ReadonlySet<string> = new Set([
  "refund",
  "chargeback",
  "marketplace_fee",
  "payment_fee",
]);

export function assertIncomeBasis(basis: GrowthFinanceBasis): void {
  if (basis !== "actual") {
    throw new ValidationError(
      `Basis "${basis}" is not income: only actual, settled revenue counts as income (pipeline/simulated/forecast never do)`,
    );
  }
}

export interface GrowthFinanceEntry {
  id: string;
  workspaceId: string;
  businessId: string;
  projectId: string | null;
  campaignId: string | null;
  kind: GrowthFinanceKind;
  basis: GrowthFinanceBasis;
  /** Positive magnitude in minor units; kind determines the sign in summaries. */
  amountMinor: number;
  currency: CurrencyCode;
  occurredAt: string;
  month: string; // YYYY-MM
  sourceRef: string;
  assumptions: string[];
  /** Pipeline only: probability weighting in basis points. */
  probabilityBps: number | null;
  idempotencyKey: string;
}

export interface GrowthFinanceSummary {
  currency: CurrencyCode;
  fromMonth: string;
  toMonth: string;
  /** Actual revenue by type (minor units). */
  revenueByType: Record<string, number>;
  grossRevenueMinor: number;
  refundsMinor: number;
  chargebacksMinor: number;
  feesMinor: number;
  /** gross - refunds - chargebacks - fees (actual only). */
  netRevenueMinor: number;
  /** Recognized income = net actual revenue. Pipeline/simulated excluded. */
  recognizedIncomeMinor: number;
  costsByCategory: {
    marketingMinor: number;
    adsMinor: number;
    salesMinor: number;
    aiMinor: number;
    leadMinor: number;
    otherMinor: number;
  };
  totalCostsMinor: number;
  /** netRevenue - totalCosts (actual only). */
  contributionMinor: number;
  /** contribution / netRevenue in bps; null when netRevenue is 0. */
  marginBps: number | null;
  /** (marketing+ads+sales+lead) / newCustomers; null without customers. */
  cacMinor: number | null;
  newCustomers: number | null;
  /** Reported separately; never income. */
  forecastRevenueMinor: number;
  pipelineGrossMinor: number;
  pipelineExpectedMinor: number;
  simulatedRevenueMinor: number;
  entryCount: number;
}

export interface GrowthFinanceSnapshot {
  entries: GrowthFinanceEntry[];
}

/** CAC in minor units; null (not fabricated) when there are no new customers. */
export function customerAcquisitionCostMinor(input: {
  marketingMinor: number;
  adsMinor: number;
  salesMinor: number;
  leadMinor: number;
  newCustomers: number;
}): number | null {
  const parts = [input.marketingMinor, input.adsMinor, input.salesMinor, input.leadMinor];
  for (const part of parts) {
    assertNonNegativeMinor(part, "acquisitionCostMinor");
  }
  if (!Number.isInteger(input.newCustomers) || input.newCustomers < 0) {
    throw new ValidationError("newCustomers must be a non-negative integer");
  }
  if (input.newCustomers === 0) return null;
  return divRoundHalfUp(parts.reduce((sum, part) => sum + part, 0), input.newCustomers);
}

/** Margin in basis points; null when revenue is 0 (never fabricated). */
export function marginBps(input: { revenueMinor: number; costsMinor: number }): number | null {
  if (!Number.isInteger(input.revenueMinor) || !Number.isInteger(input.costsMinor)) {
    throw new ValidationError("revenueMinor and costsMinor must be integer minor units");
  }
  if (input.revenueMinor === 0) return null;
  return divRoundHalfUp((input.revenueMinor - input.costsMinor) * 10_000, input.revenueMinor);
}

export interface RevenueForecastLine {
  monthIndex: number;
  amountMinor: number;
  basis: "forecast";
  assumptions: string[];
}

/** Forecast with explicit assumptions; labeled forecast, never income. */
export function buildRevenueForecast(input: {
  baseMonthlyMinor: number;
  growthBpsPerMonth: number;
  months: number;
  assumptions: string[];
}): RevenueForecastLine[] {
  assertNonNegativeMinor(input.baseMonthlyMinor, "baseMonthlyMinor");
  if (
    !Number.isInteger(input.growthBpsPerMonth) ||
    input.growthBpsPerMonth < -9_999 ||
    input.growthBpsPerMonth > 100_000
  ) {
    throw new ValidationError("growthBpsPerMonth must be an integer in [-9999, 100000]");
  }
  if (!Number.isInteger(input.months) || input.months < 1 || input.months > 60) {
    throw new ValidationError("months must be an integer in [1, 60]");
  }
  const assumptions = input.assumptions.filter((a) => a.trim().length > 0);
  if (assumptions.length === 0) {
    throw new ValidationError("Forecasts require explicit assumptions");
  }
  const lines: RevenueForecastLine[] = [];
  let current = input.baseMonthlyMinor;
  for (let monthIndex = 1; monthIndex <= input.months; monthIndex++) {
    if (monthIndex > 1) {
      current = divRoundHalfUp(current * (10_000 + input.growthBpsPerMonth), 10_000);
    }
    lines.push({ monthIndex, amountMinor: current, basis: "forecast", assumptions: [...assumptions] });
  }
  return lines;
}

/**
 * Attribution/reporting extension over the existing portfolio finance
 * concepts — not a second ledger. Settled-money truth stays with the
 * commerce ledger / payment processor; entries here attribute marketing,
 * ads, sales, AI and lead costs plus revenue types per
 * business/project/campaign, idempotently.
 */
export class GrowthFinance {
  private entries: GrowthFinanceEntry[] = [];
  private readonly byIdempotencyKey = new Map<string, GrowthFinanceEntry>();
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;

  public constructor(options?: { clock?: EngineClock; ids?: IdGenerator }) {
    this.clock = options?.clock ?? systemClock;
    this.ids = options?.ids ?? uuidIdGenerator;
  }

  public recordEntry(input: {
    workspaceId: string;
    businessId: string;
    projectId?: string;
    campaignId?: string;
    kind: GrowthFinanceKind;
    basis: GrowthFinanceBasis;
    amountMinor: number;
    currency: string;
    occurredAt: string;
    sourceRef: string;
    assumptions?: string[];
    probabilityBps?: number;
    /** Must never be true for non-actual basis; enforced. */
    countAsIncome?: boolean;
    idempotencyKey: string;
  }): { entry: GrowthFinanceEntry; duplicate: boolean } {
    assertNoTradingSecrets(input);
    if (input.countAsIncome === true) {
      assertIncomeBasis(input.basis);
      if (!REVENUE_KINDS.has(input.kind)) {
        throw new ValidationError(`Kind ${input.kind} is not revenue and cannot count as income`);
      }
    }
    const idempotencyKey = assertNonEmpty(input.idempotencyKey, "idempotencyKey");
    const existing = this.byIdempotencyKey.get(idempotencyKey);
    if (existing) {
      return { entry: cloneRecord(existing), duplicate: true };
    }
    if (
      !COST_KINDS.has(input.kind) &&
      !REVENUE_KINDS.has(input.kind) &&
      !DEDUCTION_KINDS.has(input.kind)
    ) {
      throw new ValidationError(`Unknown growth finance kind: ${input.kind}`);
    }
    const assumptions = (input.assumptions ?? []).filter((a) => a.trim().length > 0);
    if (input.basis !== "actual" && assumptions.length === 0) {
      throw new ValidationError(
        `${input.basis} entries require explicit assumptions (they are not observed income)`,
      );
    }
    let probabilityBps: number | null = null;
    if (input.probabilityBps !== undefined) {
      if (input.basis !== "pipeline") {
        throw new ValidationError("probabilityBps only applies to pipeline entries");
      }
      if (
        !Number.isInteger(input.probabilityBps) ||
        input.probabilityBps < 0 ||
        input.probabilityBps > 10_000
      ) {
        throw new ValidationError("probabilityBps must be an integer in [0, 10000]");
      }
      probabilityBps = input.probabilityBps;
    }
    const occurred = parseIsoDate(input.occurredAt, "occurredAt");
    const entry: GrowthFinanceEntry = {
      id: this.ids.next("gfin"),
      workspaceId: assertNonEmpty(input.workspaceId, "workspaceId"),
      businessId: assertNonEmpty(input.businessId, "businessId"),
      projectId: input.projectId?.trim() || null,
      campaignId: input.campaignId?.trim() || null,
      kind: input.kind,
      basis: input.basis,
      amountMinor: assertNonNegativeMinor(input.amountMinor, "amountMinor"),
      currency: assertCurrency(input.currency),
      occurredAt: occurred.toISOString(),
      month: monthBucket(occurred),
      sourceRef: assertNonEmpty(input.sourceRef, "sourceRef"),
      assumptions,
      probabilityBps,
      idempotencyKey,
    };
    this.entries.push(entry);
    this.byIdempotencyKey.set(idempotencyKey, entry);
    return { entry: cloneRecord(entry), duplicate: false };
  }

  private summarizeEntries(
    entries: GrowthFinanceEntry[],
    currency: CurrencyCode,
    fromMonth: string,
    toMonth: string,
    newCustomers: number | undefined,
  ): GrowthFinanceSummary {
    const revenueByType: Record<string, number> = {};
    const costs = {
      marketingMinor: 0,
      adsMinor: 0,
      salesMinor: 0,
      aiMinor: 0,
      leadMinor: 0,
      otherMinor: 0,
    };
    let grossRevenueMinor = 0;
    let refundsMinor = 0;
    let chargebacksMinor = 0;
    let feesMinor = 0;
    let forecastRevenueMinor = 0;
    let pipelineGrossMinor = 0;
    let pipelineExpectedMinor = 0;
    let simulatedRevenueMinor = 0;

    for (const entry of entries) {
      if (entry.basis !== "actual") {
        // Non-actual revenue is reported separately and never as income;
        // non-actual costs/deductions do not touch actual margins either.
        if (REVENUE_KINDS.has(entry.kind)) {
          if (entry.basis === "forecast") forecastRevenueMinor += entry.amountMinor;
          if (entry.basis === "simulated") simulatedRevenueMinor += entry.amountMinor;
          if (entry.basis === "pipeline") {
            pipelineGrossMinor += entry.amountMinor;
            pipelineExpectedMinor +=
              entry.probabilityBps === null
                ? 0
                : divRoundHalfUp(entry.amountMinor * entry.probabilityBps, 10_000);
          }
        }
        continue;
      }
      if (REVENUE_KINDS.has(entry.kind)) {
        revenueByType[entry.kind] = (revenueByType[entry.kind] ?? 0) + entry.amountMinor;
        grossRevenueMinor += entry.amountMinor;
      } else if (entry.kind === "refund") {
        refundsMinor += entry.amountMinor;
      } else if (entry.kind === "chargeback") {
        chargebacksMinor += entry.amountMinor;
      } else if (entry.kind === "marketplace_fee" || entry.kind === "payment_fee") {
        feesMinor += entry.amountMinor;
      } else if (entry.kind === "marketing_cost") {
        costs.marketingMinor += entry.amountMinor;
      } else if (entry.kind === "ads_cost") {
        costs.adsMinor += entry.amountMinor;
      } else if (entry.kind === "sales_cost") {
        costs.salesMinor += entry.amountMinor;
      } else if (entry.kind === "ai_cost") {
        costs.aiMinor += entry.amountMinor;
      } else if (entry.kind === "lead_cost") {
        costs.leadMinor += entry.amountMinor;
      } else if (entry.kind === "other_cost") {
        costs.otherMinor += entry.amountMinor;
      }
    }

    const netRevenueMinor = grossRevenueMinor - refundsMinor - chargebacksMinor - feesMinor;
    const totalCostsMinor =
      costs.marketingMinor +
      costs.adsMinor +
      costs.salesMinor +
      costs.aiMinor +
      costs.leadMinor +
      costs.otherMinor;
    const contributionMinor = netRevenueMinor - totalCostsMinor;
    return {
      currency,
      fromMonth,
      toMonth,
      revenueByType,
      grossRevenueMinor,
      refundsMinor,
      chargebacksMinor,
      feesMinor,
      netRevenueMinor,
      recognizedIncomeMinor: netRevenueMinor,
      costsByCategory: costs,
      totalCostsMinor,
      contributionMinor,
      marginBps: marginBps({ revenueMinor: netRevenueMinor, costsMinor: totalCostsMinor }),
      cacMinor:
        newCustomers === undefined
          ? null
          : customerAcquisitionCostMinor({
              marketingMinor: costs.marketingMinor,
              adsMinor: costs.adsMinor,
              salesMinor: costs.salesMinor,
              leadMinor: costs.leadMinor,
              newCustomers,
            }),
      newCustomers: newCustomers ?? null,
      forecastRevenueMinor,
      pipelineGrossMinor,
      pipelineExpectedMinor,
      simulatedRevenueMinor,
      entryCount: entries.length,
    };
  }

  private filterEntries(input: {
    workspaceId: string;
    businessId?: string;
    projectId?: string;
    campaignId?: string;
    fromMonth: string;
    toMonth: string;
    currency: CurrencyCode;
  }): GrowthFinanceEntry[] {
    return this.entries.filter(
      (e) =>
        e.workspaceId === input.workspaceId &&
        e.currency === input.currency &&
        e.month >= input.fromMonth &&
        e.month <= input.toMonth &&
        (input.businessId === undefined || e.businessId === input.businessId) &&
        (input.projectId === undefined || e.projectId === input.projectId) &&
        (input.campaignId === undefined || e.campaignId === input.campaignId),
    );
  }

  public summary(input: {
    workspaceId: string;
    businessId?: string;
    projectId?: string;
    campaignId?: string;
    fromMonth: string;
    toMonth: string;
    currency?: string;
    newCustomers?: number;
  }): GrowthFinanceSummary {
    const fromMonth = assertMonthBucket(input.fromMonth, "fromMonth");
    const toMonth = assertMonthBucket(input.toMonth, "toMonth");
    if (fromMonth > toMonth) {
      throw new ValidationError("fromMonth must be <= toMonth");
    }
    const currency = assertCurrency(input.currency ?? "USD");
    const entries = this.filterEntries({ ...input, fromMonth, toMonth, currency });
    return this.summarizeEntries(entries, currency, fromMonth, toMonth, input.newCustomers);
  }

  /** Attribution breakdown per business, project or campaign. */
  public summaryByDimension(input: {
    workspaceId: string;
    dimension: "business" | "project" | "campaign";
    fromMonth: string;
    toMonth: string;
    currency?: string;
  }): { groupKey: string; summary: GrowthFinanceSummary }[] {
    const fromMonth = assertMonthBucket(input.fromMonth, "fromMonth");
    const toMonth = assertMonthBucket(input.toMonth, "toMonth");
    if (fromMonth > toMonth) {
      throw new ValidationError("fromMonth must be <= toMonth");
    }
    const currency = assertCurrency(input.currency ?? "USD");
    const entries = this.filterEntries({
      workspaceId: input.workspaceId,
      fromMonth,
      toMonth,
      currency,
    });
    const groups = new Map<string, GrowthFinanceEntry[]>();
    for (const entry of entries) {
      const key =
        input.dimension === "business"
          ? entry.businessId
          : input.dimension === "project"
            ? (entry.projectId ?? "(unattributed)")
            : (entry.campaignId ?? "(unattributed)");
      const list = groups.get(key) ?? [];
      list.push(entry);
      groups.set(key, list);
    }
    return [...groups.entries()]
      .map(([groupKey, list]) => ({
        groupKey,
        summary: this.summarizeEntries(list, currency, fromMonth, toMonth, undefined),
      }))
      .sort((a, b) => a.groupKey.localeCompare(b.groupKey));
  }

  public listEntries(workspaceId: string, businessId?: string): GrowthFinanceEntry[] {
    return this.entries
      .filter((e) => e.workspaceId === workspaceId)
      .filter((e) => businessId === undefined || e.businessId === businessId)
      .map((e) => cloneRecord(e));
  }

  public snapshot(): GrowthFinanceSnapshot {
    return cloneRecord({ entries: this.entries });
  }

  public static restore(
    snapshot: GrowthFinanceSnapshot,
    options?: { clock?: EngineClock; ids?: IdGenerator },
  ): GrowthFinance {
    const finance = new GrowthFinance(options);
    for (const entry of snapshot.entries) {
      const copy = cloneRecord(entry);
      finance.entries.push(copy);
      finance.byIdempotencyKey.set(copy.idempotencyKey, copy);
    }
    return finance;
  }
}
