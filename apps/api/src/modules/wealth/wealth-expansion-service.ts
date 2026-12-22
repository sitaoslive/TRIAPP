import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { clampPagination } from "../../db/pagination.js";
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  PolicyBlockedError,
  ValidationError,
} from "../../errors/app-error.js";
import type { CommerceAndFinancialLedger } from "../commerce/commerce-ledger.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type BusinessOperatingStage =
  | "IDEA"
  | "RESEARCHING"
  | "VALIDATING"
  | "BUILDING"
  | "LAUNCH_READY"
  | "ACTIVE"
  | "PROFITABLE"
  | "SCALING"
  | "PAUSED"
  | "RETIRED";

export type IdeaSourceChannel =
  | "tri_voice"
  | "tri_text"
  | "hq_console"
  | "apex_discovery"
  | "external_signal";

export type IdeaTriageStatus =
  | "captured"
  | "execute_now"
  | "research"
  | "attach_to_project"
  | "defer"
  | "archive";

export type ArtCollectionTier =
  | "accessible"
  | "signature"
  | "collector_edition"
  | "monumental"
  | "custom_commission";

export type PlaybookCategory =
  | "acquisition"
  | "fulfillment"
  | "retention"
  | "product_launch"
  | "pricing"
  | "operations"
  | "expansion";

export interface FinancialMilestoneRecord {
  id: string;
  label: string;
  targetMonthlyProfitCents: number;
  currentVerifiedProfitCents: number;
  remainingGapCents: number;
  achieved: boolean;
  aspirationalOnly: boolean;
  requiredSalesVolumeAtUnitMargin: number | null;
  confidence: "verified" | "evidence_pending" | "aspirational";
  nextRecommendedAction: string;
}

export interface WealthCenterReport {
  workspaceId: string;
  operatingStage: BusinessOperatingStage;
  verifiedFinancials: {
    grossSalesCents: number;
    collectedRevenueCents: number;
    settledCashCents: number;
    refundsCents: number;
    chargebacksCents: number;
    paymentFeesCents: number;
    providerCostsCents: number;
    operatingExpensesCents: number;
    netProfitCents: number;
  };
  monthlyVerifiedProfitCents: number;
  monthlyPeriod: { fromUtc: string; throughUtc: string; timezone: "America/Bogota" };
  milestones: FinancialMilestoneRecord[];
  activeVenturesCount: number;
  capturedIdeasCount: number;
  artCollectionsCount: number;
  validatedPlaybooksCount: number;
  aspirationalDisclosure: string;
  generatedAt: string;
}

export interface ScalingReadinessEvaluation {
  workspaceId: string;
  scalingApproved: boolean;
  operatingStage: BusinessOperatingStage;
  blockers: string[];
  contributionMarginCents: number;
  refundRatePct: number;
  fulfillmentReliabilityPct: number;
  recommendedAction: string;
}

export interface PhysicalArtCostInput {
  resinAndMaterialCents: number;
  printingTimeCents: number;
  failedPrintAllowanceCents: number;
  postProcessingCents: number;
  finishingCents: number;
  packagingCents: number;
  shippingAndInsuranceCents: number;
  paymentFeesCents: number;
  returnsAllowanceCents: number;
  targetPriceCents: number;
}

export interface PhysicalArtUnitEconomics extends PhysicalArtCostInput {
  totalDirectCostCents: number;
  contributionMarginCents: number;
  contributionMarginPct: number;
  economicallyViable: boolean;
}

export interface ArtCollectionRecord extends PhysicalArtUnitEconomics {
  id: string;
  workspaceId: string;
  title: string;
  tier: ArtCollectionTier;
  editionSize: number;
  physicalEngineeringValidated: boolean;
  manufacturable: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VentureLaunchGates {
  gate_1_problem_validated: boolean;
  gate_2_audience_identified: boolean;
  gate_3_unit_economics_positive: boolean;
  gate_4_offer_defined: boolean;
  gate_5_fulfillment_verified: boolean;
  gate_6_checkout_sandbox_verified: boolean;
  gate_7_compliance_cleared: boolean;
  gate_8_sentinel_quality_passed: boolean;
  gate_9_budget_cap_reserved: boolean;
  gate_10_owner_explicit_approval: boolean;
}

export interface VentureProposalRecord {
  id: string;
  workspaceId: string;
  name: string;
  businessModel: string;
  operatingStage: BusinessOperatingStage;
  targetCustomer: string;
  problemStatement: string;
  estimatedUnitPriceCents: number;
  estimatedUnitCostCents: number;
  validationBudgetCents: number;
  gates: VentureLaunchGates;
  launchApproved: boolean;
  ownerApprovedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IdeaInboxRecord {
  id: string;
  workspaceId: string;
  title: string;
  normalizedTitle: string;
  description: string;
  businessArea: string;
  sourceChannel: IdeaSourceChannel;
  priority: "low" | "normal" | "high" | "critical";
  triageStatus: IdeaTriageStatus;
  attachedProjectId: string | null;
  duplicateOfId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessPlaybookRecord {
  id: string;
  workspaceId: string;
  slug: string;
  title: string;
  category: PlaybookCategory;
  version: number;
  preconditions: string[];
  steps: string[];
  estimatedCostCents: number;
  riskLevel: "low" | "medium" | "high" | "critical";
  approvalRequired: boolean;
  successCriteria: string;
  validated: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PortfolioPriorityItem {
  id: string;
  name: string;
  verifiedMonthlyProfitCents: number;
  estimatedDaysToNextSale: number;
  startupCostCents: number;
  contributionMarginPct: number;
  automationPotentialScore: number; // 1-10
  evidenceQualityScore: number; // 1-10
  riskScore: number; // 1-10 (higher = riskier)
}

export interface RankedPortfolioPriority extends PortfolioPriorityItem {
  priorityScore: number;
  rationale: string;
}

export interface FinancialScenarioOutput {
  scenario: "conservative" | "base" | "growth" | "stress";
  monthlyUnits: number;
  averageOrderValueCents: number;
  variableCostPerUnitCents: number;
  refundRatePct: number;
  fixedOperatingExpensesCents: number;
  grossRevenueCents: number;
  refundsCents: number;
  contributionMarginCents: number;
  projectedNetProfitCents: number;
  forecastOnlyDisclosure: string;
}

export type ReadinessClassification =
  | "VERIFIED"
  | "PARTIALLY_VERIFIED"
  | "SIMULATED"
  | "UNVERIFIED"
  | "BLOCKED"
  | "NOT_APPLICABLE";

export interface CommercialReadinessReport {
  workspaceId: string;
  fullyAutonomousReady: boolean;
  dimensions: {
    productReadiness: ReadinessClassification;
    funnelReadiness: ReadinessClassification;
    paymentReadiness: ReadinessClassification;
    fulfillmentReadiness: ReadinessClassification;
    customerSupportReadiness: ReadinessClassification;
    distributionReadiness: ReadinessClassification;
    financialReadiness: ReadinessClassification;
    securityReadiness: ReadinessClassification;
    automationReadiness: ReadinessClassification;
    operationalReadiness: ReadinessClassification;
  };
  evidenceSummary: {
    activeProductsCount: number;
    publishedVerifiedFunnelsCount: number;
    verifiedPaidOrdersCount: number;
    deliveryRecordsCount: number;
    activePlaybooksCount: number;
  };
  evaluatedAt: string;
}

const FINANCIAL_MILESTONE_LADDER: ReadonlyArray<{
  id: string;
  label: string;
  targetCents: number;
  aspirationalOnly: boolean;
}> = [
  { id: "m1_first_profitable_sale", label: "First verified profitable sale", targetCents: 1, aspirationalOnly: false },
  { id: "m2_1k_monthly_profit", label: "$1,000 monthly profit", targetCents: 100_000, aspirationalOnly: false },
  { id: "m3_5k_monthly_profit", label: "$5,000 monthly profit", targetCents: 500_000, aspirationalOnly: false },
  { id: "m4_10k_monthly_profit", label: "$10,000 monthly profit", targetCents: 1_000_000, aspirationalOnly: false },
  { id: "m5_25k_monthly_profit", label: "$25,000 monthly profit", targetCents: 2_500_000, aspirationalOnly: false },
  { id: "m6_50k_monthly_profit", label: "$50,000 monthly profit", targetCents: 5_000_000, aspirationalOnly: false },
  { id: "m7_100k_monthly_profit", label: "$100,000 monthly profit", targetCents: 10_000_000, aspirationalOnly: false },
  { id: "m8_250k_monthly_profit", label: "$250,000 monthly profit", targetCents: 25_000_000, aspirationalOnly: true },
  { id: "m9_500k_monthly_profit", label: "$500,000 monthly profit", targetCents: 50_000_000, aspirationalOnly: true },
];

const DEFAULT_LAUNCH_GATES: VentureLaunchGates = {
  gate_1_problem_validated: false,
  gate_2_audience_identified: false,
  gate_3_unit_economics_positive: false,
  gate_4_offer_defined: false,
  gate_5_fulfillment_verified: false,
  gate_6_checkout_sandbox_verified: false,
  gate_7_compliance_cleared: false,
  gate_8_sentinel_quality_passed: false,
  gate_9_budget_cap_reserved: false,
  gate_10_owner_explicit_approval: false,
};

const REQUIRED_GATE_KEYS = Object.keys(DEFAULT_LAUNCH_GATES) as Array<keyof VentureLaunchGates>;

function normalizeIdeaTitle(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseJsonObject<T>(raw: unknown, fallback: T): T {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as T;
  }
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return parsed as T;
      }
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function parseJsonStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item));
  }
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item));
      }
    } catch {
      return [];
    }
  }
  return [];
}

