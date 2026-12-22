import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";

export type YouTubePipelineStage =
  | "market_research"
  | "channel_strategy"
  | "topic_qualification"
  | "rights_validation"
  | "script"
  | "storyboard"
  | "media_generation"
  | "voice"
  | "editing"
  | "thumbnail"
  | "sentinel_verification"
  | "scheduling"
  | "publication_confirmed"
  | "analytics"
  | "learning";

export type AssetLicenseType = "original_trinity" | "licensed_stock" | "public_domain" | "unauthorized_viral_clip";

export interface YouTubeRightsEvidence {
  evidenceSha256: string;
  provenanceSource: string;
  verifiedBy: string;
}

export interface YouTubeProductionPlan {
  id: string;
  workspaceId: string;
  channelHandle: string;
  format: "educational_faceless" | "original_ranking_editorial" | "product_showcase";
  topic: string;
  stage: YouTubePipelineStage;
  rightsValidated: boolean;
  licenseType: AssetLicenseType;
  rankingItems: Array<{ rank: number; title: string; commentaryHook: string }>;
  revenueStatus: "forecast_only_unverified";
  verifiedAdRevenueCents: 0;
  createdAt: string;
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

const STAGE_ORDER: readonly YouTubePipelineStage[] = [
  "market_research",
  "channel_strategy",
  "topic_qualification",
  "rights_validation",
  "script",
  "storyboard",
  "media_generation",
  "voice",
  "editing",
  "thumbnail",
  "sentinel_verification",
  "scheduling",
  "publication_confirmed",
  "analytics",
  "learning",
];

/** Asset-level rights evidence check, shared with the upload-ready package builder. */
export function isValidYouTubeRightsEvidence(evidence?: YouTubeRightsEvidence): boolean {
  if (!evidence) return false;
  return (
    SHA256_HEX_RE.test(evidence.evidenceSha256.trim()) &&
    evidence.provenanceSource.trim().length >= 5 &&
    evidence.verifiedBy.trim().length >= 3
  );
}

/**
 * Durable PostgreSQL / SQLite backed YouTube Business Engine (`youtube_production_plans`).
 * APEX OMNI 12.0 Section 18: Enforces mandatory asset-level rights evidence (never
 * classifying rights as verified solely from a caller-provided license type), blocks
 * unauthorized viral clip republishing, and enforces stage-gated pipeline progression.
 */
export class YouTubeBusinessEngine {
  private readonly db: DatabaseClient;

  public constructor(db: DatabaseClient) {
    this.db = db;
  }

