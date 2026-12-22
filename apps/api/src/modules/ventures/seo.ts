import {
  BudgetPolicyError,
  ConflictError,
  NotFoundError,
  PolicyBlockedError,
  ValidationError,
} from "../../errors/app-error.js";
import { validateMarketingCopy } from "../growth/marketing.js";
import {
  assertNonEmpty,
  cloneRecord,
  normalizeFingerprintText,
  parseIsoDate,
  sha256Hex,
  systemClock,
  uuidIdGenerator,
  type EngineClock,
  type IdGenerator,
} from "../revenue-engine/types.js";

/**
 * TRINITY VENTURES partition B — SEO / content / publishing sandbox
 * (directive §§15-24).
 *
 * Deterministic, offline logic over supplied inputs only. No network, no
 * provider calls, no live publishing, no secrets.
 *
 * Constitutional invariants:
 * - No fabricated volumes, rankings, traffic or AI placements. Every
 *   numeric SEO metric is nullable and must carry a source label; an
 *   unsourced numeric metric is rejected, never defaulted or invented.
 * - AltoRank is an audited upstream, not vendored code (see posture
 *   constants below). Its adapter stays disabled pending license review.
 * - CMS adapters are experimental/unverified and disabled for live
 *   publishing; only the local markdown/HTML export fallbacks render.
 * - Publishing requires a human approver who is not the author, a hold
 *   window, and revalidation after any post-approval edit. An agent can
 *   never approve its own draft.
 * - Paid search data (DataForSEO) and paid model inference are
 *   cost-gated: unknown cost is not free, paid fallback is off by
 *   default, and a zero/unapproved budget blocks.
 */

// ---------------------------------------------------------------------------
// §15 AltoRank upstream posture (documented, not vendored)
// ---------------------------------------------------------------------------

/** Pinned upstream commit audited for this partition. Audit reference only. */
export const ALTORANK_PINNED_COMMIT = "6cf37f1d6f8b419b9feb8ce9f696d6c544c1639e";
export const ALTORANK_LICENSE = "AGPL-3.0-only";

export interface AltoRankPosture {
  pinnedCommit: string;
  license: string;
  /** AGPL code is never copied/vendored into TRIAPP; concepts only. */
  vendoring: "prohibited_no_vendoring";
  adapterStatus: "disabled";
  adapterBlocker: "awaiting_license_review";
  cmsAdapters: "experimental_unverified";
  aiVisibility: "unresolved_not_activated";
  dataForSeo: "cost_gated_budget_required";
  /** Upstream requires Anthropic protocol; OmniRoute needs translation. */
  upstreamModelProtocol: "anthropic_required";
  omniRouteRequirement: "protocol_translation_required_before_any_use";
  liveVerified: false;
}

export const ALTORANK_POSTURE: Readonly<AltoRankPosture> = Object.freeze({
  pinnedCommit: ALTORANK_PINNED_COMMIT,
  license: ALTORANK_LICENSE,
  vendoring: "prohibited_no_vendoring",
  adapterStatus: "disabled",
  adapterBlocker: "awaiting_license_review",
  cmsAdapters: "experimental_unverified",
  aiVisibility: "unresolved_not_activated",
  dataForSeo: "cost_gated_budget_required",
  upstreamModelProtocol: "anthropic_required",
  omniRouteRequirement: "protocol_translation_required_before_any_use",
  liveVerified: false,
});

/** The AltoRank adapter cannot be enabled from this module. Fail closed. */
export function assertAltoRankAdapterEnabled(): never {
  throw new PolicyBlockedError(
    `AltoRank adapter is disabled (${ALTORANK_POSTURE.adapterBlocker}); ` +
      `pinned ${ALTORANK_PINNED_COMMIT} under ${ALTORANK_LICENSE}, no vendoring`,
    "TOOL_NOT_REGISTERED",
  );
}

// ---------------------------------------------------------------------------
// Sourced metrics — nullable, source-labeled, never fabricated
// ---------------------------------------------------------------------------

export type MetricBasis = "observed" | "estimate" | "unknown";

export interface SourcedMetric {
  /** Null means "not measured / unknown" — never replaced by a guess. */
  value: number | null;
  /** Required whenever value is non-null (provider, export, first-party). */
  source: string | null;
  basis: MetricBasis;
  observedAt?: string;
}

export const UNKNOWN_METRIC: Readonly<SourcedMetric> = Object.freeze({
  value: null,
  source: null,
  basis: "unknown",
});

/**
 * Validate a metric. A bare number, or a value without a source label, is
 * an unsourced numeric metric and is rejected outright.
 */
export function assertSourcedMetric(
  metric: SourcedMetric | number | null | undefined,
  field: string,
): SourcedMetric {
  if (metric === null || metric === undefined) return { ...UNKNOWN_METRIC };
  if (typeof metric === "number") {
    throw new ValidationError(
      `${field} must be a sourced metric ({ value, source, basis }); ` +
        `a bare number is an unsourced numeric metric and is rejected`,
    );
  }
  if (metric.value === null) {
    if (metric.basis !== "unknown" && !metric.source?.trim()) {
      throw new ValidationError(`${field} with a null value must use basis "unknown" or name its source`);
    }
    return { value: null, source: metric.source?.trim() || null, basis: metric.basis };
  }
  if (!Number.isFinite(metric.value) || metric.value < 0) {
    throw new ValidationError(`${field}.value must be a finite number >= 0, got: ${metric.value}`);
  }
  const source = metric.source?.trim();
  if (!source) {
    throw new ValidationError(
      `${field} has a numeric value without a source label; unsourced numeric metrics are rejected`,
    );
  }
  if (metric.basis === "unknown") {
    throw new ValidationError(`${field} with a numeric value cannot claim basis "unknown"`);
  }
  const out: SourcedMetric = { value: metric.value, source, basis: metric.basis };
  if (metric.observedAt !== undefined) {
    out.observedAt = parseIsoDate(metric.observedAt, `${field}.observedAt`).toISOString();
  }
  return out;
}

export function sourcedMetric(
  value: number | null,
  source?: string,
  basis: MetricBasis = value === null ? "unknown" : "observed",
): SourcedMetric {
  return assertSourcedMetric({ value, source: source ?? null, basis }, "metric");
}

// ---------------------------------------------------------------------------
// §16 Keywords: record + intent classification
// ---------------------------------------------------------------------------

export const SEARCH_INTENTS = [
  "commercial",
  "transactional",
  "informational",
  "navigational",
] as const;
export type SearchIntent = (typeof SEARCH_INTENTS)[number];

export interface IntentClassification {
  intent: SearchIntent;
  confidence: "high" | "medium" | "low";
  signals: string[];
  rationale: string;
}

const STOPWORDS: ReadonlySet<string> = new Set([
  "a", "an", "the", "and", "or", "of", "to", "for", "in", "on", "with",
  "is", "are", "how", "what", "why", "when", "where", "which", "do", "does",
  "de", "la", "el", "los", "las", "un", "una", "en", "para", "con", "y", "o",
  "como", "que", "por", "es",
]);

export function tokenizeKeyword(query: string): string[] {
  const normalized = normalizeFingerprintText(assertNonEmpty(query, "query"));
  return normalized.split(" ").filter((token) => token.length > 0);
}

/** Tokens with stopwords removed — the unit used for overlap/clustering. */
export function significantTokens(query: string): string[] {
  const tokens = tokenizeKeyword(query).filter((token) => !STOPWORDS.has(token));
  return tokens.length > 0 ? tokens : tokenizeKeyword(query);
}

interface IntentRule {
  intent: SearchIntent;
  signal: string;
  patterns: readonly RegExp[];
}

/**
 * Deterministic pattern rules over normalizeFingerprintText output
 * (lowercase, accent-stripped), English + Spanish. Order matters:
 * navigational (brand/site-seeking) and transactional (ready to act)
 * outrank commercial investigation, which outranks informational.
 */
const INTENT_RULES: readonly IntentRule[] = [
  {
    intent: "navigational",
    signal: "site_seeking",
    patterns: [
      /\b(login|log in|sign in|iniciar sesion|official site|sitio oficial|homepage|website|portal)\b/,
      /\b(customer service|support number|telefono de atencion|contacto oficial)\b/,
    ],
  },
  {
    intent: "transactional",
    signal: "ready_to_act",
    patterns: [
      /\b(buy|order|purchase|checkout|book|reserve|subscribe|download|sign up|get started|hire|rent)\b/,
      /\b(comprar|pedir|reservar|suscribirse|descargar|contratar|alquilar)\b/,
      /\b(coupon|discount code|promo code|codigo de descuento|cupon)\b/,
      /\b(price|pricing|cost|precio|precios|cuanto cuesta)\b/,
      /\bnear me\b/,
      /\bcerca de mi\b/,
    ],
  },
  {
    intent: "commercial",
    signal: "comparing_options",
    patterns: [
      /\b(best|top|review|reviews|vs|versus|alternative|alternatives|comparison|compare)\b/,
      /\b(mejor|mejores|resena|resenas|alternativa|alternativas|comparativa|comparar)\b/,
      /\b(pros and cons|ventajas y desventajas)\b/,
    ],
  },
  {
    intent: "informational",
    signal: "seeking_knowledge",
    patterns: [
      /\b(how|what|why|when|where|guide|tutorial|tips|examples|definition|meaning|ideas)\b/,
      /\b(como|que es|por que|cuando|guia|consejos|ejemplos|significado|ideas)\b/,
    ],
  },
];

export function classifySearchIntent(
  query: string,
  options?: { brandTerms?: readonly string[] },
): IntentClassification {
  const normalized = normalizeFingerprintText(assertNonEmpty(query, "query"));
  for (const brand of options?.brandTerms ?? []) {
    const brandNorm = normalizeFingerprintText(brand);
    if (brandNorm && (normalized === brandNorm || normalized.startsWith(`${brandNorm} `))) {
      return {
        intent: "navigational",
        confidence: "high",
        signals: ["brand_term_match"],
        rationale: `Query seeks the named brand/site "${brand.trim()}"`,
      };
    }
  }
  for (const rule of INTENT_RULES) {
    for (const pattern of rule.patterns) {
      const match = pattern.exec(normalized);
      if (match) {
        return {
          intent: rule.intent,
          confidence: rule.intent === "informational" ? "medium" : "high",
          signals: [rule.signal, `matched:${match[0]}`],
          rationale: `Pattern "${match[0]}" indicates ${rule.intent} intent`,
        };
      }
    }
  }
  return {
    intent: "informational",
    confidence: "low",
    signals: ["default_informational"],
    rationale: "No intent pattern matched; defaulted to informational (low confidence)",
  };
}

