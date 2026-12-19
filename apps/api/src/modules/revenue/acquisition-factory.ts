import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { PrivateAssetService } from "../assets/asset-service.js";
import type { CommerceAndFinancialLedger } from "../commerce/commerce-ledger.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type QualificationTier = "A" | "B" | "C" | "DISQUALIFIED";

export type CommercialPipelineStage =
  | "Discovered"
  | "Qualified"
  | "Preview Approved"
  | "Contact Authorized"
  | "Contacted"
  | "Responded"
  | "Interested"
  | "Discovery Scheduled"
  | "Proposal Prepared"
  | "Proposal Sent"
  | "Negotiation"
  | "Payment Pending"
  | "Paid"
  | "Production"
  | "Quality Review"
  | "Delivered"
  | "Repeat Opportunity"
  | "Recurring Customer"
  | "Closed Lost"
  | "Suppressed";

export const CANONICAL_COMMERCIAL_STAGES: readonly CommercialPipelineStage[] = [
  "Discovered",
  "Qualified",
  "Preview Approved",
  "Contact Authorized",
  "Contacted",
  "Responded",
  "Interested",
  "Discovery Scheduled",
  "Proposal Prepared",
  "Proposal Sent",
  "Negotiation",
  "Payment Pending",
  "Paid",
  "Production",
  "Quality Review",
  "Delivered",
  "Repeat Opportunity",
  "Recurring Customer",
  "Closed Lost",
  "Suppressed",
];

export interface MarketProfile {
  readonly countryCode: "CO" | "US" | "GB" | "ES" | "EU";
  readonly marketName: string;
  readonly language: "es" | "en";
  readonly currency: "USD" | "COP" | "GBP" | "EUR";
  readonly timezone: string;
  readonly permittedContactChannels: readonly string[];
  readonly regulatoryFramework: string;
  readonly priorityCategories: readonly string[];
  readonly commercialRestrictions: readonly string[];
}

export const CONFIGURABLE_MARKET_PROFILES: readonly MarketProfile[] = [
  {
    countryCode: "CO",
    marketName: "Colombia",
    language: "es",
    currency: "USD",
    timezone: "America/Bogota",
    permittedContactChannels: ["email_b2b", "whatsapp_authorized", "inbound_form", "referral"],
    regulatoryFramework: "Ley 1581 de 2012 (Habeas Data)",
    priorityCategories: ["beauty", "restaurants", "real_estate", "fashion", "hospitality"],
    commercialRestrictions: ["explicit_opt_in_for_whatsapp", "no_unsolicited_mass_blast"],
  },
  {
    countryCode: "US",
    marketName: "United States",
    language: "en",
    currency: "USD",
    timezone: "America/New_York",
    permittedContactChannels: ["email_b2b", "inbound_form", "referral", "youtube_lead"],
    regulatoryFramework: "CAN-SPAM & CCPA",
    priorityCategories: ["cpg", "beauty", "ecommerce", "fitness", "luxury", "real_estate"],
    commercialRestrictions: ["physical_address_and_opt_out_required", "no_sms_without_tcpa_consent"],
  },
  {
    countryCode: "GB",
    marketName: "United Kingdom",
    language: "en",
    currency: "GBP",
    timezone: "Europe/London",
    permittedContactChannels: ["email_b2b_corporate", "inbound_form", "referral"],
    regulatoryFramework: "UK GDPR & PECR",
    priorityCategories: ["luxury", "hospitality", "interior_design", "jewelry", "fashion"],
    commercialRestrictions: ["corporate_subscribers_only", "immediate_opt_out_honoring"],
  },
  {
    countryCode: "ES",
    marketName: "Spain",
    language: "es",
    currency: "EUR",
    timezone: "Europe/Madrid",
    permittedContactChannels: ["inbound_form", "referral", "authorized_b2b_inquiry"],
    regulatoryFramework: "EU GDPR & LSSI-CE",
    priorityCategories: ["hospitality", "fashion", "beauty", "gastronomy", "real_estate"],
    commercialRestrictions: ["prior_consent_or_existing_relationship_required"],
  },
  {
    countryCode: "EU",
    marketName: "European Markets",
    language: "en",
    currency: "EUR",
    timezone: "Europe/Berlin",
    permittedContactChannels: ["inbound_form", "referral", "authorized_b2b_inquiry"],
    regulatoryFramework: "EU GDPR & ePrivacy",
    priorityCategories: ["ecommerce", "home_furnishings", "art_and_design", "manufacturers"],
    commercialRestrictions: ["strict_data_minimization", "documented_lawful_basis_required"],
  },
];

const SENSITIVE_CATEGORIES = new Set(["real_estate", "beauty", "food", "fitness", "health", "cosmetics"]);

export type ResponseClassification =
  | "interested"
  | "requests_info"
  | "requests_pricing"
  | "wants_meeting"
  | "requests_changes"
  | "not_interested"
  | "existing_agency"
  | "objection"
  | "invalid_recipient"
  | "complaint"
  | "opt_out"
  | "uncertain";

export interface ProspectScoreInputs {
  verifiedNeed: number; // 0..100 (weight 25%)
  serviceFit: number; // 0..100 (weight 20%)
  buyingSignals: number; // 0..100 (weight 15%)
  expectedMargin: number; // 0..100 (weight 15%)
  deliverability: number; // 0..100 (weight 10%)
  repeatPotential: number; // 0..100 (weight 10%)
  productionFeasibility: number; // 0..100 (weight 5%)
  hardDisqualifier?: string;
}

export interface CreativeRubricInputs {
  brandFidelity: number; // 0..100 (20%)
  productFidelity: number; // 0..100 (20%)
  visualCraftsmanship: number; // 0..100 (20%)
  commercialRelevance: number; // 0..100 (15%)
  originality: number; // 0..100 (10%)
  technicalIntegrity: number; // 0..100 (10%)
  accessibility: number; // 0..100 (5%)
  hardFailureReason?: string;
}

/**
 * Normalize raw URL/domain into a canonical deduplication key (Section 11).
 */
export function normalizeCanonicalDomain(rawDomain: string): string {
  const cleaned = rawDomain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]!
    .split("?")[0]!
    .trim();
  if (!cleaned || !cleaned.includes(".")) {
    throw new ValidationError(`Invalid canonical business domain: "${rawDomain}"`);
  }
  return cleaned;
}

/**
 * Autonomous Client Acquisition, Creative Sales & Recurring Revenue Factory (Sections 04–70).
 * Reuses canonical WorkspaceService, PrivateAssetService, CommerceAndFinancialLedger, and EventOutboxService.
 * Zero duplication. Zero fabricated revenue. Baseline is $0 until payments are independently verified.
 */
export class ClientAcquisitionFactory {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly assets: PrivateAssetService;
  private readonly commerce: CommerceAndFinancialLedger;
  private readonly outbox: EventOutboxService;

  public constructor(deps: {
    db: DatabaseClient;
    workspaces: WorkspaceService;
    assets: PrivateAssetService;
    commerce: CommerceAndFinancialLedger;
    outbox: EventOutboxService;
  }) {
    this.db = deps.db;
    this.workspaces = deps.workspaces;
    this.assets = deps.assets;
    this.commerce = deps.commerce;
    this.outbox = deps.outbox;
  }

