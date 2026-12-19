import { randomUUID } from "node:crypto";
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
 * Part 18 Section 23: Dedicated YouTube Business Engine.
 * Enforces mandatory rights validation (strictly blocking unauthorized viral clip republishing),
 * native ranking editorial structure, and honest forecast-only ad revenue accounting.
 */
export class YouTubeBusinessEngine {
  private readonly plans = new Map<string, YouTubeProductionPlan>();

  public createOriginalProductionPlan(params: {
    workspaceId: string;
    channelHandle: string;
    format: YouTubeProductionPlan["format"];
    topic: string;
    licenseType: AssetLicenseType;
    rankingTopics?: string[];
    now?: Date;
  }): YouTubeProductionPlan {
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

    const plan: YouTubeProductionPlan = {
      id: randomUUID(),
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
      createdAt: (params.now ?? new Date()).toISOString(),
    };

    this.plans.set(plan.id, plan);
    return plan;
  }

  public listWorkspacePlans(workspaceId: string): YouTubeProductionPlan[] {
    return Array.from(this.plans.values()).filter((p) => p.workspaceId === workspaceId);
  }
}