export interface KeywordRecordInput {
  id?: string;
  workspaceId: string;
  businessId: string;
  query: string;
  locale?: string;
  country?: string;
  brandTerms?: readonly string[];
  searchVolume?: SourcedMetric | number | null;
  keywordDifficulty?: SourcedMetric | number | null;
  currentRank?: SourcedMetric | number | null;
  sourceRefs?: readonly string[];
}

export interface KeywordRecord {
  id: string;
  workspaceId: string;
  businessId: string;
  query: string;
  normalizedQuery: string;
  tokens: string[];
  intent: SearchIntent;
  intentConfidence: IntentClassification["confidence"];
  intentSignals: string[];
  locale: string | null;
  country: string | null;
  /** Nullable + source-labeled; null = unknown, never fabricated. */
  searchVolume: SourcedMetric;
  keywordDifficulty: SourcedMetric;
  currentRank: SourcedMetric;
  sourceRefs: string[];
}

export function createKeywordRecord(input: KeywordRecordInput): KeywordRecord {
  const query = assertNonEmpty(input.query, "query");
  const classification = classifySearchIntent(query, {
    ...(input.brandTerms !== undefined ? { brandTerms: input.brandTerms } : {}),
  });
  const currentRank = assertSourcedMetric(input.currentRank, "currentRank");
  if (currentRank.value !== null && (!Number.isInteger(currentRank.value) || currentRank.value < 1)) {
    throw new ValidationError("currentRank.value must be a positive integer position when supplied");
  }
  return {
    id: input.id?.trim() || `kw_${sha256Hex(normalizeFingerprintText(query)).slice(0, 12)}`,
    workspaceId: assertNonEmpty(input.workspaceId, "workspaceId"),
    businessId: assertNonEmpty(input.businessId, "businessId"),
    query,
    normalizedQuery: normalizeFingerprintText(query),
    tokens: significantTokens(query),
    intent: classification.intent,
    intentConfidence: classification.confidence,
    intentSignals: classification.signals,
    locale: input.locale?.trim() || null,
    country: input.country?.trim() || null,
    searchVolume: assertSourcedMetric(input.searchVolume, "searchVolume"),
    keywordDifficulty: assertSourcedMetric(input.keywordDifficulty, "keywordDifficulty"),
    currentRank,
    sourceRefs: (input.sourceRefs ?? []).map((ref) => ref.trim()).filter(Boolean),
  };
}

// ---------------------------------------------------------------------------
// Keyword clustering by token overlap (deterministic greedy Jaccard)
// ---------------------------------------------------------------------------

export interface KeywordCluster {
  id: string;
  label: string;
  keywordIds: string[];
  queries: string[];
  intents: SearchIntent[];
  sharedTokens: string[];
}

export function tokenOverlap(a: readonly string[], b: readonly string[]): number {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const token of setA) if (setB.has(token)) intersection += 1;
  return intersection / (setA.size + setB.size - intersection);
}

/**
 * Greedy clustering: keywords are processed in normalized-query order and
 * join the first cluster whose seed overlaps at/above the threshold.
 * Same input always yields the same clusters; singletons are kept.
 */
export function clusterKeywords(
  keywords: readonly KeywordRecord[],
  options?: { overlapThreshold?: number },
): KeywordCluster[] {
  const threshold = options?.overlapThreshold ?? 0.34;
  if (!(threshold > 0 && threshold <= 1)) {
    throw new ValidationError(`overlapThreshold must be in (0, 1], got: ${threshold}`);
  }
  const sorted = [...keywords].sort(
    (a, b) =>
      a.normalizedQuery.localeCompare(b.normalizedQuery) || a.id.localeCompare(b.id),
  );
  const groups: KeywordRecord[][] = [];
  for (const keyword of sorted) {
    const group = groups.find(
      (candidate) =>
        candidate[0] !== undefined &&
        tokenOverlap(keyword.tokens, candidate[0].tokens) >= threshold,
    );
    if (group) group.push(keyword);
    else groups.push([keyword]);
  }
  return groups.map((group, index) => {
    const tokenCounts = new Map<string, number>();
    for (const keyword of group) {
      for (const token of new Set(keyword.tokens)) {
        tokenCounts.set(token, (tokenCounts.get(token) ?? 0) + 1);
      }
    }
    const sharedTokens = [...tokenCounts.entries()]
      .filter(([, count]) => count === group.length)
      .map(([token]) => token)
      .sort();
    const label =
      sharedTokens.length > 0
        ? sharedTokens.join(" ")
        : (group[0]?.normalizedQuery ?? `cluster-${index + 1}`);
    return {
      id: `cluster-${index + 1}`,
      label,
      keywordIds: group.map((keyword) => keyword.id),
      queries: group.map((keyword) => keyword.query),
      intents: [...new Set(group.map((keyword) => keyword.intent))],
      sharedTokens,
    };
  });
}

// ---------------------------------------------------------------------------
// §17 Content-gap analysis + topical plan
// ---------------------------------------------------------------------------

export interface TopicInput {
  topic: string;
  competitor?: string;
  evidenceRefs?: readonly string[];
}

export interface ContentGapEntry {
  topic: string;
  competitors: string[];
  evidenceRefs: string[];
  /** Unsourced competitor claims are labeled, never treated as verified. */
  sourceStatus: "sourced" | "unsourced";
  status: "gap";
}

export interface CoveredTopicEntry {
  topic: string;
  matchedOwnTopic: string;
  overlap: number;
  status: "covered";
}

export interface ContentGapAnalysis {
  gaps: ContentGapEntry[];
  covered: CoveredTopicEntry[];
  summary: { competitorTopics: number; gapCount: number; coveredCount: number };
  fabricatedMetrics: false;
}

/**
 * Competitor topics minus own topics. A competitor topic is "covered"
 * only when an own topic overlaps it at/above the threshold; everything
 * else is a gap. Duplicate competitor topics merge their evidence.
 */
export function analyzeContentGaps(input: {
  ownTopics: readonly (string | TopicInput)[];
  competitorTopics: readonly TopicInput[];
  overlapThreshold?: number;
}): ContentGapAnalysis {
  const threshold = input.overlapThreshold ?? 0.5;
  if (!(threshold > 0 && threshold <= 1)) {
    throw new ValidationError(`overlapThreshold must be in (0, 1], got: ${threshold}`);
  }
  const own = input.ownTopics.map((entry) => {
    const topic = assertNonEmpty(typeof entry === "string" ? entry : entry.topic, "ownTopic");
    return { topic, tokens: significantTokens(topic) };
  });
  const merged = new Map<string, { topic: string; competitors: Set<string>; evidenceRefs: Set<string> }>();
  for (const entry of input.competitorTopics) {
    const topic = assertNonEmpty(entry.topic, "competitorTopic");
    const key = normalizeFingerprintText(topic);
    const existing = merged.get(key) ?? { topic, competitors: new Set(), evidenceRefs: new Set() };
    if (entry.competitor?.trim()) existing.competitors.add(entry.competitor.trim());
    for (const ref of entry.evidenceRefs ?? []) {
      if (ref.trim()) existing.evidenceRefs.add(ref.trim());
    }
    merged.set(key, existing);
  }
  const gaps: ContentGapEntry[] = [];
  const covered: CoveredTopicEntry[] = [];
  for (const entry of [...merged.values()].sort((a, b) => a.topic.localeCompare(b.topic))) {
    const tokens = significantTokens(entry.topic);
    let best: { topic: string; overlap: number } | null = null;
    for (const ownTopic of own) {
      const overlap = tokenOverlap(tokens, ownTopic.tokens);
      if (!best || overlap > best.overlap) best = { topic: ownTopic.topic, overlap };
    }
    if (best && best.overlap >= threshold) {
      covered.push({
        topic: entry.topic,
        matchedOwnTopic: best.topic,
        overlap: Math.round(best.overlap * 1000) / 1000,
        status: "covered",
      });
    } else {
      const evidenceRefs = [...entry.evidenceRefs].sort();
      gaps.push({
        topic: entry.topic,
        competitors: [...entry.competitors].sort(),
        evidenceRefs,
        sourceStatus: evidenceRefs.length > 0 ? "sourced" : "unsourced",
        status: "gap",
      });
    }
  }
  return {
    gaps,
    covered,
    summary: {
      competitorTopics: merged.size,
      gapCount: gaps.length,
      coveredCount: covered.length,
    },
    fabricatedMetrics: false,
  };
}

export interface TopicalPlanItem {
  topic: string;
  role: "pillar" | "supporting";
  intent: SearchIntent;
  clusterId: string | null;
  queries: string[];
  /** Priority basis is structural (intent/cluster size/gap), never volume. */
  priorityBasis: string[];
  searchVolume: SourcedMetric;
}

export interface TopicalPlan {
  businessId: string;
  pillarTopic: string;
  items: TopicalPlanItem[];
  fabricatedMetrics: false;
}

const INTENT_PRIORITY: Record<SearchIntent, number> = {
  transactional: 0,
  commercial: 1,
  informational: 2,
  navigational: 3,
};

/**
 * Build a pillar + supporting topical plan from clusters (and optionally
 * gaps). Ordering is deterministic and structural; no search volume is
 * invented to rank topics — volume stays unknown unless sourced input
 * supplied it on the keywords themselves.
 */
export function buildTopicalPlan(input: {
  businessId: string;
  pillarTopic: string;
  clusters: readonly KeywordCluster[];
  gaps?: readonly ContentGapEntry[];
}): TopicalPlan {
  const businessId = assertNonEmpty(input.businessId, "businessId");
  const pillarTopic = assertNonEmpty(input.pillarTopic, "pillarTopic");
  const gapTokens = (input.gaps ?? []).map((gap) => significantTokens(gap.topic));
  const supporting = input.clusters
    .map((cluster) => {
      const intent = [...cluster.intents].sort(
        (a, b) => INTENT_PRIORITY[a] - INTENT_PRIORITY[b],
      )[0] ?? "informational";
      const fillsGap = gapTokens.some(
        (tokens) => tokenOverlap(tokens, significantTokens(cluster.label)) >= 0.5,
      );
      const priorityBasis = [
        `intent:${intent}`,
        `cluster_size:${cluster.keywordIds.length}`,
        ...(fillsGap ? ["fills_content_gap"] : []),
      ];
      return {
        item: {
          topic: cluster.label,
          role: "supporting" as const,
          intent,
          clusterId: cluster.id,
          queries: [...cluster.queries],
          priorityBasis,
          searchVolume: { ...UNKNOWN_METRIC },
        },
        fillsGap,
        size: cluster.keywordIds.length,
      };
    })
    .sort(
      (a, b) =>
        Number(b.fillsGap) - Number(a.fillsGap) ||
        INTENT_PRIORITY[a.item.intent] - INTENT_PRIORITY[b.item.intent] ||
        b.size - a.size ||
        a.item.topic.localeCompare(b.item.topic),
    )
    .map((entry) => entry.item);
  return {
    businessId,
    pillarTopic,
    items: [
      {
        topic: pillarTopic,
        role: "pillar",
        intent: classifySearchIntent(pillarTopic).intent,
        clusterId: null,
        queries: [pillarTopic],
        priorityBasis: ["pillar_topic"],
        searchVolume: { ...UNKNOWN_METRIC },
      },
      ...supporting,
    ],
    fabricatedMetrics: false,
  };
}