  /**
   * Section 11: Business Identity Resolution & Domain Deduplication.
   */
  public async upsertProspectBusiness(params: {
    workspaceId: string;
    actorUserId: string;
    businessName: string;
    domain: string;
    country?: string;
    marketCategory: string;
    contactChannel?: string;
    sourceProvenance: string;
    now?: Date;
  }): Promise<{ id: string; canonicalDomain: string; deduplicated: boolean }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const canonicalDomain = normalizeCanonicalDomain(params.domain);
    const existing = await this.db.query<{ id: string }>(
      "SELECT id FROM prospect_businesses WHERE workspace_id = $1 AND canonical_domain = $2",
      [params.workspaceId, canonicalDomain],
    );
    const nowIso = (params.now ?? new Date()).toISOString();
    if (existing.rows[0]) {
      await this.db.query(
        `UPDATE prospect_businesses
         SET business_name = $1, market_category = $2, contact_channel = COALESCE($3, contact_channel), updated_at = $4
         WHERE id = $5`,
        [
          params.businessName.trim(),
          params.marketCategory.trim(),
          params.contactChannel?.trim() ?? null,
          nowIso,
          existing.rows[0].id,
        ],
      );
      return { id: existing.rows[0].id, canonicalDomain, deduplicated: true };
    }

