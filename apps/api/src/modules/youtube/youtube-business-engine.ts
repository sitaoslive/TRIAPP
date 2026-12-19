import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";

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

/**
 * Durable PostgreSQL / SQLite backed YouTube Business Engine (`youtube_production_plans`).
 * Enforces mandatory rights validation (blocking unauthorized viral clip republishing),
 * native ranking editorial structure, and honest forecast-only ad revenue accounting.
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
        true,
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
      rightsValidated: true,
      licenseType: params.licenseType,
      rankingItems,
      revenueStatus: "forecast_only_unverified",
      verifiedAdRevenueCents: 0,
      createdAt,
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