// ---------------------------------------------------------------------------
// §18 Website readiness audit from supplied signals
// ---------------------------------------------------------------------------

export type ReadinessCategory = "technical" | "content" | "trust" | "measurement";

export interface ReadinessCheck {
  id: string;
  category: ReadinessCategory;
  label: string;
  weight: number;
  remediation: string;
}

export const WEBSITE_READINESS_CHECKS: readonly ReadinessCheck[] = [
  { id: "https", category: "technical", label: "Site served over HTTPS", weight: 3, remediation: "Serve the whole site over HTTPS with a valid certificate" },
  { id: "indexable", category: "technical", label: "Key pages indexable (no stray noindex)", weight: 3, remediation: "Remove unintended noindex directives from key pages" },
  { id: "sitemap", category: "technical", label: "XML sitemap present and submitted", weight: 2, remediation: "Publish an XML sitemap and submit it in Search Console" },
  { id: "robots_txt", category: "technical", label: "robots.txt present and sane", weight: 1, remediation: "Add a robots.txt that does not block key sections" },
  { id: "canonical_tags", category: "technical", label: "Canonical tags on key pages", weight: 2, remediation: "Add self-referencing canonicals to key pages" },
  { id: "structured_data", category: "technical", label: "Structured data where applicable", weight: 1, remediation: "Add accurate schema markup for eligible page types" },
  { id: "mobile_friendly", category: "technical", label: "Mobile-friendly rendering", weight: 2, remediation: "Fix mobile layout/viewport issues on key templates" },
  { id: "core_web_vitals_measured", category: "technical", label: "Core Web Vitals measured from real data", weight: 1, remediation: "Measure CWV from field data before claiming performance" },
  { id: "title_tags", category: "content", label: "Unique descriptive title tags", weight: 2, remediation: "Write unique, descriptive titles for key pages" },
  { id: "meta_descriptions", category: "content", label: "Meta descriptions on key pages", weight: 1, remediation: "Add honest meta descriptions to key pages" },
  { id: "heading_structure", category: "content", label: "Single H1 + logical heading order", weight: 1, remediation: "Fix heading hierarchy on key templates" },
  { id: "internal_linking", category: "content", label: "Internal links between related pages", weight: 2, remediation: "Link related pages with descriptive anchors" },
  { id: "topical_coverage", category: "content", label: "Topical coverage of core subjects", weight: 2, remediation: "Plan pillar/supporting content for core topics" },
  { id: "original_content", category: "content", label: "Original (non-duplicated) content", weight: 2, remediation: "Replace duplicated/thin content with original material" },
  { id: "contact_info", category: "trust", label: "Visible contact information", weight: 1, remediation: "Publish verifiable contact details" },
  { id: "privacy_policy", category: "trust", label: "Privacy policy published", weight: 1, remediation: "Publish a privacy policy matching actual data use" },
  { id: "author_bios", category: "trust", label: "Author attribution / bios", weight: 1, remediation: "Attribute content to named, real authors" },
  { id: "disclosure_policy", category: "trust", label: "Affiliate/sponsored disclosure policy", weight: 1, remediation: "Publish and apply a disclosure policy" },
  { id: "search_console_connected", category: "measurement", label: "Search Console connected (first-party)", weight: 2, remediation: "Connect Google Search Console for first-party data" },
  { id: "analytics_connected", category: "measurement", label: "Analytics connected", weight: 1, remediation: "Connect privacy-respecting analytics" },
  { id: "conversion_tracking", category: "measurement", label: "Conversion tracking verified", weight: 1, remediation: "Verify conversion events fire once, accurately" },
];

export interface ReadinessFinding {
  checkId: string;
  category: ReadinessCategory;
  status: "pass" | "fail" | "unknown";
  remediation: string | null;
}

export interface WebsiteReadinessAudit {
  businessId: string;
  siteUrl: string;
  /** Score over supplied signals only; unknown checks are not assumed. */
  score: number | null;
  coverage: number;
  grade: "ready" | "mostly_ready" | "needs_work" | "not_ready" | "insufficient_evidence";
  findings: ReadinessFinding[];
  byCategory: Record<ReadinessCategory, { score: number | null; supplied: number; total: number }>;
  metrics: Record<string, SourcedMetric>;
  fabricatedMetrics: false;
}

/**
 * Score readiness from supplied boolean signals. Missing/null signals are
 * "unknown" — they lower coverage, never silently pass or fail. Any
 * numeric metric supplied alongside must be sourced or it is rejected.
 */