export class WealthAndExpansionService {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly commerce: CommerceAndFinancialLedger;
  private readonly maxConcurrentWipVentures: number;

  public constructor(params: {
    db: DatabaseClient;
    workspaces: WorkspaceService;
    commerce: CommerceAndFinancialLedger;
    maxConcurrentWipVentures?: number;
  }) {
    this.db = params.db;
    this.workspaces = params.workspaces;
    this.commerce = params.commerce;
    this.maxConcurrentWipVentures = params.maxConcurrentWipVentures ?? 3;
  }

  // --------------------------------------------------------------------------
  // Section 1, 2, 3 & 6: Wealth Center & Financial Milestones Hierarchy
  // --------------------------------------------------------------------------

  public async getWealthCenterReport(params: {
    workspaceId: string;
    actorUserId: string;
    referenceUnitContributionCents?: number;
    now?: Date;
  }): Promise<WealthCenterReport> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const now = params.now ?? new Date();
    // Ported from historical PR #11: monthly milestones must use the current
    // Colombia reporting month (UTC-05:00 year-round), not lifetime profit.
    const local = new Date(now.getTime() - 5 * 3_600_000);
    const monthStart = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1, 5));
    const [verified, monthly] = await Promise.all([
      this.commerce.computeVerifiedProfitLoss(params.workspaceId, { from: new Date(0), through: now }),
      this.commerce.computeVerifiedProfitLoss(params.workspaceId, { from: monthStart, through: now }),
    ]);

    const [ventureCountRow, ideaCountRow, artCountRow, playbookCountRow] = await Promise.all([
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM venture_proposals
         WHERE workspace_id = $1 AND operating_stage IN ('RESEARCHING', 'VALIDATING', 'BUILDING', 'LAUNCH_READY', 'ACTIVE', 'PROFITABLE', 'SCALING')`,
        [params.workspaceId],
      ),
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM idea_inbox WHERE workspace_id = $1 AND triage_status <> 'archive'`,
        [params.workspaceId],
      ),
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM art_collections WHERE workspace_id = $1`,
        [params.workspaceId],
      ),
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM business_playbooks WHERE workspace_id = $1 AND validated = TRUE`,
        [params.workspaceId],
      ),
    ]);

    const activeVenturesCount = Number(ventureCountRow.rows[0]?.cnt ?? 0);
    const capturedIdeasCount = Number(ideaCountRow.rows[0]?.cnt ?? 0);
    const artCollectionsCount = Number(artCountRow.rows[0]?.cnt ?? 0);
    const validatedPlaybooksCount = Number(playbookCountRow.rows[0]?.cnt ?? 0);

    const operatingStage = this.classifyBusinessStage({
      verifiedNetProfitCents: verified.netProfitCents,
      collectedRevenueCents: verified.collectedRevenueCents,
      activeVenturesCount,
    });

    const unitMargin =
      params.referenceUnitContributionCents && params.referenceUnitContributionCents > 0
        ? params.referenceUnitContributionCents
        : null;

    const milestones: FinancialMilestoneRecord[] = FINANCIAL_MILESTONE_LADDER.map((step) => {
      const milestoneProfit = step.id === "m1_first_profitable_sale" ? verified.netProfitCents : monthly.netProfitCents;
      const achieved = milestoneProfit >= step.targetCents;
      const remainingGapCents = Math.max(0, step.targetCents - milestoneProfit);
      const requiredSalesVolumeAtUnitMargin =
        unitMargin !== null && remainingGapCents > 0
          ? Math.ceil(remainingGapCents / unitMargin)
          : achieved
            ? 0
            : null;

      let nextRecommendedAction = "Validate unit economics and close first verified profitable sale.";
      if (achieved) {
        nextRecommendedAction = "Milestone verified in ledger; protect contribution margin and advance to next tier.";
      } else if (verified.netProfitCents > 0) {
        nextRecommendedAction = "Expand verified profitable offer through governed acquisition and repeat retention.";
      } else if (verified.collectedRevenueCents > 0) {
        nextRecommendedAction = "Reduce direct delivery/provider costs so contribution profit turns positive before scaling.";
      }

      return {
        id: step.id,
        label: step.label,
        targetMonthlyProfitCents: step.targetCents,
        currentVerifiedProfitCents: milestoneProfit,
        remainingGapCents,
        achieved,
        aspirationalOnly: step.aspirationalOnly,
        requiredSalesVolumeAtUnitMargin,
        confidence: achieved
          ? "verified"
          : step.aspirationalOnly
            ? "aspirational"
            : "evidence_pending",
        nextRecommendedAction,
      };
    });

    return {
      workspaceId: params.workspaceId,
      operatingStage,
      verifiedFinancials: {
        grossSalesCents: verified.grossSalesCents,
        collectedRevenueCents: verified.collectedRevenueCents,
        settledCashCents: verified.settledCashCents,
        refundsCents: verified.refundsCents,
        chargebacksCents: verified.chargebacksCents,
        paymentFeesCents: verified.paymentFeesCents,
        providerCostsCents: verified.providerCostsCents,
        operatingExpensesCents: verified.operatingExpensesCents,
        netProfitCents: verified.netProfitCents,
      },
      monthlyVerifiedProfitCents: monthly.netProfitCents,
      monthlyPeriod: { fromUtc: monthStart.toISOString(), throughUtc: now.toISOString(), timezone: "America/Bogota" },
      milestones,
      activeVenturesCount,
      capturedIdeasCount,
      artCollectionsCount,
      validatedPlaybooksCount,
      aspirationalDisclosure:
        "USD $500,000 monthly net profit is a long-term aspirational portfolio target, never guaranteed income. Lifetime and current calendar-month ledger profit are distinct; monthly milestones use the Colombia reporting month, starting from a $0 baseline.",
      generatedAt: now.toISOString(),
    };
  }

  public classifyBusinessStage(params: {
    verifiedNetProfitCents: number;
    collectedRevenueCents: number;
    activeVenturesCount: number;
  }): BusinessOperatingStage {
    // Section 6 invariant: never mark PROFITABLE or SCALING without verified positive net profit
    if (params.verifiedNetProfitCents >= 500_000) {
      return "SCALING";
    }
    if (params.verifiedNetProfitCents > 0) {
      return "PROFITABLE";
    }
    if (params.collectedRevenueCents > 0) {
      return "ACTIVE";
    }
    if (params.activeVenturesCount > 0) {
      return "VALIDATING";
    }
    return "IDEA";
  }

  // --------------------------------------------------------------------------
  // Section 55: Scaling Decision Engine
  // --------------------------------------------------------------------------

  public async evaluateScalingReadiness(params: {
    workspaceId: string;
    actorUserId: string;
    unitPriceCents: number;
    unitDirectCostCents: number;
    cacCents: number;
    ltvCents: number;
    refundRatePct: number;
    fulfillmentReliabilityPct: number;
    supportCapacityVerified: boolean;
    complianceVerified: boolean;
    paymentProcessorVerified: boolean;
  }): Promise<ScalingReadinessEvaluation> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const verified = await this.commerce.computeVerifiedProfitLoss(params.workspaceId);

    const contributionMarginCents = params.unitPriceCents - params.unitDirectCostCents;
    const blockers: string[] = [];

    if (verified.netProfitCents <= 0) {
      blockers.push("No verified positive net profit in ledger yet; scaling requires demonstrated profitable demand.");
    }
    if (contributionMarginCents <= 0) {
      blockers.push("Contribution margin is non-positive; scaling would amplify losses.");
    }
    if (params.cacCents >= params.ltvCents) {
      blockers.push("Customer acquisition cost (CAC) meets or exceeds lifetime value (LTV).");
    }
    if (params.refundRatePct >= 5) {
      blockers.push(`Refund rate (${params.refundRatePct}%) exceeds 5% maximum scaling threshold.`);
    }
    if (params.fulfillmentReliabilityPct < 95) {
      blockers.push(`Fulfillment reliability (${params.fulfillmentReliabilityPct}%) is below 95% threshold.`);
    }
    if (!params.supportCapacityVerified) {
      blockers.push("Customer support capacity is not verified for higher volume.");
    }
    if (!params.complianceVerified) {
      blockers.push("Legal, tax, and platform compliance is not verified.");
    }
    if (!params.paymentProcessorVerified) {
      blockers.push("Payment processor settlement and dispute health are not verified.");
    }

    const scalingApproved = blockers.length === 0;
    const operatingStage: BusinessOperatingStage = scalingApproved
      ? "SCALING"
      : verified.netProfitCents > 0
        ? "PROFITABLE"
        : verified.collectedRevenueCents > 0
          ? "ACTIVE"
          : "VALIDATING";

    return {
      workspaceId: params.workspaceId,
      scalingApproved,
      operatingStage,
      blockers,
      contributionMarginCents,
      refundRatePct: params.refundRatePct,
      fulfillmentReliabilityPct: params.fulfillmentReliabilityPct,
      recommendedAction: scalingApproved
        ? "Scaling criteria satisfied; increase acquisition incrementally within approved budget caps."
        : `Resolve ${blockers.length} scaling blocker(s) before increasing acquisition spend.`,
    };
  }

  // --------------------------------------------------------------------------
  // Section 19–26: Art, Design & Physical Product Cost Engine
  // --------------------------------------------------------------------------

  public calculatePhysicalArtUnitEconomics(input: PhysicalArtCostInput): PhysicalArtUnitEconomics {
    const costFields = [
      input.resinAndMaterialCents,
      input.printingTimeCents,
      input.failedPrintAllowanceCents,
      input.postProcessingCents,
      input.finishingCents,
      input.packagingCents,
      input.shippingAndInsuranceCents,
      input.paymentFeesCents,
      input.returnsAllowanceCents,
      input.targetPriceCents,
    ];
    for (const val of costFields) {
      if (!Number.isInteger(val) || val < 0) {
        throw new ValidationError("All physical art cost and price fields must be non-negative integers in cents");
      }
    }

    const totalDirectCostCents =
      input.resinAndMaterialCents +
      input.printingTimeCents +
      input.failedPrintAllowanceCents +
      input.postProcessingCents +
      input.finishingCents +
      input.packagingCents +
      input.shippingAndInsuranceCents +
      input.paymentFeesCents +
      input.returnsAllowanceCents;

    const contributionMarginCents = input.targetPriceCents - totalDirectCostCents;
    const contributionMarginPct =
      input.targetPriceCents > 0
        ? Math.round((contributionMarginCents / input.targetPriceCents) * 10000) / 100
        : 0;

    return {
      ...input,
      totalDirectCostCents,
      contributionMarginCents,
      contributionMarginPct,
      economicallyViable: contributionMarginCents > 0 && contributionMarginPct >= 25,
    };
  }

  public async registerArtCollection(params: {
    workspaceId: string;
    actorUserId: string;
    title: string;
    tier: ArtCollectionTier;
    editionSize: number;
    physicalEngineeringValidated: boolean;
    manufacturable: boolean;
    costs: PhysicalArtCostInput;
  }): Promise<ArtCollectionRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    if (!params.title.trim()) {
      throw new ValidationError("Art collection title is required");
    }
    if (!Number.isInteger(params.editionSize) || params.editionSize < 1) {
      throw new ValidationError("editionSize must be an integer >= 1");
    }
    // Section 22 & 23 invariant: AI renders must NEVER be marked printable/manufacturable without physical engineering validation
    if (params.manufacturable && !params.physicalEngineeringValidated) {
      throw new AuthorizationError(
        "Cannot mark an art piece or collection manufacturable without physical engineering validation",
        "AUTHORIZATION_DENIED",
      );
    }

    const economics = this.calculatePhysicalArtUnitEconomics(params.costs);
    const id = randomUUID();
    const nowIso = new Date().toISOString();

    await this.db.query(
      `INSERT INTO art_collections (
         id, workspace_id, title, tier, edition_size,
         physical_engineering_validated, manufacturable,
         resin_and_material_cents, printing_time_cents, failed_print_allowance_cents,
         post_processing_cents, finishing_cents, packaging_cents,
         shipping_and_insurance_cents, payment_fees_cents, returns_allowance_cents,
         target_price_cents, contribution_margin_cents, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
      [
        id,
        params.workspaceId,
        params.title.trim(),
        params.tier,
        params.editionSize,
        params.physicalEngineeringValidated,
        params.manufacturable,
        economics.resinAndMaterialCents,
        economics.printingTimeCents,
        economics.failedPrintAllowanceCents,
        economics.postProcessingCents,
        economics.finishingCents,
        economics.packagingCents,
        economics.shippingAndInsuranceCents,
        economics.paymentFeesCents,
        economics.returnsAllowanceCents,
        economics.targetPriceCents,
        economics.contributionMarginCents,
        nowIso,
        nowIso,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      title: params.title.trim(),
      tier: params.tier,
      editionSize: params.editionSize,
      physicalEngineeringValidated: params.physicalEngineeringValidated,
      manufacturable: params.manufacturable,
      ...economics,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  public async listArtCollections(params: {
    workspaceId: string;
    actorUserId: string;
    limit?: number;
    offset?: number;
  }): Promise<ArtCollectionRecord[]> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const page = clampPagination(params.limit, params.offset);
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      title: string;
      tier: ArtCollectionTier;
      edition_size: number | string;
      physical_engineering_validated: boolean | number;
      manufacturable: boolean | number;
      resin_and_material_cents: number | string;
      printing_time_cents: number | string;
      failed_print_allowance_cents: number | string;
      post_processing_cents: number | string;
      finishing_cents: number | string;
      packaging_cents: number | string;
      shipping_and_insurance_cents: number | string;
      payment_fees_cents: number | string;
      returns_allowance_cents: number | string;
      target_price_cents: number | string;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, workspace_id, title, tier, edition_size, physical_engineering_validated, manufacturable, resin_and_material_cents, printing_time_cents, failed_print_allowance_cents, post_processing_cents, finishing_cents, packaging_cents, shipping_and_insurance_cents, payment_fees_cents, returns_allowance_cents, target_price_cents, created_at, updated_at FROM art_collections WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT $2 OFFSET $3`,
      [params.workspaceId, page.limit, page.offset],
    );

    return res.rows.map((row) => {
      const economics = this.calculatePhysicalArtUnitEconomics({
        resinAndMaterialCents: Number(row.resin_and_material_cents),
        printingTimeCents: Number(row.printing_time_cents),
        failedPrintAllowanceCents: Number(row.failed_print_allowance_cents),
        postProcessingCents: Number(row.post_processing_cents),
        finishingCents: Number(row.finishing_cents),
        packagingCents: Number(row.packaging_cents),
        shippingAndInsuranceCents: Number(row.shipping_and_insurance_cents),
        paymentFeesCents: Number(row.payment_fees_cents),
        returnsAllowanceCents: Number(row.returns_allowance_cents),
        targetPriceCents: Number(row.target_price_cents),
      });
      return {
        id: row.id,
        workspaceId: row.workspace_id,
        title: row.title,
        tier: row.tier,
        editionSize: Number(row.edition_size),
        physicalEngineeringValidated: Boolean(row.physical_engineering_validated),
        manufacturable: Boolean(row.manufacturable),
        ...economics,
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      };
    });
  }

  // --------------------------------------------------------------------------
  // Section 31–35: Autonomous Venture Factory (10 Launch Gates + WIP Limit)
  // --------------------------------------------------------------------------

  public async createVentureProposal(params: {
    workspaceId: string;
    actorUserId: string;
    name: string;
    businessModel: string;
    operatingStage?: BusinessOperatingStage;
    targetCustomer: string;
    problemStatement: string;
    estimatedUnitPriceCents: number;
    estimatedUnitCostCents: number;
    validationBudgetCents?: number;
  }): Promise<VentureProposalRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    if (!params.name.trim() || !params.businessModel.trim() || !params.targetCustomer.trim()) {
      throw new ValidationError("name, businessModel, and targetCustomer are required");
    }

    const stage: BusinessOperatingStage = params.operatingStage ?? "IDEA";
    if (stage === "PROFITABLE" || stage === "SCALING" || stage === "LAUNCH_READY") {
      throw new AuthorizationError(
        "New venture proposals cannot start in LAUNCH_READY, PROFITABLE, or SCALING without passing all 10 Launch Gates and verified profit",
        "AUTHORIZATION_DENIED",
      );
    }

    // Section 35: Enforce WIP incubation limit on active experiments
    if (stage === "RESEARCHING" || stage === "VALIDATING" || stage === "BUILDING") {
      const wipRes = await this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM venture_proposals
         WHERE workspace_id = $1 AND operating_stage IN ('RESEARCHING', 'VALIDATING', 'BUILDING')`,
        [params.workspaceId],
      );
      const currentWip = Number(wipRes.rows[0]?.cnt ?? 0);
      if (currentWip >= this.maxConcurrentWipVentures) {
        throw new ConflictError(
          `Venture WIP limit reached (${currentWip}/${this.maxConcurrentWipVentures}). Complete, pause, or retire an existing experiment before starting a new one.`,
        );
      }
    }

    const id = randomUUID();
    const nowIso = new Date().toISOString();
    const gates: VentureLaunchGates = {
      ...DEFAULT_LAUNCH_GATES,
      gate_3_unit_economics_positive: params.estimatedUnitPriceCents > params.estimatedUnitCostCents,
    };

    await this.db.query(
      `INSERT INTO venture_proposals (
         id, workspace_id, name, business_model, operating_stage,
         target_customer, problem_statement, estimated_unit_price_cents,
         estimated_unit_cost_cents, validation_budget_cents, gates_json,
         launch_approved, owner_approved_by, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, FALSE, NULL, $12, $13)`,
      [
        id,
        params.workspaceId,
        params.name.trim(),
        params.businessModel.trim(),
        stage,
        params.targetCustomer.trim(),
        params.problemStatement.trim(),
        params.estimatedUnitPriceCents,
        params.estimatedUnitCostCents,
        params.validationBudgetCents ?? 0,
        JSON.stringify(gates),
        nowIso,
        nowIso,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      name: params.name.trim(),
      businessModel: params.businessModel.trim(),
      operatingStage: stage,
      targetCustomer: params.targetCustomer.trim(),
      problemStatement: params.problemStatement.trim(),
      estimatedUnitPriceCents: params.estimatedUnitPriceCents,
      estimatedUnitCostCents: params.estimatedUnitCostCents,
      validationBudgetCents: params.validationBudgetCents ?? 0,
      gates,
      launchApproved: false,
      ownerApprovedBy: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  public async evaluateVentureLaunchGates(params: {
    workspaceId: string;
    actorUserId: string;
    ventureId: string;
    gateUpdates: Partial<Record<keyof VentureLaunchGates, boolean | undefined>>;
    requestLaunchApproval?: boolean;
  }): Promise<{
    venture: VentureProposalRecord;
    passedGates: number;
    totalGates: number;
    missingGates: string[];
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      name: string;
      business_model: string;
      operating_stage: BusinessOperatingStage;
      target_customer: string;
      problem_statement: string;
      estimated_unit_price_cents: number | string;
      estimated_unit_cost_cents: number | string;
      validation_budget_cents: number | string;
      gates_json: unknown;
      launch_approved: boolean | number;
      owner_approved_by: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, workspace_id, name, business_model, operating_stage, target_customer, problem_statement, estimated_unit_price_cents, estimated_unit_cost_cents, validation_budget_cents, gates_json, launch_approved, owner_approved_by, created_at, updated_at FROM venture_proposals WHERE id = $1 AND workspace_id = $2 LIMIT 1`,
      [params.ventureId, params.workspaceId],
    );

    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError("Venture proposal not found in workspace");
    }

    const existingGates = {
      ...DEFAULT_LAUNCH_GATES,
      ...parseJsonObject<Partial<VentureLaunchGates>>(row.gates_json, {}),
    };
    const mergedGates: VentureLaunchGates = { ...existingGates };
    for (const key of REQUIRED_GATE_KEYS) {
      const nextVal = params.gateUpdates[key];
      if (typeof nextVal === "boolean") {
        mergedGates[key] = nextVal;
      }
    }

    const missingGates = REQUIRED_GATE_KEYS.filter((key) => !mergedGates[key]);
    const passedGates = REQUIRED_GATE_KEYS.length - missingGates.length;

    if (params.requestLaunchApproval && missingGates.length > 0) {
      throw new AuthorizationError(
        `Venture launch blocked: ${missingGates.length}/10 Launch Gates unsatisfied (${missingGates.join(", ")})`,
        "AUTHORIZATION_DENIED",
      );
    }

    const launchApproved = Boolean(params.requestLaunchApproval && missingGates.length === 0);
    const nextStage: BusinessOperatingStage = launchApproved
      ? "LAUNCH_READY"
      : row.operating_stage;
    const ownerApprovedBy = launchApproved ? params.actorUserId : row.owner_approved_by;
    const nowIso = new Date().toISOString();

    await this.db.query(
      `UPDATE venture_proposals
       SET gates_json = $1, launch_approved = $2, operating_stage = $3, owner_approved_by = $4, updated_at = $5
       WHERE id = $6 AND workspace_id = $7`,
      [
        JSON.stringify(mergedGates),
        launchApproved,
        nextStage,
        ownerApprovedBy,
        nowIso,
        params.ventureId,
        params.workspaceId,
      ],
    );

    return {
      venture: {
        id: row.id,
        workspaceId: row.workspace_id,
        name: row.name,
        businessModel: row.business_model,
        operatingStage: nextStage,
        targetCustomer: row.target_customer,
        problemStatement: row.problem_statement,
        estimatedUnitPriceCents: Number(row.estimated_unit_price_cents),
        estimatedUnitCostCents: Number(row.estimated_unit_cost_cents),
        validationBudgetCents: Number(row.validation_budget_cents),
        gates: mergedGates,
        launchApproved,
        ownerApprovedBy,
        createdAt: String(row.created_at),
        updatedAt: nowIso,
      },
      passedGates,
      totalGates: REQUIRED_GATE_KEYS.length,
      missingGates,
    };
  }

  public async listVentureProposals(params: {
    workspaceId: string;
    actorUserId: string;
    limit?: number;
    offset?: number;
  }): Promise<VentureProposalRecord[]> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const page = clampPagination(params.limit, params.offset);
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      name: string;
      business_model: string;
      operating_stage: BusinessOperatingStage;
      target_customer: string;
      problem_statement: string;
      estimated_unit_price_cents: number | string;
      estimated_unit_cost_cents: number | string;
      validation_budget_cents: number | string;
      gates_json: unknown;
      launch_approved: boolean | number;
      owner_approved_by: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, workspace_id, name, business_model, operating_stage, target_customer, problem_statement, estimated_unit_price_cents, estimated_unit_cost_cents, validation_budget_cents, gates_json, launch_approved, owner_approved_by, created_at, updated_at FROM venture_proposals WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT $2 OFFSET $3`,
      [params.workspaceId, page.limit, page.offset],
    );

    return res.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      businessModel: row.business_model,
      operatingStage: row.operating_stage,
      targetCustomer: row.target_customer,
      problemStatement: row.problem_statement,
      estimatedUnitPriceCents: Number(row.estimated_unit_price_cents),
      estimatedUnitCostCents: Number(row.estimated_unit_cost_cents),
      validationBudgetCents: Number(row.validation_budget_cents),
      gates: {
        ...DEFAULT_LAUNCH_GATES,
        ...parseJsonObject<Partial<VentureLaunchGates>>(row.gates_json, {}),
      },
      launchApproved: Boolean(row.launch_approved),
      ownerApprovedBy: row.owner_approved_by,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  // --------------------------------------------------------------------------
  // Section 40: Universal Idea Capture System (Deduplication + No Auto-Spawn)
  // --------------------------------------------------------------------------

  public async captureIdea(params: {
    workspaceId: string;
    actorUserId: string;
    title: string;
    description: string;
    businessArea: string;
    sourceChannel?: IdeaSourceChannel;
    priority?: "low" | "normal" | "high" | "critical";
  }): Promise<{ idea: IdeaInboxRecord; duplicateDetected: boolean }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    if (!params.title.trim() || !params.description.trim()) {
      throw new ValidationError("Idea title and description are required");
    }

    const normalizedTitle = normalizeIdeaTitle(params.title);
    const existingRes = await this.db.query<{ id: string }>(
      `SELECT id FROM idea_inbox
       WHERE workspace_id = $1 AND normalized_title = $2 AND triage_status <> 'archive'
       ORDER BY created_at ASC LIMIT 1`,
      [params.workspaceId, normalizedTitle],
    );
    const duplicateOfId = existingRes.rows[0]?.id ?? null;

    const id = randomUUID();
    const nowIso = new Date().toISOString();
    const sourceChannel = params.sourceChannel ?? "tri_voice";
    const priority = params.priority ?? "normal";

    await this.db.query(
      `INSERT INTO idea_inbox (
         id, workspace_id, title, normalized_title, description, business_area,
         source_channel, priority, triage_status, attached_project_id, duplicate_of_id,
         created_by, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'captured', NULL, $9, $10, $11, $12)`,
      [
        id,
        params.workspaceId,
        params.title.trim(),
        normalizedTitle,
        params.description.trim(),
        params.businessArea.trim() || "general",
        sourceChannel,
        priority,
        duplicateOfId,
        params.actorUserId,
        nowIso,
        nowIso,
      ],
    );

    return {
      idea: {
        id,
        workspaceId: params.workspaceId,
        title: params.title.trim(),
        normalizedTitle,
        description: params.description.trim(),
        businessArea: params.businessArea.trim() || "general",
        sourceChannel,
        priority,
        triageStatus: "captured",
        attachedProjectId: null,
        duplicateOfId,
        createdBy: params.actorUserId,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      duplicateDetected: duplicateOfId !== null,
    };
  }

  public async listIdeas(params: {
    workspaceId: string;
    actorUserId: string;
    limit?: number;
    offset?: number;
  }): Promise<IdeaInboxRecord[]> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const page = clampPagination(params.limit, params.offset);
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      title: string;
      normalized_title: string;
      description: string;
      business_area: string;
      source_channel: IdeaSourceChannel;
      priority: "low" | "normal" | "high" | "critical";
      triage_status: IdeaTriageStatus;
      attached_project_id: string | null;
      duplicate_of_id: string | null;
      created_by: string;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, workspace_id, title, normalized_title, description, business_area, source_channel, priority, triage_status, attached_project_id, duplicate_of_id, created_by, created_at, updated_at FROM idea_inbox WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT $2 OFFSET $3`,
      [params.workspaceId, page.limit, page.offset],
    );

    return res.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      title: row.title,
      normalizedTitle: row.normalized_title,
      description: row.description,
      businessArea: row.business_area,
      sourceChannel: row.source_channel,
      priority: row.priority,
      triageStatus: row.triage_status,
      attachedProjectId: row.attached_project_id,
      duplicateOfId: row.duplicate_of_id,
      createdBy: row.created_by,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  // --------------------------------------------------------------------------
  // Section 67: Reusable Validated Business Playbooks
  // --------------------------------------------------------------------------

  public async registerPlaybook(params: {
    workspaceId: string;
    actorUserId: string;
    slug: string;
    title: string;
    category: PlaybookCategory;
    version?: number;
    preconditions: string[];
    steps: string[];
    estimatedCostCents?: number;
    riskLevel?: "low" | "medium" | "high" | "critical";
    approvalRequired?: boolean;
    successCriteria: string;
    validated?: boolean;
  }): Promise<BusinessPlaybookRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    if (!params.slug.trim() || !params.title.trim() || params.steps.length === 0) {
      throw new ValidationError("Playbook slug, title, and at least one step are required");
    }

    const id = randomUUID();
    const nowIso = new Date().toISOString();
    const version = params.version ?? 1;
    const estimatedCostCents = params.estimatedCostCents ?? 0;
    const riskLevel = params.riskLevel ?? "medium";
    const approvalRequired = params.approvalRequired ?? true;
    const validated = params.validated ?? false;

    await this.db.query(
      `INSERT INTO business_playbooks (
         id, workspace_id, slug, title, category, version,
         preconditions_json, steps_json, estimated_cost_cents,
         risk_level, approval_required, success_criteria, validated,
         created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        id,
        params.workspaceId,
        params.slug.trim().toLowerCase(),
        params.title.trim(),
        params.category,
        version,
        JSON.stringify(params.preconditions),
        JSON.stringify(params.steps),
        estimatedCostCents,
        riskLevel,
        approvalRequired,
        params.successCriteria.trim(),
        validated,
        nowIso,
        nowIso,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      slug: params.slug.trim().toLowerCase(),
      title: params.title.trim(),
      category: params.category,
      version,
      preconditions: params.preconditions,
      steps: params.steps,
      estimatedCostCents,
      riskLevel,
      approvalRequired,
      successCriteria: params.successCriteria.trim(),
      validated,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  public async listPlaybooks(params: {
    workspaceId: string;
    actorUserId: string;
    limit?: number;
    offset?: number;
  }): Promise<BusinessPlaybookRecord[]> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const page = clampPagination(params.limit, params.offset);
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      slug: string;
      title: string;
      category: PlaybookCategory;
      version: number | string;
      preconditions_json: unknown;
      steps_json: unknown;
      estimated_cost_cents: number | string;
      risk_level: "low" | "medium" | "high" | "critical";
      approval_required: boolean | number;
      success_criteria: string;
      validated: boolean | number;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, workspace_id, slug, title, category, version, preconditions_json, steps_json, estimated_cost_cents, risk_level, approval_required, success_criteria, validated, created_at, updated_at FROM business_playbooks WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT $2 OFFSET $3`,
      [params.workspaceId, page.limit, page.offset],
    );

    return res.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      slug: row.slug,
      title: row.title,
      category: row.category,
      version: Number(row.version),
      preconditions: parseJsonStringArray(row.preconditions_json),
      steps: parseJsonStringArray(row.steps_json),
      estimatedCostCents: Number(row.estimated_cost_cents),
      riskLevel: row.risk_level,
      approvalRequired: Boolean(row.approval_required),
      successCriteria: row.success_criteria,
      validated: Boolean(row.validated),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  public async triageIdea(params: {
    workspaceId: string;
    actorUserId: string;
    ideaId: string;
    triageStatus: IdeaTriageStatus;
    attachedProjectId?: string | null;
  }): Promise<IdeaInboxRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const existingRes = await this.db.query<{
      id: string;
      workspace_id: string;
      title: string;
      normalized_title: string;
      description: string;
      business_area: string;
      source_channel: IdeaSourceChannel;
      priority: "low" | "normal" | "high" | "critical";
      duplicate_of_id: string | null;
      created_by: string;
      created_at: string;
    }>(
      `SELECT id, workspace_id, title, normalized_title, description, business_area,
              source_channel, priority, duplicate_of_id, created_by, created_at
       FROM idea_inbox WHERE id = $1 AND workspace_id = $2`,
      [params.ideaId, params.workspaceId],
    );
    const row = existingRes.rows[0];
    if (!row) {
      throw new NotFoundError("Idea not found in workspace");
    }
    const nowIso = new Date().toISOString();
    const attachedProjectId = params.attachedProjectId ?? null;
    await this.db.query(
      `UPDATE idea_inbox SET triage_status = $1, attached_project_id = $2, updated_at = $3
       WHERE id = $4 AND workspace_id = $5`,
      [params.triageStatus, attachedProjectId, nowIso, params.ideaId, params.workspaceId],
    );

    return {
      id: row.id,
      workspaceId: row.workspace_id,
      title: row.title,
      normalizedTitle: row.normalized_title,
      description: row.description,
      businessArea: row.business_area,
      sourceChannel: row.source_channel,
      priority: row.priority,
      triageStatus: params.triageStatus,
      attachedProjectId,
      duplicateOfId: row.duplicate_of_id,
      createdBy: row.created_by,
      createdAt: String(row.created_at),
      updatedAt: nowIso,
    };
  }

  // --------------------------------------------------------------------------
  // Section 7: Transparent Portfolio Prioritization Engine
  // --------------------------------------------------------------------------

  public rankPortfolioOpportunities(items: readonly PortfolioPriorityItem[]): RankedPortfolioPriority[] {
    return items
      .map((item) => {
        // Documented deterministic formula (never arbitrary AI score):
        // + Verified profit weight (up to 30 pts)
        // + Speed to next sale (up to 20 pts; <= 7 days = 20, <= 30 days = 12, else 5)
        // + Contribution margin % (up to 20 pts)
        // + Evidence quality (up to 15 pts)
        // + Automation potential (up to 15 pts)
        // - Risk penalty (up to -15 pts)
        // - High startup cost penalty (up to -10 pts)
        const profitPts = item.verifiedMonthlyProfitCents > 0
          ? Math.min(30, 15 + Math.round(item.verifiedMonthlyProfitCents / 50_000))
          : 0;
        const speedPts = item.estimatedDaysToNextSale <= 7 ? 20 : item.estimatedDaysToNextSale <= 30 ? 12 : 5;
        const marginPts = Math.min(20, Math.max(0, Math.round(item.contributionMarginPct * 0.25)));
        const evidencePts = Math.min(15, Math.max(0, Math.round(item.evidenceQualityScore * 1.5)));
        const autoPts = Math.min(15, Math.max(0, Math.round(item.automationPotentialScore * 1.5)));
        const riskPenalty = Math.min(15, Math.max(0, Math.round(item.riskScore * 1.5)));
        const costPenalty = item.startupCostCents > 50_000 ? 10 : item.startupCostCents > 10_000 ? 5 : 0;

        const priorityScore = Math.max(
          0,
          Math.min(100, profitPts + speedPts + marginPts + evidencePts + autoPts - riskPenalty - costPenalty),
        );

        const rationale =
          `profit=${profitPts} + speed=${speedPts} + margin=${marginPts} + evidence=${evidencePts} + automation=${autoPts} - risk=${riskPenalty} - cost=${costPenalty}`;

        return {
          ...item,
          priorityScore,
          rationale,
        };
      })
      .sort((a, b) => b.priorityScore - a.priorityScore);
  }

  // --------------------------------------------------------------------------
  // Section 52 & 53: Unit Economics & 4-Scenario Financial Planning
  // --------------------------------------------------------------------------

  public computeFinancialScenarios(params: {
    baseMonthlyUnits: number;
    averageOrderValueCents: number;
    variableCostPerUnitCents: number;
    baseRefundRatePct: number;
    fixedOperatingExpensesCents: number;
  }): FinancialScenarioOutput[] {
    if (
      !Number.isInteger(params.baseMonthlyUnits) ||
      params.baseMonthlyUnits < 0 ||
      !Number.isInteger(params.averageOrderValueCents) ||
      params.averageOrderValueCents < 0 ||
      !Number.isInteger(params.variableCostPerUnitCents) ||
      params.variableCostPerUnitCents < 0 ||
      !Number.isInteger(params.fixedOperatingExpensesCents) ||
      params.fixedOperatingExpensesCents < 0
    ) {
      throw new ValidationError("Scenario numeric inputs must be non-negative integers");
    }

    const profiles: Array<{
      scenario: "conservative" | "base" | "growth" | "stress";
      volumeMult: number;
      refundAddPct: number;
      costMult: number;
    }> = [
      { scenario: "conservative", volumeMult: 0.6, refundAddPct: 2, costMult: 1.1 },
      { scenario: "base", volumeMult: 1.0, refundAddPct: 0, costMult: 1.0 },
      { scenario: "growth", volumeMult: 1.75, refundAddPct: 0, costMult: 0.95 },
      { scenario: "stress", volumeMult: 0.35, refundAddPct: 5, costMult: 1.25 },
    ];

    return profiles.map((p) => {
      const monthlyUnits = Math.round(params.baseMonthlyUnits * p.volumeMult);
      const variableCostPerUnitCents = Math.round(params.variableCostPerUnitCents * p.costMult);
      const refundRatePct = Math.min(50, Math.max(0, params.baseRefundRatePct + p.refundAddPct));
      const grossRevenueCents = monthlyUnits * params.averageOrderValueCents;
      const refundsCents = Math.round(grossRevenueCents * (refundRatePct / 100));
      const totalVariableCostsCents = monthlyUnits * variableCostPerUnitCents;
      const contributionMarginCents = grossRevenueCents - refundsCents - totalVariableCostsCents;
      const projectedNetProfitCents = contributionMarginCents - params.fixedOperatingExpensesCents;

      return {
        scenario: p.scenario,
        monthlyUnits,
        averageOrderValueCents: params.averageOrderValueCents,
        variableCostPerUnitCents,
        refundRatePct,
        fixedOperatingExpensesCents: params.fixedOperatingExpensesCents,
        grossRevenueCents,
        refundsCents,
        contributionMarginCents,
        projectedNetProfitCents,
        forecastOnlyDisclosure:
          "Scenario projection only — not verified revenue or guaranteed income.",
      };
    });
  }

  // --------------------------------------------------------------------------
  // Section 72: 10-Dimension Commercial Readiness Classification
  // --------------------------------------------------------------------------

  public async evaluateCommercialReadiness(params: {
    workspaceId: string;
    actorUserId: string;
  }): Promise<CommercialReadinessReport> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");

    const [prodRes, funnelRes, orderRes, deliveryRes, playbookRes] = await Promise.all([
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM products WHERE workspace_id = $1 AND checkout_enabled = TRUE`,
        [params.workspaceId],
      ),
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM commercial_funnels
         WHERE workspace_id = $1 AND published = TRUE AND sandbox_checkout_verified = TRUE`,
        [params.workspaceId],
      ),
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM orders WHERE workspace_id = $1 AND status IN ('payment_verified', 'paid')`,
        [params.workspaceId],
      ),
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM delivery_records WHERE workspace_id = $1`,
        [params.workspaceId],
      ),
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM business_playbooks WHERE workspace_id = $1 AND validated = TRUE`,
        [params.workspaceId],
      ),
    ]);

    const activeProductsCount = Number(prodRes.rows[0]?.cnt ?? 0);
    const publishedVerifiedFunnelsCount = Number(funnelRes.rows[0]?.cnt ?? 0);
    const verifiedPaidOrdersCount = Number(orderRes.rows[0]?.cnt ?? 0);
    const deliveryRecordsCount = Number(deliveryRes.rows[0]?.cnt ?? 0);
    const activePlaybooksCount = Number(playbookRes.rows[0]?.cnt ?? 0);

    const productReadiness: ReadinessClassification =
      activeProductsCount > 0 ? "VERIFIED" : "UNVERIFIED";
    const funnelReadiness: ReadinessClassification =
      publishedVerifiedFunnelsCount > 0 ? "VERIFIED" : "UNVERIFIED";
    const paymentReadiness: ReadinessClassification =
      verifiedPaidOrdersCount > 0 ? "VERIFIED" : activeProductsCount > 0 ? "PARTIALLY_VERIFIED" : "UNVERIFIED";
    const fulfillmentReadiness: ReadinessClassification =
      deliveryRecordsCount > 0 ? "VERIFIED" : "UNVERIFIED";
    const customerSupportReadiness: ReadinessClassification =
      activeProductsCount > 0 ? "PARTIALLY_VERIFIED" : "UNVERIFIED";
    const distributionReadiness: ReadinessClassification =
      publishedVerifiedFunnelsCount > 0 ? "PARTIALLY_VERIFIED" : "UNVERIFIED";
    const financialReadiness: ReadinessClassification =
      verifiedPaidOrdersCount > 0 ? "VERIFIED" : "PARTIALLY_VERIFIED";
    const securityReadiness: ReadinessClassification = "VERIFIED";
    const automationReadiness: ReadinessClassification =
      activePlaybooksCount > 0 ? "VERIFIED" : "PARTIALLY_VERIFIED";
    const operationalReadiness: ReadinessClassification =
      productReadiness === "VERIFIED" &&
      funnelReadiness === "VERIFIED" &&
      paymentReadiness === "VERIFIED" &&
      fulfillmentReadiness === "VERIFIED"
        ? "VERIFIED"
        : "PARTIALLY_VERIFIED";

    const fullyAutonomousReady =
      productReadiness === "VERIFIED" &&
      funnelReadiness === "VERIFIED" &&
      paymentReadiness === "VERIFIED" &&
      fulfillmentReadiness === "VERIFIED" &&
      financialReadiness === "VERIFIED" &&
      securityReadiness === "VERIFIED" &&
      automationReadiness === "VERIFIED" &&
      operationalReadiness === "VERIFIED";

    return {
      workspaceId: params.workspaceId,
      fullyAutonomousReady,
      dimensions: {
        productReadiness,
        funnelReadiness,
        paymentReadiness,
        fulfillmentReadiness,
        customerSupportReadiness,
        distributionReadiness,
        financialReadiness,
        securityReadiness,
        automationReadiness,
        operationalReadiness,
      },
      evidenceSummary: {
        activeProductsCount,
        publishedVerifiedFunnelsCount,
        verifiedPaidOrdersCount,
        deliveryRecordsCount,
        activePlaybooksCount,
      },
      evaluatedAt: new Date().toISOString(),
    };
  }

  // --------------------------------------------------------------------------
  // Section 65: Concise Weekly Executive Portfolio Review
  // --------------------------------------------------------------------------

  public async generateWeeklyExecutiveReview(params: {
    workspaceId: string;
    actorUserId: string;
  }): Promise<{
    workspaceId: string;
    operatingStage: BusinessOperatingStage;
    verifiedNetProfitCents: number;
    verifiedRevenueCents: number;
    nextMilestone: string;
    remainingGapToNextMilestoneCents: number;
    activeVenturesCount: number;
    capturedIdeasCount: number;
    artCollectionsCount: number;
    validatedPlaybooksCount: number;
    fullyAutonomousReady: boolean;
    recommendedPriorityActions: string[];
    generatedAt: string;
  }> {
    const [report, readiness] = await Promise.all([
      this.getWealthCenterReport(params),
      this.evaluateCommercialReadiness(params),
    ]);
    const nextMs = report.milestones.find((m) => !m.achieved) ?? report.milestones[0]!;
    const recommendedPriorityActions: string[] = [];

    if (report.verifiedFinancials.netProfitCents <= 0) {
      recommendedPriorityActions.push(
        "P0: Close and verify the first profitable sale before expanding new venture spend.",
      );
    }
    if (readiness.dimensions.funnelReadiness !== "VERIFIED") {
      recommendedPriorityActions.push(
        "P0: Complete sandbox checkout verification and publish at least one verified commercial funnel.",
      );
    }
    if (readiness.dimensions.fulfillmentReadiness !== "VERIFIED") {
      recommendedPriorityActions.push(
        "P1: Record verified delivery manifest evidence for active customer fulfillment.",
      );
    }
    if (recommendedPriorityActions.length === 0) {
      recommendedPriorityActions.push(
        `Advance verified profitable operations toward ${nextMs.label} within authorized budget caps.`,
      );
    }

    return {
      workspaceId: params.workspaceId,
      operatingStage: report.operatingStage,
      verifiedNetProfitCents: report.verifiedFinancials.netProfitCents,
      verifiedRevenueCents: report.verifiedFinancials.collectedRevenueCents,
      nextMilestone: nextMs.label,
      remainingGapToNextMilestoneCents: nextMs.remainingGapCents,
      activeVenturesCount: report.activeVenturesCount,
      capturedIdeasCount: report.capturedIdeasCount,
      artCollectionsCount: report.artCollectionsCount,
      validatedPlaybooksCount: report.validatedPlaybooksCount,
      fullyAutonomousReady: readiness.fullyAutonomousReady,
      recommendedPriorityActions,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * APEX OMNI 12.0 Section 17: Trinity World Intelligence — Licensed Commercial Geo-Market Advisory.
   * Evaluates explicitly licensed commercial market layers, strictly blocks unlicensed datasets
   * and prohibited private-person surveillance layers (403), and ranks markets by demand-to-cost.
   */
  public async analyzeWorldIntelligenceMarkets(params: {
    workspaceId: string;
    actorUserId: string;
    layers: Array<{
      layerId: string;
      source: string;
      license: string;
      commercialUsePermitted: boolean;
      category:
        | "market_demand"
        | "regional_economics"
        | "public_logistics"
        | "public_weather"
        | "authorized_locations"
        | "private_person_tracking"
        | "identity_surveillance"
        | "unauthorized_camera";
      freshnessIso: string;
      region: string;
      demandScore: number;
      operatingCostIndex: number;
    }>;
  }): Promise<{
    workspaceId: string;
    advisoryOnly: true;
    layersEvaluated: number;
    rankedMarkets: Array<{
      region: string;
      layerId: string;
      source: string;
      license: string;
      freshnessIso: string;
      demandScore: number;
      operatingCostIndex: number;
      opportunityRatio: number;
    }>;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    if (!params.layers || params.layers.length === 0) {
      throw new ValidationError("At least one licensed commercial geography layer is required");
    }

    const prohibitedCategories = new Set([
      "private_person_tracking",
      "identity_surveillance",
      "unauthorized_camera",
    ]);

    for (const layer of params.layers) {
      if (prohibitedCategories.has(layer.category)) {
        throw new PolicyBlockedError(
          `World Intelligence strictly prohibits invasive/surveillance layer category "${layer.category}" (Section 17)`,
          "APPROVAL_REQUIRED",
          403,
        );
      }
      if (!layer.commercialUsePermitted) {
        throw new PolicyBlockedError(
          `World Intelligence layer "${layer.layerId}" (${layer.license}) does not permit commercial use (Section 17)`,
          "APPROVAL_REQUIRED",
          403,
        );
      }
      if (layer.operatingCostIndex <= 0) {
        throw new ValidationError(`Layer "${layer.layerId}" operatingCostIndex must be > 0`);
      }
    }

    const rankedMarkets = params.layers
      .map((l) => ({
        region: l.region.trim(),
        layerId: l.layerId.trim(),
        source: l.source.trim(),
        license: l.license.trim(),
        freshnessIso: l.freshnessIso,
        demandScore: l.demandScore,
        operatingCostIndex: l.operatingCostIndex,
        opportunityRatio: Number((l.demandScore / l.operatingCostIndex).toFixed(2)),
      }))
      .sort((a, b) => b.opportunityRatio - a.opportunityRatio);

    return {
      workspaceId: params.workspaceId,
      advisoryOnly: true,
      layersEvaluated: rankedMarkets.length,
      rankedMarkets,
    };
  }

  /**
   * APEX OMNI 12.0 Section 28: Business Digital Twin & Strategy Simulator.
   * Pure deterministic financial modeling comparing conservative, baseline, and optimistic
   * scenarios. Explicitly exposes all assumptions and never fabricates historical sales.
   */
  public async simulateBusinessDigitalTwin(params: {
    workspaceId: string;
    actorUserId: string;
    offerName: string;
    unitPriceCents: number;
    monthlyTraffic: number;
    baseConversionRatePct: number;
    cacCents: number;
    refundRatePct: number;
    paymentFeeRatePct: number;
    directDeliveryCostCents: number;
    monthlyFixedOperatingCents: number;
  }): Promise<{
    workspaceId: string;
    offerName: string;
    simulationOnlyDisclosure: string;
    scenarios: Array<{
      scenario: "conservative" | "baseline" | "optimistic";
      conversionRatePct: number;
      estimatedMonthlyOrders: number;
      grossRevenueCents: number;
      refundsCents: number;
      paymentFeesCents: number;
      directAndAcquisitionCostCents: number;
      contributionMarginCents: number;
      netMonthlyCashFlowCents: number;
      profitable: boolean;
    }>;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    if (params.unitPriceCents <= 0 || params.monthlyTraffic < 0) {
      throw new ValidationError("unitPriceCents must be > 0 and monthlyTraffic must be >= 0");
    }

    const multipliers: Array<{ name: "conservative" | "baseline" | "optimistic"; factor: number }> = [
      { name: "conservative", factor: 0.6 },
      { name: "baseline", factor: 1.0 },
      { name: "optimistic", factor: 1.35 },
    ];

    const scenarios = multipliers.map(({ name, factor }) => {
      const conversionRatePct = Number((params.baseConversionRatePct * factor).toFixed(2));
      const estimatedMonthlyOrders = Math.floor((params.monthlyTraffic * conversionRatePct) / 100);
      const grossRevenueCents = estimatedMonthlyOrders * params.unitPriceCents;
      const refundsCents = Math.round((grossRevenueCents * params.refundRatePct) / 100);
      const paymentFeesCents = Math.round((grossRevenueCents * params.paymentFeeRatePct) / 100);
      const directAndAcquisitionCostCents =
        estimatedMonthlyOrders * (params.directDeliveryCostCents + params.cacCents);
      const contributionMarginCents =
        grossRevenueCents - refundsCents - paymentFeesCents - directAndAcquisitionCostCents;
      const netMonthlyCashFlowCents = contributionMarginCents - params.monthlyFixedOperatingCents;

      return {
        scenario: name,
        conversionRatePct,
        estimatedMonthlyOrders,
        grossRevenueCents,
        refundsCents,
        paymentFeesCents,
        directAndAcquisitionCostCents,
        contributionMarginCents,
        netMonthlyCashFlowCents,
        profitable: netMonthlyCashFlowCents > 0,
      };
    });

    return {
      workspaceId: params.workspaceId,
      offerName: params.offerName.trim(),
      simulationOnlyDisclosure:
        "Deterministic scenario projection only; does not represent verified revenue, actual sales history, or guaranteed outcomes.",
      scenarios,
    };
  }
}
