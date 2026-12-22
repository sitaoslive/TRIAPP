/**
 * Revenue distribution automation — sandbox, enhance-only over growth
 * compliance/suppression, revenue-engine lifecycle, autonomous-os identity
 * and commerce checkout. Nothing here publishes, sends outbound, spends,
 * enrolls the owner, or enables live payments. Revenue counts only when
 * verified settled; projections are illustrative, never forecasts.
 * Language lock: EN = USA + Canada; ES = Mexico + Colombia + US Hispanic.
 * Never cross-send funnel/checkout/delivery/support language.
 */
import { normalizeContactKey, SuppressionList } from "./compliance.js";

export type DistributionLanguage = "en" | "es";
export const LANGUAGE_MARKETS: Record<DistributionLanguage, string[]> = {
  en: ["US", "CA"],
  es: ["MX", "CO", "US-HISPANIC"],
};
export const PROFIT_OBJECTIVE = {
  monthlyProfitUsd: 500_000,
  assumedMargin: 0.65,
  illustrativeGrossUsd: Math.round(500_000 / 0.65),
  honesty: "Objective + arithmetic scenario only; verified revenue USD 0, not a forecast or spend permission.",
} as const;

/* ---------------- Affiliate program registry ---------------- */
export type AffiliateStatus =
  | "active_verified" | "pending_owner_confirm" | "pending_owner_registration" | "research_only";
export interface AffiliateProgram {
  id: string; name: string; commission: string; recurring: boolean;
  cookieDays: number | null; payoutThresholdUsd: number | null;
  languages: DistributionLanguage[]; status: AffiliateStatus;
  ownerBlocker: string | null; disclosure: Record<DistributionLanguage, string>;
  linkRef: string; // reference only — never embed owner tokens in code
}
const DISC = {
  en: "Disclosure: this contains an affiliate link. We may earn a commission at no extra cost to you.",
  es: "Divulgación: este contenido contiene un enlace de afiliado. Podemos ganar una comisión sin costo extra para ti.",
};
export const AFFILIATE_PROGRAMS: AffiliateProgram[] = [
  { id: "highlevel", name: "HighLevel", commission: "40% recurring lifetime + 5% second tier",
    recurring: true, cookieDays: 90, payoutThresholdUsd: 50, languages: ["en", "es"],
    status: "active_verified", ownerBlocker: null, disclosure: DISC, linkRef: "owner-docs:highlevel-affiliate" },
  { id: "systeme", name: "systeme.io", commission: "60% recurring lifetime",
    recurring: true, cookieDays: 365, payoutThresholdUsd: 30, languages: ["en", "es"],
    status: "pending_owner_confirm", ownerBlocker: "Owner must confirm activation click; never enroll in owner name.",
    disclosure: DISC, linkRef: "owner-docs:systeme-affiliate" },
  { id: "hotmart", name: "Hotmart", commission: "per-product (ES marketplace)",
    recurring: false, cookieDays: null, payoutThresholdUsd: null, languages: ["es"],
    status: "pending_owner_registration", ownerBlocker: "Owner mobile/registration + KYC/tax are owner-only.",
    disclosure: DISC, linkRef: "owner-docs:hotmart-affiliate" },
  { id: "beehiiv", name: "beehiiv", commission: "50%→60% by tier, 12 months",
    recurring: true, cookieDays: 60, payoutThresholdUsd: 10, languages: ["en"],
    status: "pending_owner_registration", ownerBlocker: "Owner phone verification pending.",
    disclosure: DISC, linkRef: "owner-docs:beehiiv-affiliate" },
];
export interface AffiliatePayoutGateInput {
  programId: string; settledMinor: number; refundedMinor: number;
  evidenceKind: "verified_settled" | "reported" | "simulated" | "test_mode";
  disclosurePresent: boolean; language: DistributionLanguage;
}
export function evaluateAffiliateRevenue(input: AffiliatePayoutGateInput) {
  const program = AFFILIATE_PROGRAMS.find((p) => p.id === input.programId);
  const reasons: string[] = [];
  if (!program) reasons.push("unknown_program");
  if (program && program.status !== "active_verified") reasons.push(`program_not_active:${program.status}`);
  if (program && !program.languages.includes(input.language)) reasons.push("language_market_mismatch");
  if (!input.disclosurePresent) reasons.push("disclosure_missing");
  if (input.evidenceKind !== "verified_settled") reasons.push("revenue_only_verified_settled");
  const netMinor = Math.max(0, input.settledMinor - input.refundedMinor);
  const countable = reasons.length === 0;
  return { countable, countableMinor: countable ? netMinor : 0, reasons,
    disclosure: DISC[input.language],
    honesty: "Reported/simulated/test affiliate amounts never count as revenue." };
}