export function auditWebsiteReadiness(input: {
  businessId: string;
  siteUrl: string;
  signals: Readonly<Record<string, boolean | null | undefined>>;
  metrics?: Readonly<Record<string, SourcedMetric | number | null>>;
}): WebsiteReadinessAudit {
  const businessId = assertNonEmpty(input.businessId, "businessId");
  const siteUrl = assertNonEmpty(input.siteUrl, "siteUrl");
  let parsed: URL;
  try {
    parsed = new URL(siteUrl);
  } catch {
    throw new ValidationError(`siteUrl must be a valid URL, got: ${siteUrl}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ValidationError(`siteUrl must use http(s), got: ${parsed.protocol}`);
  }
  const knownIds = new Set(WEBSITE_READINESS_CHECKS.map((check) => check.id));
  for (const key of Object.keys(input.signals)) {
    if (!knownIds.has(key)) {
      throw new ValidationError(`unknown readiness signal: ${key}`);
    }
  }
  const metrics: Record<string, SourcedMetric> = {};
  for (const [key, metric] of Object.entries(input.metrics ?? {})) {
    metrics[key] = assertSourcedMetric(metric, `metrics.${key}`);
  }
  const findings: ReadinessFinding[] = [];
  let suppliedWeight = 0;
  let passedWeight = 0;
  let totalWeight = 0;
  const categoryTotals = new Map<ReadinessCategory, { suppliedW: number; passedW: number; supplied: number; total: number }>();
  for (const check of WEBSITE_READINESS_CHECKS) {
    totalWeight += check.weight;
    const signal = input.signals[check.id];
    const bucket = categoryTotals.get(check.category) ?? { suppliedW: 0, passedW: 0, supplied: 0, total: 0 };
    bucket.total += 1;
    if (signal === null || signal === undefined) {
      findings.push({ checkId: check.id, category: check.category, status: "unknown", remediation: check.remediation });
    } else {
      suppliedWeight += check.weight;
      bucket.supplied += 1;
      bucket.suppliedW += check.weight;
      if (signal) {
        passedWeight += check.weight;
        bucket.passedW += check.weight;
        findings.push({ checkId: check.id, category: check.category, status: "pass", remediation: null });
      } else {
        findings.push({ checkId: check.id, category: check.category, status: "fail", remediation: check.remediation });
      }
    }
    categoryTotals.set(check.category, bucket);
  }
  const coverage = totalWeight === 0 ? 0 : Math.round((suppliedWeight / totalWeight) * 1000) / 1000;
  const score =
    suppliedWeight === 0 ? null : Math.round((passedWeight / suppliedWeight) * 100);
  const grade: WebsiteReadinessAudit["grade"] =
    score === null || coverage < 0.5
      ? "insufficient_evidence"
      : score >= 85
        ? "ready"
        : score >= 65
          ? "mostly_ready"
          : score >= 40
            ? "needs_work"
            : "not_ready";
  const byCategory = {} as WebsiteReadinessAudit["byCategory"];
  for (const category of ["technical", "content", "trust", "measurement"] as const) {
    const bucket = categoryTotals.get(category) ?? { suppliedW: 0, passedW: 0, supplied: 0, total: 0 };
    byCategory[category] = {
      score: bucket.suppliedW === 0 ? null : Math.round((bucket.passedW / bucket.suppliedW) * 100),
      supplied: bucket.supplied,
      total: bucket.total,
    };
  }
  return {
    businessId,
    siteUrl,
    score,
    coverage,
    grade,
    findings,
    byCategory,
    metrics,
    fabricatedMetrics: false,
  };
}

// ---------------------------------------------------------------------------
// §19 Content plan items
// ---------------------------------------------------------------------------

export interface ContentPlanItemInput {
  id?: string;
  businessId: string;
  title: string;
  topic: string;
  audience: string;
  intent: SearchIntent;
  objective: string;
  evidenceRefs: readonly string[];
  cta: { label: string; destination: string };
  measurement: { primaryMetric: string; method: string; reviewCadence: string };
  format?: string;
  targetKeyword?: string;
}

export interface ContentPlanItem extends Omit<ContentPlanItemInput, "evidenceRefs"> {
  id: string;
  evidenceRefs: string[];
  status: "planned";
}

export interface ContentPlanValidation {
  ok: boolean;
  issues: string[];
}

/** Every plan item needs audience, intent, objective, evidence, CTA, measurement. */
export function validateContentPlanItem(input: ContentPlanItemInput): ContentPlanValidation {
  const issues: string[] = [];
  const requireText = (value: string | undefined, field: string): void => {
    if (!value?.trim()) issues.push(`${field} is required`);
  };
  requireText(input.businessId, "businessId");
  requireText(input.title, "title");
  requireText(input.topic, "topic");
  requireText(input.audience, "audience");
  requireText(input.objective, "objective");
  if (!SEARCH_INTENTS.includes(input.intent)) {
    issues.push(`intent must be one of ${SEARCH_INTENTS.join(", ")}`);
  }
  if ((input.evidenceRefs ?? []).filter((ref) => ref.trim()).length === 0) {
    issues.push("evidenceRefs requires at least one evidence reference");
  }
  requireText(input.cta?.label, "cta.label");
  requireText(input.cta?.destination, "cta.destination");
  if (input.cta?.destination?.trim()) {
    const destination = input.cta.destination.trim();
    if (!destination.startsWith("/") && !/^https:\/\//.test(destination)) {
      issues.push("cta.destination must be a site-relative path or an https URL");
    }
  }
  requireText(input.measurement?.primaryMetric, "measurement.primaryMetric");
  requireText(input.measurement?.method, "measurement.method");
  requireText(input.measurement?.reviewCadence, "measurement.reviewCadence");
  return { ok: issues.length === 0, issues };
}

export function createContentPlanItem(input: ContentPlanItemInput): ContentPlanItem {
  const validation = validateContentPlanItem(input);
  if (!validation.ok) {
    throw new ValidationError(`Content plan item rejected: ${validation.issues.join("; ")}`, {
      issues: validation.issues,
    });
  }
  return {
    ...input,
    id: input.id?.trim() || `plan_${sha256Hex(normalizeFingerprintText(input.title)).slice(0, 12)}`,
    title: input.title.trim(),
    topic: input.topic.trim(),
    audience: input.audience.trim(),
    objective: input.objective.trim(),
    evidenceRefs: input.evidenceRefs.map((ref) => ref.trim()).filter(Boolean),
    cta: { label: input.cta.label.trim(), destination: input.cta.destination.trim() },
    measurement: {
      primaryMetric: input.measurement.primaryMetric.trim(),
      method: input.measurement.method.trim(),
      reviewCadence: input.measurement.reviewCadence.trim(),
    },
    status: "planned",
  };
}

export function createContentPlan(items: readonly ContentPlanItemInput[]): ContentPlanItem[] {
  const plan = items.map(createContentPlanItem);
  const seen = new Map<string, string>();
  for (const item of plan) {
    const key = normalizeFingerprintText(item.topic);
    const existing = seen.get(key);
    if (existing) {
      throw new ConflictError(
        `Duplicate content plan topic "${item.topic}" (already planned as ${existing}); ` +
          `one canonical piece per topic avoids cannibalization`,
      );
    }
    seen.set(key, item.id);
  }
  return plan;
}

// ---------------------------------------------------------------------------
// §20 Article draft quality + fact-check
// ---------------------------------------------------------------------------

export interface DraftClaim {
  text: string;
  sourceRefs: readonly string[];
  /** Required for numeric claims: what the number measures, over what scope. */
  numericContext?: { unit: string; timeframe: string; scope: string };
}

export interface ArticleDraftInput {
  id?: string;
  businessId: string;
  title: string;
  body: string;
  authorId: string;
  authorKind: "human" | "agent";
  claims?: readonly DraftClaim[];
  internalLinks?: readonly { anchor: string; url: string }[];
  siteHost?: string;
  disclosure?: { required: boolean; present: boolean; text?: string };
  brandVoice?: {
    requiredTerms?: readonly string[];
    forbiddenTerms?: readonly string[];
  };
  /** Supplied corpus for originality comparison (own + competitor texts). */
  corpus?: readonly { id: string; text: string }[];
  targetKeyword?: string;
  minWordCount?: number;
  minInternalLinks?: number;
}

export interface DraftIssue {
  code: string;
  message: string;
  matched?: string;
}

export interface ArticleDraftEvaluation {
  draftId: string;
  businessId: string;
  contentHash: string;
  publishable: boolean;
  blockers: DraftIssue[];
  warnings: DraftIssue[];
  metrics: {
    wordCount: number;
    sentenceCount: number;
    avgSentenceWords: number;
    /** Flesch reading ease estimate from syllable heuristic (0-100). */
    readingEase: number;
    claimCount: number;
    sourcedClaimCount: number;
    internalLinkCount: number;
    /** Max shingle containment vs supplied corpus; null = no corpus. */
    maxCorpusSimilarity: number | null;
    mostSimilarCorpusId: string | null;
  };
}

/**
 * Performance promises are absolute blockers: no source can substantiate
 * a guarantee of ranking, traffic, leads, sales or revenue.
 */
const PERFORMANCE_PROMISE_PATTERNS: readonly RegExp[] = [
  /\bguarantee[ds]?\b[^.]{0,60}\b(rank|ranking|traffic|leads|sales|revenue|first page|top position)\b/i,
  /\b(rank|ranking|traffic|leads|sales)\b[^.]{0,40}\bguaranteed\b/i,
  /\bdouble (your )?(traffic|leads|sales|revenue)\b/i,
  /\b#1 (on|in) google\b/i,
  /\bnumber one (on|in) google\b/i,
  /\b(garantizamos|garantizado)\b[^.]{0,60}\b(posicionamiento|trafico|ventas|primer lugar)\b/i,
];

const FABRICATED_REVIEW_PATTERNS: readonly RegExp[] = [
  /\b(5|five)[ -]star reviews?\b/i,
  /\bour customers (love|say|rate us)\b/i,
  /\btestimonials? (prove|show) (that )?(everyone|all customers)\b/i,
  /\b(resenas|opiniones) de 5 estrellas\b/i,
];

const DISCLOSURE_TRIGGER = /\b(affiliate|affiliates|sponsored|sponsorship|paid partnership|enlace de afiliado|patrocinado)\b/i;
const NUMERIC_TOKEN = /(\d|%|\$\s*\d)/;

function splitSentences(body: string): string[] {
  return body
    .replace(/^#{1,6}\s+.*$/gm, " ")
    .split(/[.!?]+\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

function countSyllables(word: string): number {
  const cleaned = word.toLowerCase().replace(/[^a-z]/g, "");
  if (cleaned.length === 0) return 0;
  const groups = cleaned.replace(/e$/, "").match(/[aeiouy]+/g);
  return Math.max(1, groups?.length ?? 1);
}

function shingles(text: string, size = 5): Set<string> {
  const tokens = normalizeFingerprintText(text).split(" ").filter(Boolean);
  const out = new Set<string>();
  if (tokens.length === 0) return out;
  if (tokens.length < size) {
    out.add(tokens.join(" "));
    return out;
  }
  for (let i = 0; i + size <= tokens.length; i += 1) {
    out.add(tokens.slice(i, i + size).join(" "));
  }
  return out;
}

/**
 * Deterministic draft gate. Blockers: unsourced claims, numeric claims
 * without context, uncovered numeric statements in the body, fabricated
 * review / performance-promise language (reusing the growth marketing
 * validator), near-duplicate originality vs the supplied corpus,
 * forbidden brand terms, missing required disclosure, too few internal
 * links, and bodies below the minimum length.
 */
export function evaluateArticleDraft(input: ArticleDraftInput): ArticleDraftEvaluation {
  const businessId = assertNonEmpty(input.businessId, "businessId");
  const title = assertNonEmpty(input.title, "title");
  const body = assertNonEmpty(input.body, "body");
  assertNonEmpty(input.authorId, "authorId");
  const blockers: DraftIssue[] = [];
  const warnings: DraftIssue[] = [];
  const claims = input.claims ?? [];

  // Claims need sources; numeric claims also need context.
  let sourcedClaimCount = 0;
  for (const claim of claims) {
    const refs = claim.sourceRefs.filter((ref) => ref.trim());
    if (refs.length === 0) {
      blockers.push({
        code: "unsourced_claim",
        message: "Every factual claim needs at least one source reference",
        matched: claim.text.trim().slice(0, 80),
      });
    } else {
      sourcedClaimCount += 1;
    }
    if (NUMERIC_TOKEN.test(claim.text)) {
      const context = claim.numericContext;
      if (!context?.unit?.trim() || !context?.timeframe?.trim() || !context?.scope?.trim()) {
        blockers.push({
          code: "numeric_claim_without_context",
          message: "Numeric claims require unit, timeframe and scope context",
          matched: claim.text.trim().slice(0, 80),
        });
      }
    }
  }

  // Numeric statements in the body must be covered by a sourced claim.
  const sourcedClaimTokens = claims
    .filter((claim) => claim.sourceRefs.some((ref) => ref.trim()))
    .map((claim) => new Set(significantTokens(claim.text)));
  for (const sentence of splitSentences(body)) {
    if (!NUMERIC_TOKEN.test(sentence)) continue;
    const sentenceTokens = new Set(significantTokens(sentence));
    const covered = sourcedClaimTokens.some((claimTokens) => {
      if (claimTokens.size === 0) return false;
      let shared = 0;
      for (const token of claimTokens) if (sentenceTokens.has(token)) shared += 1;
      return shared / claimTokens.size >= 0.6;
    });
    if (!covered) {
      blockers.push({
        code: "unsourced_numeric_statement",
        message: "Numeric statement in body is not covered by a sourced claim",
        matched: sentence.slice(0, 80),
      });
    }
  }

  // Fabricated reviews / performance promises (absolute blockers).
  const marketing = validateMarketingCopy(`${title}\n${body}`, {
    evidenceRefs: ["draft-gate"],
  });
  for (const violation of marketing.violations) {
    blockers.push({ code: violation.code, message: violation.message, matched: violation.matched });
  }
  for (const pattern of PERFORMANCE_PROMISE_PATTERNS) {
    const match = pattern.exec(body);
    if (match) {
      blockers.push({
        code: "performance_promise",
        message: "Guaranteed ranking/traffic/sales promises are prohibited",
        matched: match[0].slice(0, 80),
      });
      break;
    }
  }
  for (const pattern of FABRICATED_REVIEW_PATTERNS) {
    const match = pattern.exec(body);
    if (match) {
      const reviewClaimSourced = claims.some(
        (claim) =>
          /review|testimonial|customer|resena/i.test(claim.text) &&
          claim.sourceRefs.some((ref) => ref.trim()),
      );
      if (!reviewClaimSourced) {
        blockers.push({
          code: "fabricated_review_risk",
          message: "Review/testimonial language without a sourced review claim is blocked",
          matched: match[0].slice(0, 80),
        });
      }
      break;
    }
  }

  // Originality vs supplied corpus (5-word shingle containment).
  let maxCorpusSimilarity: number | null = null;
  let mostSimilarCorpusId: string | null = null;
  const draftShingles = shingles(body);
  for (const entry of input.corpus ?? []) {
    const corpusShingles = shingles(entry.text);
    if (draftShingles.size === 0 || corpusShingles.size === 0) continue;
    let shared = 0;
    for (const shingle of draftShingles) if (corpusShingles.has(shingle)) shared += 1;
    const similarity = Math.round((shared / draftShingles.size) * 1000) / 1000;
    if (maxCorpusSimilarity === null || similarity > maxCorpusSimilarity) {
      maxCorpusSimilarity = similarity;
      mostSimilarCorpusId = entry.id;
    }
  }
  if (maxCorpusSimilarity !== null && maxCorpusSimilarity >= 0.65) {
    blockers.push({
      code: "near_duplicate_content",
      message: `Draft is a near-duplicate of corpus entry ${mostSimilarCorpusId} (similarity ${maxCorpusSimilarity})`,
    });
  } else if (maxCorpusSimilarity !== null && maxCorpusSimilarity >= 0.35) {
    warnings.push({
      code: "high_corpus_similarity",
      message: `Draft overlaps corpus entry ${mostSimilarCorpusId} (similarity ${maxCorpusSimilarity}); review originality`,
    });
  }

  // Brand voice + readability.
  const normalizedBody = normalizeFingerprintText(body);
  for (const term of input.brandVoice?.forbiddenTerms ?? []) {
    const normalizedTerm = normalizeFingerprintText(term);
    if (normalizedTerm && normalizedBody.includes(normalizedTerm)) {
      blockers.push({
        code: "forbidden_brand_term",
        message: `Forbidden brand term present: "${term}"`,
        matched: term,
      });
    }
  }
  for (const term of input.brandVoice?.requiredTerms ?? []) {
    const normalizedTerm = normalizeFingerprintText(term);
    if (normalizedTerm && !normalizedBody.includes(normalizedTerm)) {
      warnings.push({
        code: "missing_required_brand_term",
        message: `Required brand term missing: "${term}"`,
        matched: term,
      });
    }
  }
  const words = body.split(/\s+/).filter(Boolean);
  const sentences = splitSentences(body);
  const avgSentenceWords =
    sentences.length === 0 ? words.length : Math.round((words.length / sentences.length) * 10) / 10;
  const syllables = words.reduce((sum, word) => sum + countSyllables(word), 0);
  const readingEase =
    words.length === 0 || sentences.length === 0
      ? 0
      : Math.max(
          0,
          Math.min(
            100,
            Math.round(
              206.835 -
                1.015 * (words.length / sentences.length) -
                84.6 * (syllables / words.length),
            ),
          ),
        );
  if (avgSentenceWords > 28) {
    warnings.push({
      code: "long_sentences",
      message: `Average sentence length ${avgSentenceWords} words exceeds 28; readability suffers`,
    });
  }
  if (words.length >= 50 && readingEase < 30) {
    warnings.push({
      code: "low_readability",
      message: `Reading ease estimate ${readingEase} is very difficult (<30)`,
    });
  }
  const minWordCount = input.minWordCount ?? 100;
  if (words.length < minWordCount) {
    blockers.push({
      code: "thin_content",
      message: `Draft has ${words.length} words, below the ${minWordCount}-word minimum`,
    });
  }
  if (
    input.targetKeyword?.trim() &&
    !normalizedBody.includes(normalizeFingerprintText(input.targetKeyword))
  ) {
    warnings.push({
      code: "target_keyword_missing",
      message: `Target keyword "${input.targetKeyword.trim()}" does not appear in the body`,
    });
  }

  // Internal links.
  const links = input.internalLinks ?? [];
  const minInternalLinks = input.minInternalLinks ?? 1;
  const seenUrls = new Set<string>();
  for (const link of links) {
    if (!link.anchor.trim() || !link.url.trim()) {
      blockers.push({ code: "invalid_internal_link", message: "Internal links need anchor text and a URL" });
      continue;
    }
    const url = link.url.trim();
    if (seenUrls.has(url)) {
      warnings.push({ code: "duplicate_internal_link", message: `Duplicate internal link: ${url}` });
    }
    seenUrls.add(url);
    if (/^https?:\/\//.test(url)) {
      let host: string | null = null;
      try {
        host = new URL(url).host;
      } catch {
        blockers.push({ code: "invalid_internal_link", message: `Unparseable link URL: ${url}` });
      }
      if (host && input.siteHost && host !== input.siteHost) {
        blockers.push({
          code: "external_link_listed_as_internal",
          message: `Link host ${host} does not match site host ${input.siteHost}`,
          matched: url,
        });
      } else if (host && !input.siteHost) {
        warnings.push({
          code: "absolute_internal_link_unverified",
          message: `Absolute link ${url} cannot be verified as internal without siteHost`,
        });
      }
    } else if (!url.startsWith("/")) {
      blockers.push({
        code: "invalid_internal_link",
        message: `Internal link must be site-relative or absolute http(s): ${url}`,
      });
    }
  }
  if (links.length < minInternalLinks) {
    blockers.push({
      code: "insufficient_internal_links",
      message: `Draft has ${links.length} internal links, below the minimum of ${minInternalLinks}`,
    });
  }

  // Disclosure.
  const disclosureTriggered = DISCLOSURE_TRIGGER.test(body);
  const disclosureRequired = input.disclosure?.required === true || disclosureTriggered;
  const disclosurePresent =
    input.disclosure?.present === true && Boolean(input.disclosure.text?.trim());
  if (disclosureRequired && !disclosurePresent) {
    blockers.push({
      code: "missing_disclosure",
      message: disclosureTriggered
        ? "Affiliate/sponsored language requires a present disclosure with text"
        : "Required disclosure is missing or has no text",
    });
  }

  return {
    draftId: input.id?.trim() || `draft_${sha256Hex(`${title}\n${body}`).slice(0, 12)}`,
    businessId,
    contentHash: sha256Hex(`${title}\n${body}`),
    publishable: blockers.length === 0,
    blockers,
    warnings,
    metrics: {
      wordCount: words.length,
      sentenceCount: sentences.length,
      avgSentenceWords,
      readingEase,
      claimCount: claims.length,
      sourcedClaimCount,
      internalLinkCount: links.length,
      maxCorpusSimilarity,
      mostSimilarCorpusId,
    },
  };
}

export function assertArticleDraftPublishable(input: ArticleDraftInput): ArticleDraftEvaluation {
  const evaluation = evaluateArticleDraft(input);
  if (!evaluation.publishable) {
    throw new ValidationError(
      `Article draft blocked: ${evaluation.blockers.map((b) => b.code).join(", ")}`,
      { blockers: evaluation.blockers.map((b) => b.code) },
    );
  }
  return evaluation;
}

// ---------------------------------------------------------------------------
// §21 CMS adapter registry + markdown/HTML export fallbacks
// ---------------------------------------------------------------------------

export const CMS_ADAPTER_IDS = [
  "framer",
  "wordpress",
  "shopify",
  "webflow",
  "ghost",
  "wix",
  "notion",
  "git",
  "webhook",
  "markdown",
  "html",
] as const;
export type CmsAdapterId = (typeof CMS_ADAPTER_IDS)[number];

export interface CmsAdapterDescriptor {
  id: CmsAdapterId;
  label: string;
  status: "disabled_experimental" | "export_fallback_available";
  /** Live publishing is disabled for every adapter in this partition. */
  livePublishingEnabled: false;
  exportEnabled: boolean;
  experimental: boolean;
  verified: boolean;
  requiresCredentials: boolean;
  notes: string;
}

const CMS_LABELS: Record<CmsAdapterId, string> = {
  framer: "Framer",
  wordpress: "WordPress",
  shopify: "Shopify",
  webflow: "Webflow",
  ghost: "Ghost",
  wix: "Wix",
  notion: "Notion",
  git: "Git repository",
  webhook: "Generic webhook",
  markdown: "Markdown export",
  html: "HTML export",
};

export const CMS_ADAPTER_REGISTRY: readonly CmsAdapterDescriptor[] = CMS_ADAPTER_IDS.map(
  (id) => {
    const isExportFallback = id === "markdown" || id === "html";
    return {
      id,
      label: CMS_LABELS[id],
      status: isExportFallback ? "export_fallback_available" : "disabled_experimental",
      livePublishingEnabled: false as const,
      exportEnabled: isExportFallback,
      experimental: !isExportFallback,
      verified: isExportFallback,
      requiresCredentials: !isExportFallback,
      notes: isExportFallback
        ? "Local sandbox export fallback; renders a file, publishes nothing live"
        : "Experimental and unverified (AltoRank posture); disabled pending license review and owner credentials",
    };
  },
);

export function listCmsAdapters(): CmsAdapterDescriptor[] {
  return cloneRecord([...CMS_ADAPTER_REGISTRY]);
}

export function getCmsAdapter(id: CmsAdapterId): CmsAdapterDescriptor {
  const found = CMS_ADAPTER_REGISTRY.find((adapter) => adapter.id === id);
  if (!found) throw new NotFoundError(`unknown CMS adapter: ${id}`);
  return cloneRecord(found);
}

/** No adapter in this partition may publish live. Fail closed. */
export function assertCmsAdapterCanPublishLive(id: CmsAdapterId): never {
  const adapter = getCmsAdapter(id);
  throw new PolicyBlockedError(
    `CMS adapter "${id}" cannot publish live: status=${adapter.status}, ` +
      `experimental=${adapter.experimental}, verified=${adapter.verified}`,
    "TOOL_NOT_REGISTERED",
  );
}

export interface ExportableArticle {
  title: string;
  body: string;
  slug?: string;
  excerpt?: string;
  author?: string;
  tags?: readonly string[];
  canonicalUrl?: string;
  disclosureText?: string;
}

export interface ArticleExport {
  adapterId: "markdown" | "html";
  format: "markdown" | "html";
  filename: string;
  contentType: string;
  content: string;
  publishedLive: false;
}

function slugify(value: string): string {
  const slug = normalizeFingerprintText(value).replace(/\s+/g, "-");
  return slug.length > 0 ? slug : "article";
}

function yamlString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, " ")}"`;
}

export function renderMarkdownExport(article: ExportableArticle): ArticleExport {
  const title = assertNonEmpty(article.title, "title");
  const body = assertNonEmpty(article.body, "body");
  const slug = article.slug?.trim() ? slugify(article.slug) : slugify(title);
  const frontmatter = [
    "---",
    `title: ${yamlString(title)}`,
    `slug: ${yamlString(slug)}`,
    ...(article.excerpt?.trim() ? [`excerpt: ${yamlString(article.excerpt.trim())}`] : []),
    ...(article.author?.trim() ? [`author: ${yamlString(article.author.trim())}`] : []),
    ...(article.canonicalUrl?.trim()
      ? [`canonical_url: ${yamlString(article.canonicalUrl.trim())}`]
      : []),
    ...(article.tags && article.tags.length > 0
      ? [`tags: [${article.tags.map((tag) => yamlString(tag)).join(", ")}]`]
      : []),
    "---",
    "",
  ].join("\n");
  const heading = body.trimStart().startsWith("# ") ? "" : `# ${title}\n\n`;
  const disclosure = article.disclosureText?.trim()
    ? `\n\n> Disclosure: ${article.disclosureText.trim()}\n`
    : "\n";
  return {
    adapterId: "markdown",
    format: "markdown",
    filename: `${slug}.md`,
    contentType: "text/markdown; charset=utf-8",
    content: `${frontmatter}${heading}${body.trim()}${disclosure}`,
    publishedLive: false,
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInlineMarkdown(escaped: string): string {
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(
      /\[([^\]]+)\]\((https:\/\/[^\s)]+|\/[^\s)]*)\)/g,
      '<a href="$2">$1</a>',
    );
}

/** Minimal, escaping markdown-subset renderer (headings, lists, paragraphs). */
function renderMarkdownBodyToHtml(body: string): string {
  const blocks: string[] = [];
  let listItems: string[] = [];
  const flushList = (): void => {
    if (listItems.length > 0) {
      blocks.push(`<ul>${listItems.map((item) => `<li>${item}</li>`).join("")}</ul>`);
      listItems = [];
    }
  };
  for (const rawLine of body.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0) {
      flushList();
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      flushList();
      const level = (heading[1] ?? "#").length;
      blocks.push(`<h${level}>${renderInlineMarkdown(escapeHtml(heading[2] ?? ""))}</h${level}>`);
      continue;
    }
    const listItem = /^[-*]\s+(.*)$/.exec(line);
    if (listItem) {
      listItems.push(renderInlineMarkdown(escapeHtml(listItem[1] ?? "")));
      continue;
    }
    flushList();
    blocks.push(`<p>${renderInlineMarkdown(escapeHtml(line))}</p>`);
  }
  flushList();
  return blocks.join("\n");
}

