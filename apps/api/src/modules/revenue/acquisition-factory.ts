import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { PrivateAssetService } from "../assets/asset-service.js";
import type { CommerceAndFinancialLedger } from "../commerce/commerce-ledger.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type QualificationTier = "A" | "B" | "C" | "DISQUALIFIED";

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
}