  public async createOriginalProductionPlan(params: {
    workspaceId: string;
    channelHandle: string;
    format: YouTubeProductionPlan["format"];
    topic: string;
    licenseType: AssetLicenseType;
    rightsEvidence?: YouTubeRightsEvidence;
    rankingTopics?: string[];
    now?: Date;
  }): Promise<YouTubeProductionPlan> {
    if (!params.workspaceId.trim() || !params.channelHandle.trim() || !params.topic.trim()) {
      throw new ValidationError("workspaceId, channelHandle, and topic are required");
    }

    if (params.licenseType === "unauthorized_viral_clip") {
      throw new PolicyBlockedError(
        "YouTube rights validation failed: downloading and republishing unauthorized viral clips is strictly prohibited (Part 18 Section 23)",
        "APPROVAL_REQUIRED",
        403,
      );
    }

    if (params.rightsEvidence && !isValidYouTubeRightsEvidence(params.rightsEvidence)) {
      throw new ValidationError(
        "rightsEvidence must include a valid 64-hex evidenceSha256, provenanceSource (>= 5 chars), and verifiedBy (>= 3 chars)",
      );
    }

    // Section 18: Never mark rightsValidated=true solely from caller-provided licenseType.
    const rightsValidated = isValidYouTubeRightsEvidence(params.rightsEvidence);

    const rankingItems =
      params.format === "original_ranking_editorial"
        ? (params.rankingTopics && params.rankingTopics.length > 0
            ? params.rankingTopics
            : ["Criteria & Methodology", "Top Contender Analysis", "Final Original Verdict"]
          ).map((title, idx, arr) => ({
            rank: arr.length - idx,
            title: title.trim(),
            commentaryHook: `Original Trinity editorial commentary & breakdown for "${title.trim()}"`,
          }))
        : [];

    const id = randomUUID();
    const createdAt = (params.now ?? new Date()).toISOString();

    await this.db.query(
      `INSERT INTO youtube_production_plans
        (id, workspace_id, channel_handle, format, topic, stage, rights_validated,
         license_type, ranking_items_json, revenue_status, verified_ad_revenue_cents, created_at)
       VALUES ($1, $2, $3, $4, $5, 'rights_validation', $6, $7, $8, 'forecast_only_unverified', 0, $9)`,
      [
        id,
        params.workspaceId,
        params.channelHandle.trim(),
        params.format,
        params.topic.trim(),
        rightsValidated,
        params.licenseType,
        JSON.stringify(rankingItems),
        createdAt,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      channelHandle: params.channelHandle.trim(),
      format: params.format,
      topic: params.topic.trim(),
      stage: "rights_validation",
      rightsValidated,
      licenseType: params.licenseType,
      rankingItems,
      revenueStatus: "forecast_only_unverified",
      verifiedAdRevenueCents: 0,
      createdAt,
    };
  }

  /**
   * Section 18: Independently verify asset-level rights evidence on an existing production plan.
   */
  public async verifyProductionRights(params: {
    workspaceId: string;
    planId: string;
    evidence: YouTubeRightsEvidence;
  }): Promise<YouTubeProductionPlan> {
    if (!isValidYouTubeRightsEvidence(params.evidence)) {
      throw new ValidationError(
        "Valid asset-level rights evidence (64-hex SHA-256, provenanceSource, verifiedBy) is required",
      );
    }
    const existing = await this.getPlan(params.workspaceId, params.planId);
    if (existing.licenseType === "unauthorized_viral_clip") {
      throw new PolicyBlockedError(
        "Cannot verify rights for unauthorized viral clips",
        "APPROVAL_REQUIRED",
        403,
      );
    }
    await this.db.query(
      `UPDATE youtube_production_plans
       SET rights_validated = $1
       WHERE id = $2 AND workspace_id = $3`,
      [true, params.planId, params.workspaceId],
    );
    return { ...existing, rightsValidated: true };
  }

  /**
   * Section 18: Advance production plan stage while blocking progression past
   * `rights_validation` unless asset-level rights evidence has been verified.
   */
  public async advancePipelineStage(params: {
    workspaceId: string;
    planId: string;
    targetStage: YouTubePipelineStage;
  }): Promise<YouTubeProductionPlan> {
    const plan = await this.getPlan(params.workspaceId, params.planId);
    const currentIdx = STAGE_ORDER.indexOf(plan.stage);
    const targetIdx = STAGE_ORDER.indexOf(params.targetStage);
    if (targetIdx < 0 || targetIdx <= currentIdx) {
      throw new ValidationError(
        `Invalid YouTube pipeline transition from "${plan.stage}" to "${params.targetStage}"`,
      );
    }
    const rightsIdx = STAGE_ORDER.indexOf("rights_validation");
    if (targetIdx > rightsIdx && !plan.rightsValidated) {
      throw new PolicyBlockedError(
        `Cannot advance YouTube plan to "${params.targetStage}" without verified asset-level rights evidence (Section 18)`,
        "APPROVAL_REQUIRED",
        403,
      );
    }
    await this.db.query(
      `UPDATE youtube_production_plans
       SET stage = $1
       WHERE id = $2 AND workspace_id = $3`,
      [params.targetStage, params.planId, params.workspaceId],
    );
    return { ...plan, stage: params.targetStage };
  }

  public async getPlan(workspaceId: string, planId: string): Promise<YouTubeProductionPlan> {
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      channel_handle: string;
      format: YouTubeProductionPlan["format"];
      topic: string;
      stage: YouTubePipelineStage;
      rights_validated: boolean | number;
      license_type: AssetLicenseType;
      ranking_items_json: string;
      created_at: string;
    }>(
      `SELECT id, workspace_id, channel_handle, format, topic, stage, rights_validated,
              license_type, ranking_items_json, created_at
       FROM youtube_production_plans
       WHERE id = $1 AND workspace_id = $2`,
      [planId, workspaceId],
    );
    const r = res.rows[0];
    if (!r) {
      throw new NotFoundError(`YouTube production plan not found: ${planId}`);
    }
    return {
      id: r.id,
      workspaceId: r.workspace_id,
      channelHandle: r.channel_handle,
      format: r.format,
      topic: r.topic,
      stage: r.stage,
      rightsValidated: Boolean(r.rights_validated),
      licenseType: r.license_type,
      rankingItems: JSON.parse(r.ranking_items_json) as YouTubeProductionPlan["rankingItems"],
      revenueStatus: "forecast_only_unverified",
      verifiedAdRevenueCents: 0,
      createdAt: r.created_at,
    };
  }

  public async listWorkspacePlans(workspaceId: string): Promise<YouTubeProductionPlan[]> {
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      channel_handle: string;
      format: YouTubeProductionPlan["format"];
      topic: string;
      stage: YouTubePipelineStage;
      rights_validated: boolean | number;
      license_type: AssetLicenseType;
      ranking_items_json: string;
      created_at: string;
    }>(
      `SELECT id, workspace_id, channel_handle, format, topic, stage, rights_validated,
              license_type, ranking_items_json, created_at
       FROM youtube_production_plans
       WHERE workspace_id = $1
       ORDER BY created_at DESC`,
      [workspaceId],
    );
    return res.rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      channelHandle: r.channel_handle,
      format: r.format,
      topic: r.topic,
      stage: r.stage,
      rightsValidated: Boolean(r.rights_validated),
      licenseType: r.license_type,
      rankingItems: JSON.parse(r.ranking_items_json) as YouTubeProductionPlan["rankingItems"],
      revenueStatus: "forecast_only_unverified",
      verifiedAdRevenueCents: 0,
      createdAt: r.created_at,
    }));
  }
}