export function renderHtmlExport(article: ExportableArticle): ArticleExport {
  const title = assertNonEmpty(article.title, "title");
  const body = assertNonEmpty(article.body, "body");
  const slug = article.slug?.trim() ? slugify(article.slug) : slugify(title);
  const meta = [
    '<meta charset="utf-8">',
    `<title>${escapeHtml(title)}</title>`,
    ...(article.excerpt?.trim()
      ? [`<meta name="description" content="${escapeHtml(article.excerpt.trim())}">`]
      : []),
    ...(article.author?.trim()
      ? [`<meta name="author" content="${escapeHtml(article.author.trim())}">`]
      : []),
    ...(article.canonicalUrl?.trim()
      ? [`<link rel="canonical" href="${escapeHtml(article.canonicalUrl.trim())}">`]
      : []),
  ].join("\n");
  const disclosure = article.disclosureText?.trim()
    ? `\n<aside class="disclosure"><p>Disclosure: ${escapeHtml(article.disclosureText.trim())}</p></aside>`
    : "";
  const content = [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    meta,
    "</head>",
    "<body>",
    "<article>",
    `<h1>${escapeHtml(title)}</h1>`,
    renderMarkdownBodyToHtml(body),
    `${disclosure}</article>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
  return {
    adapterId: "html",
    format: "html",
    filename: `${slug}.html`,
    contentType: "text/html; charset=utf-8",
    content,
    publishedLive: false,
  };
}

/** Export via a fallback adapter; every other adapter is disabled. */
export function exportArticle(adapterId: CmsAdapterId, article: ExportableArticle): ArticleExport {
  if (adapterId === "markdown") return renderMarkdownExport(article);
  if (adapterId === "html") return renderHtmlExport(article);
  const adapter = getCmsAdapter(adapterId);
  throw new PolicyBlockedError(
    `CMS adapter "${adapterId}" is ${adapter.status}; only markdown/html export fallbacks render`,
    "TOOL_NOT_REGISTERED",
  );
}

// ---------------------------------------------------------------------------
// §22 Publishing approval state machine
// ---------------------------------------------------------------------------

export const PUBLISHING_STATES = [
  "draft",
  "in_review",
  "approved_hold",
  "ready_to_publish",
  "needs_revalidation",
  "published_unverified",
  "published_verified",
  "rejected",
  "cancelled",
] as const;
export type PublishingState = (typeof PUBLISHING_STATES)[number];

export interface PublishingActor {
  id: string;
  kind: "human" | "agent" | "system";
}

export interface PublishingAuditEvent {
  at: string;
  actorId: string;
  actorKind: PublishingActor["kind"];
  action: string;
  from: PublishingState | null;
  to: PublishingState;
  reason: string | null;
}

export interface PublishingRecord {
  id: string;
  businessId: string;
  draftId: string;
  title: string;
  contentHash: string;
  author: PublishingActor;
  state: PublishingState;
  holdMinutes: number;
  approvedBy: string | null;
  approvedAt: string | null;
  holdUntil: string | null;
  publishedUrl: string | null;
  publishedAt: string | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  history: PublishingAuditEvent[];
}

export const DEFAULT_PUBLISHING_HOLD_MINUTES = 30;

export interface PublishedUrlVerificationInput {
  expectedUrl: string;
  /** Observed fetch result supplied by the caller; this fn never fetches. */
  fetchedUrl?: string;
  statusCode: number;
  pageText?: string;
  expectedTitle?: string;
  expectedContentHash?: string;
  actualContentHash?: string;
}

export interface PublishedUrlVerification {
  verified: boolean;
  checks: { urlMatches: boolean; statusOk: boolean; titlePresent: boolean | null; hashMatches: boolean | null };
  reasons: string[];
}

function normalizeUrlForCompare(value: string): string | null {
  try {
    const url = new URL(value);
    url.hash = "";
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
    return `${url.protocol}//${url.host.toLowerCase()}${path}${url.search}`;
  } catch {
    return null;
  }
}