    const id = randomUUID();
    await this.db.query(
      `INSERT INTO prospect_businesses
        (id, workspace_id, business_name, canonical_domain, country, market_category,
         contact_channel, source_provenance, qualification_score, qualification_tier,
         score_breakdown_json, suppressed, stage, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, 'C', '{}', FALSE, 'Discovered', $9, $10)`,
      [
        id,
        params.workspaceId,
        params.businessName.trim(),
        canonicalDomain,
        (params.country ?? "CO").trim().toUpperCase(),
        params.marketCategory.trim(),
        params.contactChannel?.trim() ?? null,
        params.sourceProvenance.trim(),
        nowIso,
        nowIso,
      ],
    );
    await this.outbox.enqueue({
      workspaceId: params.workspaceId,
      eventType: "prospect.discovered",
      payload: { prospectId: id, canonicalDomain, marketCategory: params.marketCategory },
    });
    return { id, canonicalDomain, deduplicated: false };
  }

  /**
   * Sections 13–14: Explainable 7-Weight Prospect Scoring + Mandatory Hard Disqualifiers.
   * A high numerical score can NEVER override a hard policy disqualifier.
   */
  public async scoreAndQualifyProspect(params: {
    workspaceId: string;
    actorUserId: string;
    prospectId: string;
    scores: ProspectScoreInputs;
    now?: Date;
  }): Promise<{
    prospectId: string;
    score: number;
    tier: QualificationTier;
    disqualifierReason: string | null;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const existing = await this.db.query<{ id: string; suppressed: boolean | number }>(
      "SELECT id, suppressed FROM prospect_businesses WHERE id = $1 AND workspace_id = $2",
      [params.prospectId, params.workspaceId],
    );
    const row = existing.rows[0];
    if (!row) {
      throw new NotFoundError(`Prospect ${params.prospectId} not found in workspace`);
    }

    const s = params.scores;
    const weightedScore = Math.round(
      s.verifiedNeed * 0.25 +
        s.serviceFit * 0.2 +
        s.buyingSignals * 0.15 +
        s.expectedMargin * 0.15 +
        s.deliverability * 0.1 +
        s.repeatPotential * 0.1 +
        s.productionFeasibility * 0.05,
    );
    const clampedScore = Math.max(0, Math.min(100, weightedScore));

    const isSuppressed = Boolean(row.suppressed);
    const hardReason = isSuppressed
      ? "Prospect is suppressed / opted out"
      : s.hardDisqualifier?.trim() || null;

    let tier: QualificationTier;
    if (hardReason) {
      tier = "DISQUALIFIED";
    } else if (clampedScore >= 78) {
      tier = "A";
    } else if (clampedScore >= 55) {
      tier = "B";
    } else {
      tier = "C";
    }

    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `UPDATE prospect_businesses
       SET qualification_score = $1, qualification_tier = $2, disqualifier_reason = $3,
           score_breakdown_json = $4, stage = $5, updated_at = $6
       WHERE id = $7 AND workspace_id = $8`,
      [
        clampedScore,
        tier,
        hardReason,
        JSON.stringify(s),
        tier === "DISQUALIFIED" ? "Suppressed" : "Qualified",
        nowIso,
        params.prospectId,
        params.workspaceId,
      ],
    );

    await this.outbox.enqueue({
      workspaceId: params.workspaceId,
      eventType: tier === "DISQUALIFIED" ? "prospect.disqualified" : "prospect.qualified",
      payload: { prospectId: params.prospectId, score: clampedScore, tier, hardReason },
    });

    return {
      prospectId: params.prospectId,
      score: clampedScore,
      tier,
      disqualifierReason: hardReason,
    };
  }

  /**
   * Sections 15, 17, 18 & 25: Cost-First Business Case + Controlled Private Creative Preview + SENTINEL 90/100 Rubric.
   * Strictly blocks Tier B/C/DISQUALIFIED prospects and enforces mandatory hard failures.
   */
  public async generateCreativePreview(params: {
    workspaceId: string;
    actorUserId: string;
    prospectId: string;
    previewType: "product_hero" | "visual_campaign" | "storyboard" | "brand_diagnosis";
    estimatedCostCents: number;
    estimatedSaleContributionCents: number;
    conservativeSaleProbability: number; // 0..1
    rubric: CreativeRubricInputs;
    conceptSummary: string;
    now?: Date;
  }): Promise<{
    previewId: string;
    expectedContributionCents: number;
    sentinelScore: number;
    sentinelCertified: boolean;
    hardFailureReason: string | null;
    privateAssetId: string | null;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const prospectRes = await this.db.query<{
      id: string;
      business_name: string;
      qualification_tier: QualificationTier;
      suppressed: boolean | number;
    }>(
      "SELECT id, business_name, qualification_tier, suppressed FROM prospect_businesses WHERE id = $1 AND workspace_id = $2",
      [params.prospectId, params.workspaceId],
    );
    const prospect = prospectRes.rows[0];
    if (!prospect) {
      throw new NotFoundError(`Prospect ${params.prospectId} not found`);
    }
    if (Boolean(prospect.suppressed) || prospect.qualification_tier !== "A") {
      throw new PolicyBlockedError(
        `Creative preview blocked: prospect "${prospect.business_name}" is tier "${prospect.qualification_tier}" (only unsuppressed Tier A prospects qualify for previews)`,
        "APPROVAL_REQUIRED",
        403,
      );
    }

    const expectedContributionCents = Math.round(
      params.conservativeSaleProbability * params.estimatedSaleContributionCents -
        params.estimatedCostCents,
    );
    if (expectedContributionCents <= 0) {
      throw new PolicyBlockedError(
        `Creative preview blocked by cost-first economics: negative expected acquisition contribution (${expectedContributionCents}¢)`,
        "APPROVAL_REQUIRED",
        403,
      );
    }

    const r = params.rubric;
    const sentinelScore = Math.round(
      r.brandFidelity * 0.2 +
        r.productFidelity * 0.2 +
        r.visualCraftsmanship * 0.2 +
        r.commercialRelevance * 0.15 +
        r.originality * 0.1 +
        r.technicalIntegrity * 0.1 +
        r.accessibility * 0.05,
    );
    const hardFailureReason = r.hardFailureReason?.trim() || null;
    const sentinelCertified = !hardFailureReason && sentinelScore >= 90;

    let privateAssetId: string | null = null;
    if (sentinelCertified) {
      const html = [
        `<!doctype html><html><body style="background:#000;color:#F4F3EF;font-family:Inter,sans-serif">`,
        `<p style="color:#FF6A00;font-size:12px">SPECULATIVE PRIVATE CONCEPT — NOT FOR PUBLIC RELEASE WITHOUT AUTHORIZATION</p>`,
        `<h1>${prospect.business_name} — ${params.previewType}</h1>`,
        `<p>${params.conceptSummary}</p>`,
        `</body></html>`,
      ].join("");
      const asset = await this.assets.registerAsset({
        workspaceId: params.workspaceId,
        actorUserId: params.actorUserId,
        assetType: "document",
        filename: `preview-${params.prospectId.slice(0, 8)}-${params.previewType}.html`,
        mimeType: "text/html",
        content: html,
        metadata: {
          prospectId: params.prospectId,
          speculativeConcept: true,
          sentinelScore,
          publicReleaseAuthorized: false,
        },
      });
      privateAssetId = asset.id;
    }

    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO creative_previews
        (id, workspace_id, prospect_id, preview_type, estimated_cost_cents,
         expected_contribution_cents, sentinel_score, sentinel_certified,
         hard_failure_reason, private_asset_id, public_release_authorized, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, FALSE, $11)`,
      [
        id,
        params.workspaceId,
        params.prospectId,
        params.previewType,
        params.estimatedCostCents,
        expectedContributionCents,
        sentinelScore,
        sentinelCertified,
        hardFailureReason,
        privateAssetId,
        nowIso,
      ],
    );

    if (sentinelCertified) {
      await this.db.query(
        "UPDATE prospect_businesses SET stage = 'Preview Approved', updated_at = $1 WHERE id = $2",
        [nowIso, params.prospectId],
      );
      await this.outbox.enqueue({
        workspaceId: params.workspaceId,
        eventType: "preview.certified",
        payload: { previewId: id, prospectId: params.prospectId, sentinelScore, privateAssetId },
      });
    }

    return {
      previewId: id,
      expectedContributionCents,
      sentinelScore,
      sentinelCertified,
      hardFailureReason,
      privateAssetId,
    };
  }

  /**
   * Sections 31–32: Response Classification & Immediate Opt-Out Suppression.
   */
  public async classifyProspectResponse(params: {
    workspaceId: string;
    actorUserId: string;
    prospectId: string;
    messageText: string;
    now?: Date;
  }): Promise<{
    prospectId: string;
    classification: ResponseClassification;
    suppressed: boolean;
    recommendedNextAction: string;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const lower = params.messageText.trim().toLowerCase();
    let classification: ResponseClassification = "uncertain";
    if (/\b(unsubscribe|opt out|opt-out|stop contacting|remove me|no me escriban|dar de baja)\b/.test(lower)) {
      classification = "opt_out";
    } else if (/\b(spam|report|complaint|denuncia)\b/.test(lower)) {
      classification = "complaint";
    } else if (/\b(call|meeting|reunion|reunión|schedule|agenda)\b/.test(lower)) {
      classification = "wants_meeting";
    } else if (/\b(price|pricing|cost|precio|cuanto cuesta|cuánto cuesta)\b/.test(lower)) {
      classification = "requests_pricing";
    } else if (/\b(interested|love it|great|me interesa|excelente)\b/.test(lower)) {
      classification = "interested";
    } else if (/\b(not interested|no gracias|no thanks)\b/.test(lower)) {
      classification = "not_interested";
    }

    const suppressed = classification === "opt_out" || classification === "complaint";
    const nowIso = (params.now ?? new Date()).toISOString();
    const nextStage = suppressed
      ? "Suppressed"
      : classification === "wants_meeting"
        ? "Discovery Scheduled"
        : classification === "interested" || classification === "requests_pricing"
          ? "Interested"
          : "Responded";

    await this.db.query(
      `UPDATE prospect_businesses
       SET suppressed = CASE WHEN $1 THEN TRUE ELSE suppressed END,
           qualification_tier = CASE WHEN $1 THEN 'DISQUALIFIED' ELSE qualification_tier END,
           stage = $2,
           updated_at = $3
       WHERE id = $4 AND workspace_id = $5`,
      [suppressed, nextStage, nowIso, params.prospectId, params.workspaceId],
    );

    await this.outbox.enqueue({
      workspaceId: params.workspaceId,
      eventType: suppressed ? "prospect.opted_out" : "prospect.responded",
      payload: { prospectId: params.prospectId, classification, suppressed },
    });

    const recommendedNextAction = suppressed
      ? "Halt all commercial contact immediately (suppressed)"
      : classification === "wants_meeting"
        ? "Prepare discovery-call briefing and booking confirmation"
        : classification === "requests_pricing"
          ? "Prepare verified offer proposal (draft awaiting owner approval)"
          : "Review reply and determine owner-approved next step";

    return { prospectId: params.prospectId, classification, suppressed, recommendedNextAction };
  }

  /**
   * Sections 42–43: Recurring Revenue Subscription Activation (no automatic price hikes).
   */
  public async activateSubscription(params: {
    workspaceId: string;
    actorUserId: string;
    customerName: string;
    offerCode: string;
    monthlyPriceCents: number;
    contractedDeliverablesPerPeriod: number;
    directCostCents: number;
    now?: Date;
  }): Promise<{ subscriptionId: string; monthlyContributionCents: number; status: "active" }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO recurring_subscriptions
        (id, workspace_id, customer_name, offer_code, monthly_price_cents,
         contracted_deliverables_per_period, delivered_this_period, direct_cost_cents,
         status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 0, $7, 'active', $8, $9)`,
      [
        id,
        params.workspaceId,
        params.customerName.trim(),
        params.offerCode.trim().toUpperCase(),
        params.monthlyPriceCents,
        params.contractedDeliverablesPerPeriod,
        params.directCostCents,
        nowIso,
        nowIso,
      ],
    );
    await this.outbox.enqueue({
      workspaceId: params.workspaceId,
      eventType: "subscription.activated",
      payload: { subscriptionId: id, offerCode: params.offerCode, monthlyPriceCents: params.monthlyPriceCents },
    });
    return {
      subscriptionId: id,
      monthlyContributionCents: params.monthlyPriceCents - params.directCostCents,
      status: "active",
    };
  }

  /**
   * Section 44: Referral Intelligence (never contacts referred third party without verified eligibility).
   */
  public async recordReferral(params: {
    workspaceId: string;
    actorUserId: string;
    referringCustomer: string;
    referredBusiness: string;
    communicationEligible: boolean;
    now?: Date;
  }): Promise<{ referralId: string; outreachPermitted: boolean }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO customer_referrals
        (id, workspace_id, referring_customer, referred_business, communication_eligible, verified_revenue_cents, created_at)
       VALUES ($1, $2, $3, $4, $5, 0, $6)`,
      [
        id,
        params.workspaceId,
        params.referringCustomer.trim(),
        params.referredBusiness.trim(),
        params.communicationEligible,
        nowIso,
      ],
    );
    return { referralId: id, outreachPermitted: params.communicationEligible };
  }

  /**
   * Sections 50–51: Unit Economics & Customer Acquisition Cost (CAC).
   * Explicitly returns cacCents: null ("undefined_zero_paying_customers") when 0 paying customers exist!
   */
  public async computeUnitEconomics(workspaceId: string, actorUserId: string) {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const [pnl, previewCostRes, paidOrdersRes, subsRes] = await Promise.all([
      this.commerce.computeVerifiedProfitLoss(workspaceId),
      this.db.query<{ total_cents: number | string | null }>(
        "SELECT sum(estimated_cost_cents) AS total_cents FROM creative_previews WHERE workspace_id = $1",
        [workspaceId],
      ),
      this.db.query<{ cnt: number | string }>(
        "SELECT count(*) AS cnt FROM orders WHERE workspace_id = $1 AND status IN ('payment_verified', 'fulfilled')",
        [workspaceId],
      ),
      this.db.query<{ mrr: number | string | null; cnt: number | string }>(
        "SELECT sum(monthly_price_cents) AS mrr, count(*) AS cnt FROM recurring_subscriptions WHERE workspace_id = $1 AND status = 'active'",
        [workspaceId],
      ),
    ]);

    const totalAcquisitionCostCents = Number(previewCostRes.rows[0]?.total_cents ?? 0);
    const payingCustomersCount = Number(paidOrdersRes.rows[0]?.cnt ?? 0);
    const cacCents =
      payingCustomersCount > 0
        ? Math.round(totalAcquisitionCostCents / payingCustomersCount)
        : null;

    return {
      verifiedCollectedRevenueCents: pnl.collectedRevenueCents,
      verifiedNetProfitCents: pnl.netProfitCents,
      totalAcquisitionCostCents,
      payingCustomersCount,
      cacCents,
      cacStatus:
        payingCustomersCount > 0 ? "calculated" : "undefined_zero_paying_customers",
      activeSubscriptionsCount: Number(subsRes.rows[0]?.cnt ?? 0),
      activeMrrCents: Number(subsRes.rows[0]?.mrr ?? 0),
    };
  }

  public async getAcquisitionDashboard(workspaceId: string, actorUserId: string) {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const [prospectsRes, previewsRes, referralsRes, unitEconomics] = await Promise.all([
      this.db.query<{ qualification_tier: string; suppressed: boolean | number }>(
        "SELECT qualification_tier, suppressed FROM prospect_businesses WHERE workspace_id = $1",
        [workspaceId],
      ),
      this.db.query<{ sentinel_certified: boolean | number }>(
        "SELECT sentinel_certified FROM creative_previews WHERE workspace_id = $1",
        [workspaceId],
      ),
      this.db.query<{ cnt: number | string }>(
        "SELECT count(*) AS cnt FROM customer_referrals WHERE workspace_id = $1",
        [workspaceId],
      ),
      this.computeUnitEconomics(workspaceId, actorUserId),
    ]);

    return {
      totalProspects: prospectsRes.rows.length,
      tierAProspects: prospectsRes.rows.filter((r) => r.qualification_tier === "A" && !r.suppressed).length,
      suppressedProspects: prospectsRes.rows.filter((r) => Boolean(r.suppressed)).length,
      certifiedPreviews: previewsRes.rows.filter((r) => Boolean(r.sentinel_certified)).length,
      totalReferrals: Number(referralsRes.rows[0]?.cnt ?? 0),
      unitEconomics,
    };
  }

  /**
   * Sections 35–36: Deterministic Offer Recommendation & Margin-Floor Pricing Controls.
   * Never recommends the most expensive offer blindly; strictly blocks quotes below minimum margin floor.
   */
  public async recommendOfferAndPrice(params: {
    workspaceId: string;
    actorUserId: string;
    needType: "single_video" | "product_launch" | "recurring_content" | "ai_automation" | "brand_relaunch";
    basePriceCents: number;
    requestedDiscountCents: number;
    directAiCostCents: number;
    allocatedLaborCents: number;
    paymentFeeBps?: number;
    minimumMarginBps?: number;
  }): Promise<{
    recommendedOfferCode: string;
    netPriceCents: number;
    paymentFeeCents: number;
    contributionProfitCents: number;
    contributionMarginBps: number;
    approvedWithinFloor: true;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const needToOffer: Record<typeof params.needType, string> = {
      single_video: "WOW_REEL",
      product_launch: "CAMPAIGN_PACK",
      recurring_content: "CONTENT_ENGINE",
      ai_automation: "AI_AGENT",
      brand_relaunch: "BRAND_LAUNCH",
    };
    const netPriceCents = params.basePriceCents - params.requestedDiscountCents;
    if (netPriceCents <= 0) {
      throw new ValidationError("Net price after discount must be positive");
    }
    const feeBps = params.paymentFeeBps ?? 290;
    const minMarginBps = params.minimumMarginBps ?? 5000;
    const paymentFeeCents = Math.round((netPriceCents * feeBps) / 10000);
    const contributionProfitCents =
      netPriceCents - paymentFeeCents - params.directAiCostCents - params.allocatedLaborCents;
    const contributionMarginBps = Math.round((contributionProfitCents / netPriceCents) * 10000);

    if (contributionMarginBps < minMarginBps) {
      throw new PolicyBlockedError(
        `Quote rejected: contribution margin (${contributionMarginBps} bps) falls below authorized financial floor (${minMarginBps} bps)`,
        "APPROVAL_REQUIRED",
        403,
      );
    }

    return {
      recommendedOfferCode: needToOffer[params.needType],
      netPriceCents,
      paymentFeeCents,
      contributionProfitCents,
      contributionMarginBps,
      approvedWithinFloor: true,
    };
  }

  /**
   * Section 41: Scoped Revision Intelligence (scene-level regeneration vs out-of-scope quote).
   */
  public evaluateRevisionRequest(params: {
    contractedRevisionsIncluded: number;
    revisionsAlreadyUsed: number;
    affectedSceneIds: string[];
    estimatedSceneCostCents: number;
    quoteRatePerExtraSceneCents?: number;
  }): {
    decision: "in_scope_scene_regen" | "out_of_scope_quote_required";
    regenerateFullVideo: false;
    affectedSceneIds: string[];
    estimatedDirectCostCents: number;
    quotedAdditionalPriceCents: number;
  } {
    if (params.affectedSceneIds.length === 0) {
      throw new ValidationError("At least one affectedSceneId is required");
    }
    const inScope = params.revisionsAlreadyUsed < params.contractedRevisionsIncluded;
    const totalDirectCost = params.affectedSceneIds.length * params.estimatedSceneCostCents;
    const quoteRate = params.quoteRatePerExtraSceneCents ?? 15000;
    return {
      decision: inScope ? "in_scope_scene_regen" : "out_of_scope_quote_required",
      regenerateFullVideo: false,
      affectedSceneIds: params.affectedSceneIds,
      estimatedDirectCostCents: totalDirectCost,
      quotedAdditionalPriceCents: inScope ? 0 : params.affectedSceneIds.length * quoteRate,
    };
  }

  /**
   * Section 41 & 57: Durably persist a revision evaluation into triapp.revision_requests.
   */
  public async recordRevisionEvaluation(params: {
    workspaceId: string;
    actorUserId: string;
    orderId?: string;
    contractedRevisionsIncluded: number;
    revisionsAlreadyUsed: number;
    affectedSceneIds: string[];
    estimatedSceneCostCents: number;
    quoteRatePerExtraSceneCents?: number;
    now?: Date;
  }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const evaluation = this.evaluateRevisionRequest({
      contractedRevisionsIncluded: params.contractedRevisionsIncluded,
      revisionsAlreadyUsed: params.revisionsAlreadyUsed,
      affectedSceneIds: params.affectedSceneIds,
      estimatedSceneCostCents: params.estimatedSceneCostCents,
      ...(params.quoteRatePerExtraSceneCents !== undefined
        ? { quoteRatePerExtraSceneCents: params.quoteRatePerExtraSceneCents }
        : {}),
    });
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO revision_requests
        (id, workspace_id, order_id, affected_scenes_json, decision,
         estimated_direct_cost_cents, quoted_additional_price_cents, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        params.workspaceId,
        params.orderId ?? null,
        JSON.stringify(evaluation.affectedSceneIds),
        evaluation.decision,
        evaluation.estimatedDirectCostCents,
        evaluation.quotedAdditionalPriceCents,
        nowIso,
      ],
    );
    return { revisionRequestId: id, ...evaluation, recordedAtUtc: nowIso };
  }

  /**
   * Section 08: Configurable Geographical & Market Segmentation Profiles.
   */
  public listMarketProfiles(): readonly MarketProfile[] {
    return CONFIGURABLE_MARKET_PROFILES;
  }

  /**
   * Sections 58–59: List workspace prospects for TRI Revenue Command Center.
   */
  public async listProspects(
    workspaceId: string,
    actorUserId: string,
    filters?: { tier?: QualificationTier; stage?: string; includeSuppressed?: boolean },
  ) {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const res = await this.db.query<{
      id: string;
      business_name: string;
      canonical_domain: string;
      country: string;
      market_category: string;
      contact_channel: string | null;
      source_provenance: string;
      qualification_score: number;
      qualification_tier: string;
      suppressed: boolean | number;
      stage: string;
      updated_at: string;
    }>(
      `SELECT id, business_name, canonical_domain, country, market_category, contact_channel,
              source_provenance, qualification_score, qualification_tier, suppressed, stage, updated_at
       FROM prospect_businesses
       WHERE workspace_id = $1
       ORDER BY qualification_score DESC, updated_at DESC`,
      [workspaceId],
    );

    return res.rows
      .filter((r) => {
        if (filters?.tier && r.qualification_tier !== filters.tier) return false;
        if (filters?.stage && r.stage !== filters.stage) return false;
        if (filters?.includeSuppressed === false && Boolean(r.suppressed)) return false;
        return true;
      })
      .map((r) => ({
        id: r.id,
        businessName: r.business_name,
        canonicalDomain: r.canonical_domain,
        country: r.country,
        marketCategory: r.market_category,
        contactChannel: r.contact_channel,
        sourceProvenance: r.source_provenance,
        qualificationScore: Number(r.qualification_score),
        qualificationTier: r.qualification_tier as QualificationTier,
        suppressed: Boolean(r.suppressed),
        stage: r.stage,
        updatedAt: r.updated_at,
      }));
  }

  /**
   * Section 59: Full Prospect Detail Experience for TRI & Trinity HQ.
   */
  public async getProspectDetail(workspaceId: string, actorUserId: string, prospectId: string) {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const prospectRes = await this.db.query<{
      id: string;
      business_name: string;
      canonical_domain: string;
      country: string;
      market_category: string;
      contact_channel: string | null;
      source_provenance: string;
      qualification_score: number;
      qualification_tier: string;
      score_breakdown_json: string;
      suppressed: boolean | number;
      stage: string;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, business_name, canonical_domain, country, market_category, contact_channel,
              source_provenance, qualification_score, qualification_tier, score_breakdown_json,
              suppressed, stage, created_at, updated_at
       FROM prospect_businesses
       WHERE id = $1 AND workspace_id = $2`,
      [prospectId, workspaceId],
    );
    const p = prospectRes.rows[0];
    if (!p) {
      throw new NotFoundError(`Prospect not found: ${prospectId}`);
    }

    const previewsRes = await this.db.query<{
      id: string;
      preview_type: string;
      estimated_cost_cents: number;
      sentinel_score: number;
      sentinel_certified: boolean | number;
      private_asset_id: string | null;
      created_at: string;
    }>(
      `SELECT id, preview_type, estimated_cost_cents, sentinel_score, sentinel_certified, private_asset_id, created_at
       FROM creative_previews
       WHERE workspace_id = $1 AND prospect_id = $2
       ORDER BY created_at DESC`,
      [workspaceId, prospectId],
    );

    const suppressed = Boolean(p.suppressed);
    const eligibility = this.computeEligibilityStatus({
      suppressed,
      contactChannel: p.contact_channel,
      country: p.country,
      priorOutboundCount: 0,
      hasAuthorizedBasis: Boolean(p.contact_channel),
    });

    const nextRecommendedAction = suppressed
      ? "Do not contact (suppressed)"
      : p.qualification_tier === "A" && previewsRes.rows.length === 0
        ? "Evaluate cost-first business case & generate controlled still-image preview"
        : p.qualification_tier === "A"
          ? "Submit preview & personalized outreach for owner approval"
          : p.qualification_tier === "B"
            ? "Run low-cost research before spending creative budget"
            : "Do not allocate paid creative credits";

    return {
      prospect: {
        id: p.id,
        businessName: p.business_name,
        canonicalDomain: p.canonical_domain,
        country: p.country,
        marketCategory: p.market_category,
        contactChannel: p.contact_channel,
        sourceProvenance: p.source_provenance,
        qualificationScore: Number(p.qualification_score),
        qualificationTier: p.qualification_tier as QualificationTier,
        scoreBreakdown: JSON.parse(p.score_breakdown_json || "{}") as Record<string, unknown>,
        suppressed,
        stage: p.stage,
        createdAt: p.created_at,
        updatedAt: p.updated_at,
      },
      marketProfile:
        CONFIGURABLE_MARKET_PROFILES.find((m) => m.countryCode === p.country) ??
        CONFIGURABLE_MARKET_PROFILES[0]!,
      communicationEligibility: eligibility,
      previews: previewsRes.rows.map((pr) => ({
        id: pr.id,
        previewType: pr.preview_type,
        estimatedCostCents: Number(pr.estimated_cost_cents),
        sentinelScore: Number(pr.sentinel_score),
        sentinelCertified: Boolean(pr.sentinel_certified),
        privateAssetId: pr.private_asset_id,
        createdAt: pr.created_at,
      })),
      nextRecommendedAction,
    };
  }

  /**
   * Section 28 & 06: Evidence-Gated 20-Stage Commercial Pipeline Transition.
   * Never marks Paid without a verified payment ID, Proposal Sent without a proposal ID,
   * or Contacted when suppressed.
   */
  public async transitionProspectStage(params: {
    workspaceId: string;
    actorUserId: string;
    prospectId: string;
    targetStage: CommercialPipelineStage;
    evidenceNote: string;
    verifiedPaymentId?: string;
    proposalId?: string;
    now?: Date;
  }): Promise<{ prospectId: string; previousStage: string; newStage: CommercialPipelineStage }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    if (!CANONICAL_COMMERCIAL_STAGES.includes(params.targetStage)) {
      throw new ValidationError(`Invalid commercial stage: ${params.targetStage}`);
    }
    if (!params.evidenceNote.trim()) {
      throw new ValidationError("Supporting evidenceNote is required for every pipeline stage transition");
    }

    const res = await this.db.query<{ stage: string; suppressed: boolean | number }>(
      "SELECT stage, suppressed FROM prospect_businesses WHERE id = $1 AND workspace_id = $2",
      [params.prospectId, params.workspaceId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError(`Prospect not found: ${params.prospectId}`);
    }

    const suppressed = Boolean(row.suppressed);
    if (
      suppressed &&
      !["Suppressed", "Closed Lost"].includes(params.targetStage)
    ) {
      throw new PolicyBlockedError(
        `Cannot advance suppressed prospect to "${params.targetStage}"`,
        "APPROVAL_REQUIRED",
        403,
      );
    }

    if (params.targetStage === "Paid" && !params.verifiedPaymentId?.trim()) {
      throw new PolicyBlockedError(
        "Cannot transition prospect to Paid without verifiedPaymentId from payment processor",
        "APPROVAL_REQUIRED",
        403,
      );
    }

    if (params.targetStage === "Proposal Sent" && !params.proposalId?.trim()) {
      throw new PolicyBlockedError(
        "Cannot transition prospect to Proposal Sent without an approved proposalId",
        "APPROVAL_REQUIRED",
        403,
      );
    }

    const nowIso = (params.now ?? new Date()).toISOString();
    const shouldSuppress = params.targetStage === "Suppressed";
    await this.db.query(
      `UPDATE prospect_businesses
       SET stage = $1, suppressed = CASE WHEN $2 THEN TRUE ELSE suppressed END, updated_at = $3
       WHERE id = $4 AND workspace_id = $5`,
      [params.targetStage, shouldSuppress, nowIso, params.prospectId, params.workspaceId],
    );

    await this.outbox.enqueue({
      workspaceId: params.workspaceId,
      eventType:
        params.targetStage === "Paid"
          ? "payment.verified"
          : params.targetStage === "Suppressed"
            ? "prospect.opted_out"
            : "commercial.stage.transitioned",
      payload: {
        prospectId: params.prospectId,
        previousStage: row.stage,
        newStage: params.targetStage,
        evidenceNote: params.evidenceNote.trim(),
        verifiedPaymentId: params.verifiedPaymentId ?? null,
        proposalId: params.proposalId ?? null,
      },
    });

    return {
      prospectId: params.prospectId,
      previousStage: row.stage,
      newStage: params.targetStage,
    };
  }

  /**
   * Sections 12, 16 & 26: Brand Intelligence Pack & Sensitive-Category Accuracy Guard.
   * Separates verified facts from hypotheses; forbids unauthorized logo/artwork reuse
   * and sensitive-category claims (real_estate, beauty, food, fitness).
   */
  public async generateBrandIntelligencePack(params: {
    workspaceId: string;
    actorUserId: string;
    prospectId: string;
    verifiedProducts: string[];
    observedBrandColors: string[];
    verifiedFacts: string[];
    hypotheses: string[];
    assetAuthorizationStatus: "authorized" | "unverified" | "prohibited";
    sourceReferences: string[];
  }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    if (params.sourceReferences.length === 0) {
      throw new ValidationError("At least one sourceReference is required for Brand Intelligence Pack");
    }
    const prospect = await this.getProspectDetail(
      params.workspaceId,
      params.actorUserId,
      params.prospectId,
    );
    const categoryLower = prospect.prospect.marketCategory.toLowerCase();
    const isSensitiveCategory = [...SENSITIVE_CATEGORIES].some((cat) => categoryLower.includes(cat));
    const useOriginalGenericConceptOnly = params.assetAuthorizationStatus !== "authorized";

    const prohibitedClaims: string[] = [
      "No implied endorsement or prior client relationship",
      "No fabricated performance metrics or guaranteed ROI",
    ];
    if (isSensitiveCategory) {
      prohibitedClaims.push(
        "Sensitive category guard (Section 26): do not invent room dimensions, amenities, clinical/health efficacy, or unverified product specifications; label conceptual visuals clearly",
      );
    }

    return {
      packId: randomUUID(),
      prospectId: params.prospectId,
      businessName: prospect.prospect.businessName,
      canonicalDomain: prospect.prospect.canonicalDomain,
      marketCategory: prospect.prospect.marketCategory,
      sensitiveCategoryGuardActive: isSensitiveCategory,
      assetAuthorizationStatus: params.assetAuthorizationStatus,
      useOriginalGenericConceptOnly,
      verifiedProducts: params.verifiedProducts,
      observedBrandColors: params.observedBrandColors,
      verifiedFacts: params.verifiedFacts,
      hypotheses: params.hypotheses,
      prohibitedClaims,
      sourceReferences: params.sourceReferences,
      generatedAtUtc: new Date().toISOString(),
    };
  }

  /**
   * Section 15 & 18: Cost-First Commercial Business Case.
   * Expected acquisition contribution = (conservativeSaleProbability * estimatedContribution) - expectedAcquisitionExpenditure.
   * Never invents historical conversion probabilities when historicalSalesCount === 0.
   */
  public evaluateAcquisitionBusinessCase(params: {
    estimatedSellingPriceCents: number;
    estimatedProductionCostCents: number;
    estimatedRevisionCostCents: number;
    paymentFeeBps?: number;
    researchCostCents: number;
    previewCostCents: number;
    communicationCostCents: number;
    historicalSalesCount: number;
    historicalWinRate?: number;
    maxExploratoryBudgetCents?: number;
    approvedLearningBudget?: boolean;
  }) {
    const feeBps = params.paymentFeeBps ?? 290;
    const paymentFeeCents = Math.round((params.estimatedSellingPriceCents * feeBps) / 10000);
    const estimatedContributionCents =
      params.estimatedSellingPriceCents -
      paymentFeeCents -
      params.estimatedProductionCostCents -
      params.estimatedRevisionCostCents;

    const expectedAcquisitionExpenditureCents =
      params.researchCostCents + params.previewCostCents + params.communicationCostCents;

    // Section 15: Never invent historical probabilities when there are 0 verified sales
    const conservativeSaleProbability =
      params.historicalSalesCount >= 10 && params.historicalWinRate !== undefined
        ? Math.max(0.01, Math.min(0.5, params.historicalWinRate))
        : 0.05; // conservative 5% learning baseline
    const probabilitySource =
      params.historicalSalesCount >= 10 && params.historicalWinRate !== undefined
        ? "verified_historical_sample"
        : "conservative_baseline_zero_sales";

    const expectedAcquisitionContributionCents =
      Math.round(conservativeSaleProbability * estimatedContributionCents) -
      expectedAcquisitionExpenditureCents;

    const maxExploratory = params.maxExploratoryBudgetCents ?? 250; // $2.50 default per-opportunity cap
    const exceedsCap = expectedAcquisitionExpenditureCents > maxExploratory;
    const positiveExpectedValue = expectedAcquisitionContributionCents > 0;
    const recommendPreview =
      !exceedsCap && (positiveExpectedValue || Boolean(params.approvedLearningBudget));

    return {
      estimatedContributionCents,
      expectedAcquisitionExpenditureCents,
      conservativeSaleProbability,
      probabilitySource,
      uncertaintyLevel: params.historicalSalesCount < 10 ? "high_zero_or_small_sample" : "calibrated",
      expectedAcquisitionContributionCents,
      exceedsExploratoryCap: exceedsCap,
      recommendPreview,
      rationale: exceedsCap
        ? `Blocked: exploratory expenditure (${expectedAcquisitionExpenditureCents}¢) exceeds per-opportunity cap (${maxExploratory}¢)`
        : recommendPreview
          ? "Approved for single controlled still-image preview under budget ceiling"
          : "Hold: negative expected acquisition contribution without approved learning budget",
    };
  }

  /**
   * Sections 29 & 32: Communication Eligibility & Suppression Gate.
   */
  public async evaluateCommunicationEligibility(params: {
    workspaceId: string;
    actorUserId: string;
    prospectId: string;
    proposedChannel: string;
    priorOutboundCount: number;
    hasAuthorizedBasis: boolean;
  }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const detail = await this.getProspectDetail(
      params.workspaceId,
      params.actorUserId,
      params.prospectId,
    );
    return this.computeEligibilityStatus({
      suppressed: detail.prospect.suppressed,
      contactChannel: params.proposedChannel || detail.prospect.contactChannel,
      country: detail.prospect.country,
      priorOutboundCount: params.priorOutboundCount,
      hasAuthorizedBasis: params.hasAuthorizedBasis,
    });
  }

  private computeEligibilityStatus(params: {
    suppressed: boolean;
    contactChannel: string | null;
    country: string;
    priorOutboundCount: number;
    hasAuthorizedBasis: boolean;
  }) {
    const reasons: string[] = [];
    if (params.suppressed) {
      reasons.push("Prospect is suppressed / opted out");
    }
    if (!params.contactChannel?.trim()) {
      reasons.push("No verified contact channel available");
    }
    if (!params.hasAuthorizedBasis) {
      reasons.push("Missing authorized B2B or consent basis");
    }
    if (params.priorOutboundCount >= 3) {
      reasons.push("Maximum unanswered follow-up frequency cap (3) reached");
    }
    const profile = CONFIGURABLE_MARKET_PROFILES.find((m) => m.countryCode === params.country);
    return {
      eligible: reasons.length === 0,
      blockedBySuppression: params.suppressed,
      regulatoryFramework: profile?.regulatoryFramework ?? "Applicable local privacy & anti-spam law",
      reasons,
    };
  }

  /**
   * Section 33: Discovery Call Preparation & Authorized Transcript Analysis.
   */
  public async prepareDiscoveryCallBriefing(params: {
    workspaceId: string;
    actorUserId: string;
    prospectId: string;
  }) {
    const detail = await this.getProspectDetail(
      params.workspaceId,
      params.actorUserId,
      params.prospectId,
    );
    return {
      prospectId: detail.prospect.id,
      businessName: detail.prospect.businessName,
      marketProfile: detail.marketProfile,
      qualificationScore: detail.prospect.qualificationScore,
      qualificationTier: detail.prospect.qualificationTier,
      discoveryChecklist: [
        "Confirm explicit authorization before recording or transcribing the call",
        "Verify primary commercial objective and target launch timeline",
        "Confirm brand assets, product packaging references, and licensing rights",
        "Validate decision maker, approval workflow, and realistic budget range",
      ],
      recommendedQuestions: [
        `Which specific products or offers in ${detail.prospect.marketCategory} have the highest margin right now?`,
        "What creative or content bottleneck is slowing down customer acquisition today?",
        "Do you need a one-time launch asset (WOW Reel / Campaign Pack) or recurring monthly content (Content Engine)?",
      ],
      potentialObjections: [
        "Internal team bandwidth -> Trinity delivers turnkey creative with defined revision limits",
        "Brand accuracy concerns -> SENTINEL independent rubric (>= 90/100) + owner approval before release",
      ],
    };
  }

  public async analyzeDiscoveryTranscript(params: {
    workspaceId: string;
    actorUserId: string;
    prospectId: string;
    recordingConsentVerified: boolean;
    transcriptText: string;
    requestedDeliverables: string[];
    targetTimelineDays: number;
    needType: "single_video" | "product_launch" | "recurring_content" | "ai_automation" | "brand_relaunch";
  }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    if (!params.recordingConsentVerified) {
      throw new PolicyBlockedError(
        "Discovery transcript rejected: recordingConsentVerified must be true (Section 33)",
        "APPROVAL_REQUIRED",
        403,
      );
    }
    if (params.transcriptText.trim().length < 20) {
      throw new ValidationError("Discovery transcript is too short for structured extraction");
    }

    const catalogPricing: Record<
      typeof params.needType,
      { basePriceCents: number; directAiCostCents: number; allocatedLaborCents: number }
    > = {
      single_video: { basePriceCents: 49700, directAiCostCents: 1500, allocatedLaborCents: 8000 },
      product_launch: { basePriceCents: 149000, directAiCostCents: 4500, allocatedLaborCents: 25000 },
      recurring_content: { basePriceCents: 119000, directAiCostCents: 3500, allocatedLaborCents: 22000 },
      ai_automation: { basePriceCents: 150000, directAiCostCents: 2500, allocatedLaborCents: 30000 },
      brand_relaunch: { basePriceCents: 750000, directAiCostCents: 12000, allocatedLaborCents: 120000 },
    };
    const preset = catalogPricing[params.needType];
    const recommendation = await this.recommendOfferAndPrice({
      workspaceId: params.workspaceId,
      actorUserId: params.actorUserId,
      needType: params.needType,
      basePriceCents: preset.basePriceCents,
      requestedDiscountCents: 0,
      directAiCostCents: preset.directAiCostCents,
      allocatedLaborCents: preset.allocatedLaborCents,
    });

    return {
      prospectId: params.prospectId,
      recordingConsentVerified: true,
      requestedDeliverables: params.requestedDeliverables,
      targetTimelineDays: params.targetTimelineDays,
      recommendedOffer: recommendation,
      proposalReadyForOwnerReview: true,
      analyzedAtUtc: new Date().toISOString(),
    };
  }

  /**
   * Section 40: Automated Final Delivery Package Manifest with SHA-256 Checksums.
   * Strictly requires a verified paid order in the ledger before generating customer delivery links.
   */
  public async generateDeliveryManifest(params: {
    workspaceId: string;
    actorUserId: string;
    orderId: string;
    contractedDeliverables: string[];
    artifacts: Array<{ name: string; mimeType: string; content: string; privatePath: string }>;
  }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const orderRes = await this.db.query<{ id: string; status: string }>(
      "SELECT id, status FROM orders WHERE id = $1 AND workspace_id = $2",
      [params.orderId, params.workspaceId],
    );
    const order = orderRes.rows[0];
    if (!order) {
      throw new NotFoundError(`Order not found: ${params.orderId}`);
    }
    if (!["payment_verified", "fulfilled"].includes(order.status)) {
      throw new PolicyBlockedError(
        `Delivery manifest blocked: order "${params.orderId}" status is "${order.status}" (verified payment required)`,
        "APPROVAL_REQUIRED",
        403,
      );
    }

    const artifactNames = new Set(params.artifacts.map((a) => a.name.toLowerCase()));
    const missingDeliverables = params.contractedDeliverables.filter(
      (d) => !artifactNames.has(d.toLowerCase()),
    );
    if (missingDeliverables.length > 0) {
      throw new ValidationError(
        `Delivery package incomplete; missing contracted deliverables: ${missingDeliverables.join(", ")}`,
      );
    }

    const manifestItems = params.artifacts.map((a) => ({
      name: a.name,
      mimeType: a.mimeType,
      privatePath: a.privatePath,
      sizeBytes: Buffer.byteLength(a.content, "utf8"),
      sha256: createHash("sha256").update(a.content, "utf8").digest("hex"),
      accessScope: "private_customer_only" as const,
    }));

    const manifestId = randomUUID();
    const generatedAtUtc = new Date().toISOString();

    await this.db.query(
      `INSERT INTO delivery_records
        (id, workspace_id, order_id, contracted_deliverables_json, manifest_items_json,
         artifact_count, access_scope, delivered_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'private_customer_only', $7)`,
      [
        manifestId,
        params.workspaceId,
        params.orderId,
        JSON.stringify(params.contractedDeliverables),
        JSON.stringify(manifestItems),
        manifestItems.length,
        generatedAtUtc,
      ],
    );

    await this.outbox.enqueue({
      workspaceId: params.workspaceId,
      eventType: "delivery.verified",
      payload: {
        manifestId,
        orderId: params.orderId,
        artifactCount: manifestItems.length,
      },
    });

    return {
      manifestId,
      orderId: params.orderId,
      orderStatus: order.status,
      contractCompletenessVerified: true,
      items: manifestItems,
      generatedAtUtc,
    };
  }

  /**
   * Section 42: Post-Delivery Customer Feedback & Retention Signal Persistence.
   * Requires a verified delivered order; never fabricates customer reviews.
   */
  public async recordCustomerFeedback(params: {
    workspaceId: string;
    actorUserId: string;
    orderId: string;
    satisfactionScore: number;
    feedbackText: string;
    repeatOrderInterest: boolean;
    testimonialAuthorized: boolean;
    portfolioAuthorized: boolean;
    now?: Date;
  }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    if (!Number.isInteger(params.satisfactionScore) || params.satisfactionScore < 1 || params.satisfactionScore > 5) {
      throw new ValidationError("satisfactionScore must be an integer between 1 and 5");
    }
    if (!params.feedbackText.trim()) {
      throw new ValidationError("feedbackText is required");
    }
    const deliveryRes = await this.db.query<{ id: string }>(
      "SELECT id FROM delivery_records WHERE workspace_id = $1 AND order_id = $2 LIMIT 1",
      [params.workspaceId, params.orderId],
    );
    if (!deliveryRes.rows[0]) {
      throw new PolicyBlockedError(
        `Cannot record post-delivery feedback before delivery manifest exists for order "${params.orderId}"`,
        "APPROVAL_REQUIRED",
        403,
      );
    }

    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO customer_feedback
        (id, workspace_id, order_id, satisfaction_score, feedback_text,
         repeat_order_interest, testimonial_authorized, portfolio_authorized, recorded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        params.workspaceId,
        params.orderId,
        params.satisfactionScore,
        params.feedbackText.trim(),
        params.repeatOrderInterest,
        params.testimonialAuthorized,
        params.portfolioAuthorized,
        nowIso,
      ],
    );

    await this.outbox.enqueue({
      workspaceId: params.workspaceId,
      eventType: "customer.feedback.received",
      payload: {
        feedbackId: id,
        orderId: params.orderId,
        satisfactionScore: params.satisfactionScore,
        repeatOrderInterest: params.repeatOrderInterest,
      },
    });

    return {
      feedbackId: id,
      orderId: params.orderId,
      satisfactionScore: params.satisfactionScore,
      repeatOrderInterest: params.repeatOrderInterest,
      testimonialAuthorized: params.testimonialAuthorized,
      portfolioAuthorized: params.portfolioAuthorized,
      recordedAtUtc: nowIso,
    };
  }

  /**
   * Section 45: Authorized Portfolio Development.
   * Never represents speculative concepts as paid client work and never publishes
   * client work without explicit customerAuthorizationVerified = true.
   */
  public async registerPortfolioItem(params: {
    workspaceId: string;
    actorUserId: string;
    title: string;
    ownershipType: "speculative_demo" | "authorized_client_work";
    deliverableType: string;
    customerAuthorizationVerified: boolean;
    publishingRestrictions?: string;
    verifiedEvidenceSummary?: string;
    now?: Date;
  }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    if (
      params.ownershipType === "authorized_client_work" &&
      !params.customerAuthorizationVerified
    ) {
      throw new PolicyBlockedError(
        "Portfolio item rejected: authorized_client_work requires customerAuthorizationVerified = true (Section 45)",
        "APPROVAL_REQUIRED",
        403,
      );
    }

    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    const restrictions =
      params.publishingRestrictions?.trim() ||
      (params.ownershipType === "speculative_demo"
        ? "labeled_speculative_concept_only"
        : "authorized_portfolio_showcase");

    await this.db.query(
      `INSERT INTO portfolio_items
        (id, workspace_id, title, ownership_type, deliverable_type,
         customer_authorization_verified, publishing_restrictions, verified_evidence_summary, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        params.workspaceId,
        params.title.trim(),
        params.ownershipType,
        params.deliverableType.trim(),
        params.customerAuthorizationVerified,
        restrictions,
        (params.verifiedEvidenceSummary ?? "").trim(),
        nowIso,
      ],
    );

    return {
      portfolioItemId: id,
      title: params.title.trim(),
      ownershipType: params.ownershipType,
      customerAuthorizationVerified: params.customerAuthorizationVerified,
      publishingRestrictions: restrictions,
      createdAtUtc: nowIso,
    };
  }

  public async listPortfolioItems(workspaceId: string, actorUserId: string) {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const res = await this.db.query<{
      id: string;
      title: string;
      ownership_type: string;
      deliverable_type: string;
      customer_authorization_verified: boolean | number;
      publishing_restrictions: string;
      verified_evidence_summary: string;
      created_at: string;
    }>(
      `SELECT id, title, ownership_type, deliverable_type, customer_authorization_verified,
              publishing_restrictions, verified_evidence_summary, created_at
       FROM portfolio_items
       WHERE workspace_id = $1
       ORDER BY created_at DESC`,
      [workspaceId],
    );
    return res.rows.map((r) => ({
      id: r.id,
      title: r.title,
      ownershipType: r.ownership_type,
      deliverableType: r.deliverable_type,
      customerAuthorizationVerified: Boolean(r.customer_authorization_verified),
      publishingRestrictions: r.publishing_restrictions,
      verifiedEvidenceSummary: r.verified_evidence_summary,
      createdAt: r.created_at,
    }));
  }

  /**
   * Section 53: Seven-Day Commercial Pilot Live Reconciliation Report.
   * Never declares pilotSucceeded: true unless at least one real qualifying sale is verified.
   */
  public async getSevenDayPilotReport(workspaceId: string, actorUserId: string) {
    const dashboard = await this.getAcquisitionDashboard(workspaceId, actorUserId);
    const pilotSucceeded = dashboard.unitEconomics.payingCustomersCount > 0;
    return {
      pilotName: "Trinity Ad — 7-Day First-Sale Commercial Pilot",
      baselineCurrency: "USD",
      prospectsResearched: dashboard.totalProspects,
      qualifiedTierA: dashboard.tierAProspects,
      suppressedContacts: dashboard.suppressedProspects,
      certifiedPreviews: dashboard.certifiedPreviews,
      verifiedPaidSales: dashboard.unitEconomics.payingCustomersCount,
      verifiedRevenueCents: dashboard.unitEconomics.verifiedCollectedRevenueCents,
      totalAcquisitionExpenseCents: dashboard.unitEconomics.totalAcquisitionCostCents,
      verifiedNetProfitCents: dashboard.unitEconomics.verifiedNetProfitCents,
      cacCents: dashboard.unitEconomics.cacCents,
      cacStatus: dashboard.unitEconomics.cacStatus,
      pilotSucceeded,
      honestStatus: pilotSucceeded
        ? "FIRST_QUALIFYING_SALE_VERIFIED"
        : "IN_PROGRESS_ZERO_VERIFIED_SALES",
      reportedAtUtc: new Date().toISOString(),
    };
  }

  /**
   * Section 63: Automated Commercial & Financial Stop Rules Evaluator.
   * Machine-enforces pause triggers without ever auto-increasing spending.
   */
  public evaluateFinancialStopRules(params: {
    remainingDailyBudgetCents: number;
    projectedCostCents: number;
    actualMarginBps: number;
    minimumMarginFloorBps: number;
    externalStatusUncertain: boolean;
    paymentConditionsSatisfied: boolean;
    revisionsCount: number;
    maxEconomicalRevisions: number;
    consecutiveProviderFailures: number;
    permissionsRevoked: boolean;
    channelComplaintRateBps: number;
  }): {
    haltRequired: boolean;
    triggeredRules: string[];
    recommendedPauseScope: "none" | "workflow" | "global_paid_execution" | "global_external_comms";
    apexAlertSummary: string;
  } {
    const triggeredRules: string[] = [];
    if (params.remainingDailyBudgetCents <= 0 || params.projectedCostCents > params.remainingDailyBudgetCents) {
      triggeredRules.push("BUDGET_EXHAUSTED_OR_CEILING_EXCEEDED");
    }
    if (params.actualMarginBps < params.minimumMarginFloorBps) {
      triggeredRules.push("MARGIN_BELOW_AUTHORIZED_FLOOR");
    }
    if (params.externalStatusUncertain) {
      triggeredRules.push("EXTERNAL_OPERATION_STATUS_UNCERTAIN");
    }
    if (!params.paymentConditionsSatisfied) {
      triggeredRules.push("PAYMENT_CONDITIONS_UNSATISFIED");
    }
    if (params.revisionsCount > params.maxEconomicalRevisions) {
      triggeredRules.push("EXCESSIVE_UNECONOMICAL_REVISIONS");
    }
    if (params.consecutiveProviderFailures >= 3) {
      triggeredRules.push("REPEATED_PROVIDER_FAILURES");
    }
    if (params.permissionsRevoked) {
      triggeredRules.push("REQUIRED_PERMISSIONS_REVOKED");
    }
    if (params.channelComplaintRateBps >= 50) {
      triggeredRules.push("COMMERCIAL_CHANNEL_COMPLAINT_SPIKE");
    }

    const haltRequired = triggeredRules.length > 0;
    const recommendedPauseScope = triggeredRules.includes("COMMERCIAL_CHANNEL_COMPLAINT_SPIKE")
      ? "global_external_comms"
      : triggeredRules.includes("BUDGET_EXHAUSTED_OR_CEILING_EXCEEDED")
        ? "global_paid_execution"
        : haltRequired
          ? "workflow"
          : "none";

    return {
      haltRequired,
      triggeredRules,
      recommendedPauseScope,
      apexAlertSummary: haltRequired
        ? `STOP RULE TRIGGERED (${triggeredRules.join(", ")}): pause scope "${recommendedPauseScope}"; automatic budget increase forbidden.`
        : "All Section 63 financial and commercial stop rules clear.",
    };
  }
}