/* ---------------- Creator (micro-influencer) tiers ---------------- */
export type CreatorTier = "nano_micro_10_30k" | "micro_30_100k" | "out_of_band";
export function creatorTier(followers: number): CreatorTier {
  if (followers >= 10_000 && followers < 30_000) return "nano_micro_10_30k";
  if (followers >= 30_000 && followers <= 100_000) return "micro_30_100k";
  return "out_of_band";
}
export interface CreatorCandidate {
  handle: string; followers: number; engagementRate: number; // 0..1
  language: DistributionLanguage; country: string; nicheFit: number; // 0..100
  fakeEngagementSuspected: boolean;
}
export function scoreCreator(c: CreatorCandidate) {
  const tier = creatorTier(c.followers);
  const marketOk = LANGUAGE_MARKETS[c.language].includes(c.country);
  const score = Math.round(Math.min(100,
    c.nicheFit * 0.5 + Math.min(30, c.engagementRate * 600) + (tier === "micro_30_100k" ? 20 : tier === "nano_micro_10_30k" ? 14 : 0)));
  const eligible = tier !== "out_of_band" && marketOk && !c.fakeEngagementSuspected && score >= 60;
  return { tier, score, eligible, marketOk,
    commission: { digitalPct: 50, studioReferralPctRange: [15, 20] as const,
      paidOnlyOn: "cleared_non_refunded_sale", holdDays: [14, 30] as const },
    keyword: c.language === "es" ? `MAPA-${c.handle.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 12)}`
      : `START-${c.handle.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 12)}`,
    outreach: { mode: "permission_draft_only" as const, outboundEnabled: false,
      requiresExactBatchApproval: true, disclosureRequired: true },
    reasons: [!marketOk && "language_market_mismatch", c.fakeEngagementSuspected && "fake_engagement_suspected",
      tier === "out_of_band" && "outside_10k_100k_band", score < 60 && "score_below_60"].filter(Boolean) as string[] };
}
export function creatorCommissionMinor(saleMinor: number, kind: "digital" | "studio", studioPct = 15) {
  if (kind === "digital") return Math.round(saleMinor * 0.5);
  const pct = Math.min(20, Math.max(15, studioPct));
  return Math.round(saleMinor * pct / 100);
}

/* ---------------- Group distribution compliance ---------------- */
export interface GroupPostPlan {
  platform: "facebook" | "instagram"; language: DistributionLanguage; country: string;
  adminPermission: boolean; groupRulesAllowPromo: boolean; valueFirstContent: boolean;
  identicalCrossPosts: number; affiliateDisclosure: boolean; hasAffiliateLink: boolean;
}
export function evaluateGroupDistribution(p: GroupPostPlan) {
  const violations: string[] = [];
  if (!LANGUAGE_MARKETS[p.language].includes(p.country)) violations.push("language_market_mismatch");
  if (!p.adminPermission) violations.push("admin_permission_required");
  if (!p.groupRulesAllowPromo) violations.push("group_rules_forbid_promo");
  if (!p.valueFirstContent) violations.push("value_first_content_required");
  if (p.identicalCrossPosts > 1) violations.push("identical_cross_post_spam");
  if (p.hasAffiliateLink && !p.affiliateDisclosure) violations.push("affiliate_disclosure_required");
  return { allowed: violations.length === 0, violations, publishEnabled: false,
    requiresExactBatchApproval: true,
    honesty: "Plan evaluation only; nothing is posted by this module." };
}