/** Pure verification over a supplied fetch observation. No network. */
export function verifyPublishedUrl(
  input: PublishedUrlVerificationInput,
): PublishedUrlVerification {
  const reasons: string[] = [];
  const expected = normalizeUrlForCompare(assertNonEmpty(input.expectedUrl, "expectedUrl"));
  const fetched = normalizeUrlForCompare(input.fetchedUrl ?? input.expectedUrl);
  const urlMatches = expected !== null && fetched !== null && expected === fetched;
  if (!urlMatches) reasons.push("fetched URL does not match the expected published URL");
  const statusOk = input.statusCode === 200;
  if (!statusOk) reasons.push(`published URL returned status ${input.statusCode}, expected 200`);
  let titlePresent: boolean | null = null;
  if (input.expectedTitle?.trim()) {
    titlePresent = (input.pageText ?? "")
      .toLowerCase()
      .includes(input.expectedTitle.trim().toLowerCase());
    if (!titlePresent) reasons.push("expected title not found in fetched page text");
  }
  let hashMatches: boolean | null = null;
  if (input.expectedContentHash?.trim()) {
    hashMatches = input.actualContentHash?.trim() === input.expectedContentHash.trim();
    if (!hashMatches) reasons.push("fetched content hash does not match the approved content hash");
  }
  return {
    verified: reasons.length === 0,
    checks: { urlMatches, statusOk, titlePresent, hashMatches },
    reasons,
  };
}

/**
 * Approval workflow with separation of duties:
 * draft -> in_review -> approved_hold -> ready_to_publish ->
 * published_unverified -> published_verified.
 * - Only a human who is not the author may approve (an agent can never
 *   approve its own draft; self-approval is rejected for humans too).
 * - Approval starts a hold window; publishing before it elapses blocks.
 * - Editing after approval forces needs_revalidation and clears approval.
 * - Cancel is available until publication; every transition is audited.
 */
export class PublishingApprovalEngine {
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;
  private readonly records = new Map<string, PublishingRecord>();

  constructor(deps?: { clock?: EngineClock; ids?: IdGenerator }) {
    this.clock = deps?.clock ?? systemClock;
    this.ids = deps?.ids ?? uuidIdGenerator;
  }

  private now(): Date {
    return this.clock.now();
  }

  private require(id: string): PublishingRecord {
    const record = this.records.get(id);
    if (!record) throw new NotFoundError(`publishing record not found: ${id}`);
    return record;
  }

  private transition(
    record: PublishingRecord,
    actor: PublishingActor,
    action: string,
    to: PublishingState,
    reason?: string,
  ): PublishingRecord {
    const from = record.state;
    record.state = to;
    record.updatedAt = this.now().toISOString();
    record.history.push({
      at: record.updatedAt,
      actorId: assertNonEmpty(actor.id, "actor.id"),
      actorKind: actor.kind,
      action,
      from,
      to,
      reason: reason?.trim() || null,
    });
    return cloneRecord(record);
  }

  createDraft(input: {
    businessId: string;
    draftId: string;
    title: string;
    contentHash: string;
    author: PublishingActor;
    holdMinutes?: number;
  }): PublishingRecord {
    const holdMinutes = input.holdMinutes ?? DEFAULT_PUBLISHING_HOLD_MINUTES;
    if (!Number.isInteger(holdMinutes) || holdMinutes < 0) {
      throw new ValidationError(`holdMinutes must be a non-negative integer, got: ${holdMinutes}`);
    }
    const at = this.now().toISOString();
    const record: PublishingRecord = {
      id: this.ids.next("pub"),
      businessId: assertNonEmpty(input.businessId, "businessId"),
      draftId: assertNonEmpty(input.draftId, "draftId"),
      title: assertNonEmpty(input.title, "title"),
      contentHash: assertNonEmpty(input.contentHash, "contentHash"),
      author: { id: assertNonEmpty(input.author.id, "author.id"), kind: input.author.kind },
      state: "draft",
      holdMinutes,
      approvedBy: null,
      approvedAt: null,
      holdUntil: null,
      publishedUrl: null,
      publishedAt: null,
      verifiedAt: null,
      createdAt: at,
      updatedAt: at,
      history: [
        {
          at,
          actorId: input.author.id,
          actorKind: input.author.kind,
          action: "create_draft",
          from: null,
          to: "draft",
          reason: null,
        },
      ],
    };
    this.records.set(record.id, record);
    return cloneRecord(record);
  }

  submitForReview(id: string, actor: PublishingActor): PublishingRecord {
    const record = this.require(id);
    if (record.state !== "draft" && record.state !== "needs_revalidation" && record.state !== "rejected") {
      throw new ConflictError(`cannot submit for review from state ${record.state}`);
    }
    return this.transition(record, actor, "submit_for_review", "in_review");
  }

  approve(id: string, actor: PublishingActor, options?: { reason?: string }): PublishingRecord {
    const record = this.require(id);
    if (record.state !== "in_review") {
      throw new ConflictError(`cannot approve from state ${record.state}; submit for review first`);
    }
    if (actor.kind !== "human") {
      throw new PolicyBlockedError(
        `publishing approval requires a human approver; actor kind "${actor.kind}" cannot approve`,
        "APPROVAL_REQUIRED",
      );
    }
    if (actor.id === record.author.id) {
      throw new PolicyBlockedError(
        "the author cannot approve their own draft (separation of duties)",
        "APPROVAL_REQUIRED",
      );
    }
    const approvedAt = this.now();
    record.approvedBy = actor.id;
    record.approvedAt = approvedAt.toISOString();
    record.holdUntil = new Date(approvedAt.getTime() + record.holdMinutes * 60_000).toISOString();
    return this.transition(record, actor, "approve", "approved_hold", options?.reason);
  }

  reject(id: string, actor: PublishingActor, reason: string): PublishingRecord {
    const record = this.require(id);
    if (record.state !== "in_review") {
      throw new ConflictError(`cannot reject from state ${record.state}`);
    }
    if (actor.kind !== "human") {
      throw new PolicyBlockedError("publishing rejection requires a human reviewer", "APPROVAL_REQUIRED");
    }
    return this.transition(record, actor, "reject", "rejected", assertNonEmpty(reason, "reason"));
  }

  /** Edit content. After approval this forces revalidation and clears approval. */
  editContent(
    id: string,
    actor: PublishingActor,
    edit: { title?: string; contentHash: string },
  ): PublishingRecord {
    const record = this.require(id);
    if (record.state === "published_unverified" || record.state === "published_verified") {
      throw new ConflictError("published content cannot be edited in place; create a new draft version");
    }
    if (record.state === "cancelled") {
      throw new ConflictError("cancelled publishing record cannot be edited");
    }
    const newHash = assertNonEmpty(edit.contentHash, "contentHash");
    if (edit.title?.trim()) record.title = edit.title.trim();
    const changed = newHash !== record.contentHash;
    record.contentHash = newHash;
    if (!changed) {
      return this.transition(record, actor, "edit_no_change", record.state);
    }
    if (record.state === "approved_hold" || record.state === "ready_to_publish") {
      record.approvedBy = null;
      record.approvedAt = null;
      record.holdUntil = null;
      return this.transition(
        record,
        actor,
        "edit_after_approval",
        "needs_revalidation",
        "content changed after approval; approval cleared, revalidation required",
      );
    }
    if (record.state === "in_review") {
      return this.transition(record, actor, "edit_during_review", "draft", "edited during review; resubmit required");
    }
    return this.transition(record, actor, "edit", record.state);
  }

  markReady(id: string, actor: PublishingActor): PublishingRecord {
    const record = this.require(id);
    if (record.state !== "approved_hold") {
      throw new ConflictError(`cannot mark ready from state ${record.state}`);
    }
    if (record.holdUntil && this.now().getTime() < new Date(record.holdUntil).getTime()) {
      throw new PolicyBlockedError(
        `publishing hold window has not elapsed; hold until ${record.holdUntil}`,
        "APPROVAL_REQUIRED",
      );
    }
    return this.transition(record, actor, "hold_elapsed_ready", "ready_to_publish");
  }

  recordPublished(id: string, actor: PublishingActor, publishedUrl: string): PublishingRecord {
    const record = this.require(id);
    if (record.state !== "ready_to_publish") {
      throw new ConflictError(
        `cannot record publication from state ${record.state}; approval + hold + ready required first`,
      );
    }
    const url = assertNonEmpty(publishedUrl, "publishedUrl");
    if (!normalizeUrlForCompare(url) || !/^https:\/\//.test(url)) {
      throw new ValidationError(`publishedUrl must be a valid https URL, got: ${url}`);
    }
    record.publishedUrl = url;
    record.publishedAt = this.now().toISOString();
    return this.transition(record, actor, "record_published", "published_unverified");
  }

  verifyPublished(
    id: string,
    actor: PublishingActor,
    observation: Omit<PublishedUrlVerificationInput, "expectedUrl" | "expectedTitle" | "expectedContentHash"> &
      Partial<Pick<PublishedUrlVerificationInput, "expectedTitle" | "expectedContentHash">>,
  ): { record: PublishingRecord; verification: PublishedUrlVerification } {
    const record = this.require(id);
    if (record.state !== "published_unverified" || !record.publishedUrl) {
      throw new ConflictError(`cannot verify publication from state ${record.state}`);
    }
    const verification = verifyPublishedUrl({
      ...observation,
      expectedUrl: record.publishedUrl,
      expectedTitle: observation.expectedTitle ?? record.title,
      ...(observation.expectedContentHash !== undefined
        ? { expectedContentHash: observation.expectedContentHash }
        : {}),
    });
    if (!verification.verified) {
      const updated = this.transition(
        record,
        actor,
        "verification_failed",
        "published_unverified",
        verification.reasons.join("; "),
      );
      return { record: updated, verification };
    }
    record.verifiedAt = this.now().toISOString();
    const updated = this.transition(record, actor, "verify_published", "published_verified");
    return { record: updated, verification };
  }

  cancel(id: string, actor: PublishingActor, reason: string): PublishingRecord {
    const record = this.require(id);
    if (record.state === "published_unverified" || record.state === "published_verified") {
      throw new ConflictError("published records cannot be cancelled; unpublishing is a separate owner action");
    }
    if (record.state === "cancelled") {
      throw new ConflictError("publishing record is already cancelled");
    }
    return this.transition(record, actor, "cancel", "cancelled", assertNonEmpty(reason, "reason"));
  }

  get(id: string): PublishingRecord {
    return cloneRecord(this.require(id));
  }