/* ---------------- YouTube multi-channel registry ---------------- */
export interface YouTubeChannelPlan {
  id: string; language: DistributionLanguage; niche: string;
  subscribers: number; watchHours12mo: number; shortsViews90d: number;
  videosPerWeek: number; originalContent: boolean;
}
export const YOUTUBE_CADENCE_TARGET_PER_WEEK = 3;
export function evaluateYouTubeChannel(ch: YouTubeChannelPlan) {
  const partnerEligible = ch.subscribers >= 1000 &&
    (ch.watchHours12mo >= 4000 || ch.shortsViews90d >= 10_000_000);
  return { id: ch.id, partnerProgramEligible: partnerEligible,
    thresholds: { subscribers: 1000, watchHours12mo: 4000, shortsViews90d: 10_000_000 },
    cadence: { targetPerWeek: YOUTUBE_CADENCE_TARGET_PER_WEEK, planned: ch.videosPerWeek,
      meetsTarget: ch.videosPerWeek >= YOUTUBE_CADENCE_TARGET_PER_WEEK },
    reusedContentRisk: !ch.originalContent,
    monetizationCountsAsRevenueOnlyWhen: "verified_settled_payout",
    publishEnabled: false, requiresExactBatchApproval: true };
}
export const YOUTUBE_CHANNEL_PLANS: YouTubeChannelPlan[] = [
  { id: "trinity-en", language: "en", niche: "AI automation for SMBs (US/CA)",
    subscribers: 0, watchHours12mo: 0, shortsViews90d: 0, videosPerWeek: 3, originalContent: true },
  { id: "trinity-es", language: "es", niche: "Automatización IA (MX/CO/US Hispanic)",
    subscribers: 0, watchHours12mo: 0, shortsViews90d: 0, videosPerWeek: 3, originalContent: true },
];

/* ---------------- Language routing + DM lane ---------------- */
export const KEYWORD_ROUTES = [
  { keyword: "MAP", language: "en" as const, campaign: "map_batch1" },
  { keyword: "MAPA", language: "es" as const, campaign: "mapa_batch1" },
];
export function routeKeyword(text: string) {
  const tokens = text.toUpperCase().split(/[^A-ZÁÉÍÓÚÑ-]+/).filter(Boolean);
  for (const route of KEYWORD_ROUTES) {
    if (tokens.some((t) => t === route.keyword || t.startsWith(`${route.keyword}-`))) {
      return { matched: true, ...route, markets: LANGUAGE_MARKETS[route.language] };
    }
  }
  return { matched: false, keyword: null, language: null, campaign: null, markets: [] as string[] };
}
export type DmLaneState =
  | "awaiting_comment" | "public_reply_drafted" | "dm_drafted" | "awaiting_consent"
  | "consented_tagged" | "human_handoff" | "suppressed" | "window_closed_stop";
export interface DmLaneInput {
  state: DmLaneState; event: "keyword_comment" | "public_reply_approved" | "dm_approved"
    | "consent_form_submitted" | "opt_out" | "complaint" | "window_expired";
  initiatedByUser: boolean; suppressed: boolean; consentCheckbox: boolean;
}
export function advanceDmLane(input: DmLaneInput) {
  const stop = (state: DmLaneState, reason: string) =>
    ({ state, sendEnabled: false, requiresExactBatchApproval: true, reason });
  if (input.suppressed || input.event === "opt_out") return stop("suppressed", "suppression_honored");
  if (input.event === "complaint") return stop("human_handoff", "human_needed_automation_stops");
  if (input.event === "window_expired") return stop("window_closed_stop", "messaging_window_closed_no_force");
  if (!input.initiatedByUser) return stop(input.state, "reply_only_never_cold_dm");
  switch (`${input.state}:${input.event}`) {
    case "awaiting_comment:keyword_comment": return stop("public_reply_drafted", "rotate_variants_never_identical");
    case "public_reply_drafted:public_reply_approved": return stop("dm_drafted", "one_private_reply_per_comment");
    case "dm_drafted:dm_approved": return stop("awaiting_consent", "consent_landing_with_utm");
    case "awaiting_consent:consent_form_submitted":
      return input.consentCheckbox
        ? stop("consented_tagged", "tag_lead_magnet_pipeline_stage")
        : stop("awaiting_consent", "explicit_consent_checkbox_required");
    default: return stop(input.state, "invalid_transition_no_op");
  }
}

/* ---------------- Apify -> GHL import pipeline (sandbox) ---------------- */
export const APIFY_IMPORT_POLICY = {
  creditUsd: 80, creditExpires: "2026-12-28", targetCrm: "Alpha Vision — Guaranteed CRM",
  forbiddenCrm: "subgrowth", defaultTags: ["prospect-intel", "do-not-contact"],
  outreachFromImport: false,
  honesty: "Sandbox pipeline only; no Apify run, spend, or CRM write happens here.",
} as const;
export interface ProspectRecord {
  name: string; phone?: string | undefined; website?: string | undefined;
  city: string; country: string;
  language: DistributionLanguage; niche: string;
  rating?: number | undefined; reviews?: number | undefined;
  hasWebsite: boolean;
}
export function scoreProspect(r: ProspectRecord): number {
  let score = 0;
  if (!r.hasWebsite) score += 30;
  if ((r.rating ?? 5) < 4.2 && (r.reviews ?? 0) > 50) score += 25;
  if ((r.reviews ?? 0) > 200) score += 20;
  return Math.min(100, score);
}
export function planApifyImport(records: ProspectRecord[], suppressedKeys: string[] = []) {
  const suppression = new SuppressionList();
  for (const key of suppressedKeys) {
    suppression.add({ businessId: "alpha-vision", contactKey: key, channel: "all",
      reason: "opt_out", source: "import_suppression_check", recordedAt: "2026-12-22" });
  }
  const seen = new Set<string>();
  const accepted: Array<ProspectRecord & { score: number; tags: string[] }> = [];
  let duplicates = 0, suppressed = 0, invalid = 0;
  for (const r of records) {
    const marketOk = LANGUAGE_MARKETS[r.language].includes(r.country)
      || (r.country === "US" && r.language === "es"); // US Hispanic
    const legalSectorCo = r.country === "CO" && /legal|abogad|lex/i.test(r.niche);
    if (!r.name || !r.city || !marketOk || legalSectorCo) { invalid++; continue; }
    const keys = [r.phone, r.website, `${r.name}|${r.city}`].filter(Boolean)
      .map((k) => normalizeContactKey(String(k)));
    if (keys.some((k) => suppression.isSuppressed("alpha-vision", k, "email"))) { suppressed++; continue; }
    if (keys.some((k) => seen.has(k))) { duplicates++; continue; }
    keys.forEach((k) => seen.add(k));
    accepted.push({ ...r, score: scoreProspect(r),
      tags: ["apify-20261222", `niche:${r.niche}`, `city:${r.city}`, `country:${r.country}`,
        `lang:${r.language}`, ...APIFY_IMPORT_POLICY.defaultTags] });
  }
  return { accepted, counts: { accepted: accepted.length, duplicates, suppressed, invalid },
    targetCrm: APIFY_IMPORT_POLICY.targetCrm, doNotContactOnAll: true,
    workflowsTriggered: false, messagesSent: false,
    beforeAnyOutreach: ["lawful_basis_per_country", "suppression_check",
      "published_contact_channel_only", "owner_signoff_segment_and_exact_batch"] };
}

export function distributionStatus() {
  return {
    profitObjective: PROFIT_OBJECTIVE,
    languageMarkets: LANGUAGE_MARKETS,
    affiliatePrograms: AFFILIATE_PROGRAMS.map((p) => ({ id: p.id, status: p.status, ownerBlocker: p.ownerBlocker })),
    youtubeChannels: YOUTUBE_CHANNEL_PLANS.map(evaluateYouTubeChannel),
    keywordRoutes: KEYWORD_ROUTES,
    apifyImport: APIFY_IMPORT_POLICY,
    dmLane: { provider: "HighLevel", blotato: "deferred_by_owner", replyOnly: true, outboundEnabled: false },
    publishingEnabled: false, outboundEnabled: false, spendingEnabled: false,
    verifiedRevenueUsd: 0, liveVerifiedPct: 0, production: "NO-GO",
  };
}