  list(businessId?: string): PublishingRecord[] {
    return [...this.records.values()]
      .filter((record) => businessId === undefined || record.businessId === businessId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((record) => cloneRecord(record));
  }
}

// ---------------------------------------------------------------------------
// §23 AI visibility measurement (observation only, no placement guarantee)
// ---------------------------------------------------------------------------

export interface AiVisibilityMeasurementInput {
  businessId: string;
  query: string;
  platform: string;
  measuredAt: string;
  /** Null = not determinable from the observation; never guessed. */
  mentioned: boolean | null;
  citedUrl?: string;
  /** Observed position within the sampled answer, if recorded. */
  observedPosition?: number | null;
  sampleSize?: number;
  methodology: string;
  limitations: readonly string[];
  notes?: string;
  claimsGuaranteedPlacement?: boolean;
}

export interface AiVisibilityMeasurement {
  id: string;
  businessId: string;
  query: string;
  platform: string;
  measuredAt: string;
  mentioned: boolean | null;
  citedUrl: string | null;
  observedPosition: number | null;
  sampleSize: number | null;
  methodology: string;
  limitations: string[];
  status: "recorded_observation";
  /** AI visibility is unresolved/not activated upstream; never guaranteed. */
  placementGuarantee: false;
  activation: typeof ALTORANK_POSTURE.aiVisibility;
}

export function createAiVisibilityMeasurement(
  input: AiVisibilityMeasurementInput,
): AiVisibilityMeasurement {
  if (input.claimsGuaranteedPlacement) {
    throw new ValidationError(
      "AI visibility placement can never be guaranteed; record observations only",
    );
  }
  const methodology = assertNonEmpty(input.methodology, "methodology");
  const limitations = input.limitations.map((entry) => entry.trim()).filter(Boolean);
  if (limitations.length === 0) {
    throw new ValidationError(
      "AI visibility measurements require at least one stated limitation",
    );
  }
  if (input.observedPosition !== null && input.observedPosition !== undefined) {
    if (!Number.isInteger(input.observedPosition) || input.observedPosition < 1) {
      throw new ValidationError("observedPosition must be a positive integer when supplied");
    }
  }
  if (input.sampleSize !== undefined && (!Number.isInteger(input.sampleSize) || input.sampleSize < 1)) {
    throw new ValidationError("sampleSize must be a positive integer when supplied");
  }
  const measuredAt = parseIsoDate(input.measuredAt, "measuredAt").toISOString();
  const query = assertNonEmpty(input.query, "query");
  const platform = assertNonEmpty(input.platform, "platform");
  return {
    id: `aiv_${sha256Hex(`${platform}|${query}|${measuredAt}`).slice(0, 12)}`,
    businessId: assertNonEmpty(input.businessId, "businessId"),
    query,
    platform,
    measuredAt,
    mentioned: input.mentioned,
    citedUrl: input.citedUrl?.trim() || null,
    observedPosition: input.observedPosition ?? null,
    sampleSize: input.sampleSize ?? null,
    methodology,
    limitations,
    status: "recorded_observation",
    placementGuarantee: false,
    activation: ALTORANK_POSTURE.aiVisibility,
  };
}

export interface AiVisibilitySummary {
  total: number;
  mentioned: number;
  notMentioned: number;
  unknown: number;
  /** Mention rate over known observations only; null when none are known. */
  mentionRate: number | null;
  label: "sample_bound_observation_not_a_placement_guarantee";
  placementGuarantee: false;
}

export function summarizeAiVisibility(
  measurements: readonly AiVisibilityMeasurement[],
): AiVisibilitySummary {
  const mentioned = measurements.filter((m) => m.mentioned === true).length;
  const notMentioned = measurements.filter((m) => m.mentioned === false).length;
  const unknown = measurements.filter((m) => m.mentioned === null).length;
  const known = mentioned + notMentioned;
  return {
    total: measurements.length,
    mentioned,
    notMentioned,
    unknown,
    mentionRate: known === 0 ? null : Math.round((mentioned / known) * 1000) / 1000,
    label: "sample_bound_observation_not_a_placement_guarantee",
    placementGuarantee: false,
  };
}

// ---------------------------------------------------------------------------
// §24 Search-data cost control
// ---------------------------------------------------------------------------

export const SEARCH_DATA_PROVIDERS = [
  "dataforseo",
  "google_search_console",
  "bing_webmaster",
  "manual_import",
] as const;
export type SearchDataProviderId = (typeof SEARCH_DATA_PROVIDERS)[number];

export interface SearchDataProviderDescriptor {
  id: SearchDataProviderId;
  kind: "paid_third_party" | "first_party" | "manual";
  coverageLabel: string;
  costGated: boolean;
}

export const SEARCH_DATA_PROVIDER_REGISTRY: readonly SearchDataProviderDescriptor[] = [
  {
    id: "dataforseo",
    kind: "paid_third_party",
    coverageLabel: "third_party_estimates_cost_gated",
    costGated: true,
  },
  {
    id: "google_search_console",
    kind: "first_party",
    coverageLabel: "limited_first_party_coverage_own_properties_only",
    costGated: false,
  },
  {
    id: "bing_webmaster",
    kind: "first_party",
    coverageLabel: "limited_first_party_coverage_own_properties_only",
    costGated: false,
  },
  {
    id: "manual_import",
    kind: "manual",
    coverageLabel: "owner_supplied_import_source_label_required",
    costGated: false,
  },
];

export interface SearchDataAccessInput {
  provider: SearchDataProviderId;
  budgetApproved?: boolean;
  budgetMinor?: number;
  estimatedCostMinor?: number | null;
  ownerApprovalRef?: string;
  firstPartyAccessVerified?: boolean;
  sourceLabel?: string;
}

export interface SearchDataAccessDecision {
  provider: SearchDataProviderId;
  allowed: boolean;
  coverageLabel: string;
  reasons: string[];
  /** This module decides; it never calls the provider. */
  providerCalled: false;
}

/**
 * DataForSEO is blocked when the budget is zero/unapproved, approval is
 * unreferenced, or cost is unknown (unknown cost is not free).
 * First-party GSC/Bing data is allowed only with verified access and is
 * always labeled limited coverage (own properties only).
 */
export function evaluateSearchDataAccess(
  input: SearchDataAccessInput,
): SearchDataAccessDecision {
  const descriptor = SEARCH_DATA_PROVIDER_REGISTRY.find((entry) => entry.id === input.provider);
  if (!descriptor) {
    throw new ValidationError(`unknown search data provider: ${input.provider}`);
  }
  const reasons: string[] = [];
  if (descriptor.id === "dataforseo") {
    if (!input.budgetApproved) reasons.push("DataForSEO requires an approved budget");
    if (input.budgetMinor === undefined || input.budgetMinor <= 0) {
      reasons.push("DataForSEO is blocked with a zero or unspecified budget");
    }
    if (!input.ownerApprovalRef?.trim()) {
      reasons.push("DataForSEO requires an owner approval reference");
    }
    if (input.estimatedCostMinor === null || input.estimatedCostMinor === undefined) {
      reasons.push("unknown DataForSEO cost is not free; an estimate is required");
    } else if (
      input.budgetMinor !== undefined &&
      input.estimatedCostMinor > input.budgetMinor
    ) {
      reasons.push(
        `estimated cost ${input.estimatedCostMinor} exceeds approved budget ${input.budgetMinor} (minor units)`,
      );
    }
  } else if (descriptor.kind === "first_party") {
    if (!input.firstPartyAccessVerified) {
      reasons.push(`${descriptor.id} requires verified first-party access to the property`);
    }
  } else if (descriptor.id === "manual_import") {
    if (!input.sourceLabel?.trim()) {
      reasons.push("manual imports require a source label for every metric");
    }
  }
  return {
    provider: descriptor.id,
    allowed: reasons.length === 0,
    coverageLabel: descriptor.coverageLabel,
    reasons,
    providerCalled: false,
  };
}

export function assertSearchDataAccess(input: SearchDataAccessInput): SearchDataAccessDecision {
  const decision = evaluateSearchDataAccess(input);
  if (!decision.allowed) {
    throw new BudgetPolicyError(
      `Search data access blocked for ${decision.provider}: ${decision.reasons.join("; ")}`,
      input.provider === "dataforseo" ? "BUDGET_EXCEEDED" : "UNKNOWN_COST_BLOCKED",
      { provider: decision.provider, reasons: decision.reasons },
    );
  }
  return decision;
}

// ---------------------------------------------------------------------------
// §24 OmniRoute provider adapter (protocol translation + free-first budget)
// ---------------------------------------------------------------------------

export type ModelProtocol = "anthropic_messages" | "openai_chat" | "omniroute_native" | "unknown";

export interface SeoModelRequest {
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens: number;
}

export interface SeoModelResponse {
  text: string;
  providerId: string;
  /** Null = cost unknown; unknown is never treated as free. */
  costMinor: number | null;
}

/**
 * Adapter contract for any model provider used by SEO drafting.
 * AltoRank upstream is Anthropic-required: an adapter whose upstream
 * speaks Anthropic Messages while OmniRoute speaks another protocol
 * MUST implement (and verify) translation in both directions before use.
 * Implementations are injected; this module ships no live provider.
 */
export interface OmniRouteSeoProviderAdapter {
  readonly id: string;
  readonly upstreamProtocol: ModelProtocol;
  readonly omniRouteProtocol: ModelProtocol;
  readonly requiresProtocolTranslation: boolean;
  readonly translationImplemented: boolean;
  readonly translationVerified: boolean;
  translateRequestToUpstream(request: SeoModelRequest): unknown;
  translateResponseFromUpstream(payload: unknown): SeoModelResponse;
}

export interface OmniRouteAdapterInput {
  providerId: string;
  upstreamProtocol: ModelProtocol;
  omniRouteProtocol?: ModelProtocol;
  translationImplemented?: boolean;
  translationVerified?: boolean;
  costBasis: "free" | "paid" | "unknown";
  estimatedCostMinor?: number | null;
  budgetApproved?: boolean;
  budgetMinor?: number;
  ownerApprovalRef?: string;
  /** Paid fallback is off unless explicitly enabled by the owner. */
  paidFallbackEnabled?: boolean;
  freeRouteUnavailableReason?: string;
}

export interface OmniRouteAdapterDecision {
  providerId: string;
  allowed: boolean;
  requiresProtocolTranslation: boolean;
  costBasis: OmniRouteAdapterInput["costBasis"];
  paidFallbackEnabled: boolean;
  reasons: string[];
  providerCalled: false;
}

/**
 * Free-first gate: free routes pass (once protocol translation is in
 * place); unknown cost blocks; paid routes need explicit paid-fallback
 * enablement, a documented free-route failure, an approved budget with
 * an owner reference, and a known estimate within budget.
 */
export function evaluateOmniRouteSeoAdapter(
  input: OmniRouteAdapterInput,
): OmniRouteAdapterDecision {
  const providerId = assertNonEmpty(input.providerId, "providerId");
  const omniRouteProtocol = input.omniRouteProtocol ?? "omniroute_native";
  const requiresProtocolTranslation =
    input.upstreamProtocol === "unknown" ||
    omniRouteProtocol === "unknown" ||
    input.upstreamProtocol !== omniRouteProtocol;
  const reasons: string[] = [];
  if (requiresProtocolTranslation) {
    if (!input.translationImplemented) {
      reasons.push(
        `protocol translation required (${omniRouteProtocol} -> ${input.upstreamProtocol}) but not implemented; ` +
          `AltoRank upstream is Anthropic-required`,
      );
    } else if (!input.translationVerified) {
      reasons.push("protocol translation implemented but not verified; verification required before use");
    }
  }
  const paidFallbackEnabled = input.paidFallbackEnabled === true;
  if (input.costBasis === "unknown") {
    reasons.push("unknown provider cost is not free; cost basis must be established first");
  } else if (input.costBasis === "paid") {
    if (!paidFallbackEnabled) {
      reasons.push("paid fallback is off by default and was not explicitly enabled");
    }
    if (!input.freeRouteUnavailableReason?.trim()) {
      reasons.push("free-first: paid route requires a documented free-route unavailability reason");
    }
    if (!input.budgetApproved || input.budgetMinor === undefined || input.budgetMinor <= 0) {
      reasons.push("paid route requires an approved, non-zero budget");
    }
    if (!input.ownerApprovalRef?.trim()) {
      reasons.push("paid route requires an owner approval reference");
    }
    if (input.estimatedCostMinor === null || input.estimatedCostMinor === undefined) {
      reasons.push("paid route requires a known cost estimate (unknown is not free)");
    } else if (input.budgetMinor !== undefined && input.estimatedCostMinor > input.budgetMinor) {
      reasons.push(
        `estimated cost ${input.estimatedCostMinor} exceeds approved budget ${input.budgetMinor} (minor units)`,
      );
    }
  }
  return {
    providerId,
    allowed: reasons.length === 0,
    requiresProtocolTranslation,
    costBasis: input.costBasis,
    paidFallbackEnabled,
    reasons,
    providerCalled: false,
  };
}

export function assertOmniRouteSeoAdapter(
  input: OmniRouteAdapterInput,
): OmniRouteAdapterDecision {
  const decision = evaluateOmniRouteSeoAdapter(input);
  if (!decision.allowed) {
    throw new BudgetPolicyError(
      `OmniRoute SEO adapter blocked for ${decision.providerId}: ${decision.reasons.join("; ")}`,
      decision.costBasis === "unknown" ? "UNKNOWN_COST_BLOCKED" : "BUDGET_EXCEEDED",
      { providerId: decision.providerId, reasons: decision.reasons },
    );
  }
  return decision;
}

// ---------------------------------------------------------------------------
// Counts (derived from registries, never hardcoded)
// ---------------------------------------------------------------------------

export interface VenturesSeoCounts {
  cmsAdapters: number;
  cmsDisabledExperimental: number;
  cmsExportFallbacks: number;
  cmsLivePublishingEnabled: number;
  readinessChecks: number;
  searchDataProviders: number;
  searchIntents: number;
  publishingStates: number;
  altoRankAdapterEnabled: 0;
  aiVisibilityActivated: 0;
}

export function venturesSeoCounts(): VenturesSeoCounts {
  return {
    cmsAdapters: CMS_ADAPTER_REGISTRY.length,
    cmsDisabledExperimental: CMS_ADAPTER_REGISTRY.filter(
      (adapter) => adapter.status === "disabled_experimental",
    ).length,
    cmsExportFallbacks: CMS_ADAPTER_REGISTRY.filter((adapter) => adapter.exportEnabled).length,
    cmsLivePublishingEnabled: CMS_ADAPTER_REGISTRY.filter(
      (adapter) => adapter.livePublishingEnabled,
    ).length,
    readinessChecks: WEBSITE_READINESS_CHECKS.length,
    searchDataProviders: SEARCH_DATA_PROVIDER_REGISTRY.length,
    searchIntents: SEARCH_INTENTS.length,
    publishingStates: PUBLISHING_STATES.length,
    altoRankAdapterEnabled: 0,
    aiVisibilityActivated: 0,
  };
}
