import { ValidationError } from "../../errors/app-error.js";
import type { CommerceAndFinancialLedger } from "../commerce/commerce-ledger.js";
import type { NeokensHttpAdapter, OmniRouteHttpAdapter } from "../providers/http-adapters.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";
import type { UniversalAgentManager } from "./agent-manager.js";

export type SlashCommandName =
  | "/content-research"
  | "/content-strategy"
  | "/carousel-create"
  | "/video-plan"
  | "/ad-copy"
  | "/product-brief"
  | "/cost-audit"
  | "/provider-health";

export interface SlashCommandDescriptor {
  command: SlashCommandName;
  description: string;
  requiresArgument: boolean;
  requiresOwnerRole: boolean;
  marginalCostCents: 0;
}

export interface SlashCommandExecutionResult {
  command: SlashCommandName;
  workspaceId: string;
  argument: string;
  executedDeterministically: true;
  marginalCostCents: 0;
  summary: string;
  data: Record<string, unknown>;
}

export const SLASH_COMMAND_CATALOG: readonly SlashCommandDescriptor[] = [
  {
    command: "/content-research",
    description: "Generate a structured audience & market research mission brief (zero paid spend until approved).",
    requiresArgument: true,
    requiresOwnerRole: false,
    marginalCostCents: 0,
  },
  {
    command: "/content-strategy",
    description: "Generate a 10-field commercial content strategy brief tied to verified conversion metrics.",
    requiresArgument: true,
    requiresOwnerRole: false,
    marginalCostCents: 0,
  },
  {
    command: "/carousel-create",
    description: "Generate a structured multi-slide social carousel blueprint with visual-bible constraints.",
    requiresArgument: true,
    requiresOwnerRole: false,
    marginalCostCents: 0,
  },
  {
    command: "/video-plan",
    description: "Generate a direct-LTX video storyboard plan (forbids fal.ai, enforces SENTINEL keyframe gate).",
    requiresArgument: true,
    requiresOwnerRole: false,
    marginalCostCents: 0,
  },
  {
    command: "/ad-copy",
    description: "Generate a structured commercial ad-copy framework with claim-verification checks.",
    requiresArgument: true,
    requiresOwnerRole: false,
    marginalCostCents: 0,
  },
  {
    command: "/product-brief",
    description: "Generate a canonical Product Reference identity checklist for visual fidelity preservation.",
    requiresArgument: true,
    requiresOwnerRole: false,
    marginalCostCents: 0,
  },
  {
    command: "/cost-audit",
    description: "Return live deterministic routing cost telemetry and verified P&L for the workspace.",
    requiresArgument: false,
    requiresOwnerRole: true,
    marginalCostCents: 0,
  },
  {
    command: "/provider-health",
    description: "Return live model registry health and OmniRoute/Neokens transport configuration status.",
    requiresArgument: false,
    requiresOwnerRole: false,
    marginalCostCents: 0,
  },
];

/**
 * Prompt 05 Section 73: Deterministic Slash-Command Wrappers.
 * Executes structured creative, financial, and operational commands at Level 1 ($0 marginal cost)
 * before escalating to any paid AI model.
 */
export class SlashCommandEngine {
  private readonly workspaces: WorkspaceService;
  private readonly agentManager: UniversalAgentManager;
  private readonly commerce: CommerceAndFinancialLedger;
  private readonly omniroute: OmniRouteHttpAdapter | undefined;
  private readonly neokens: NeokensHttpAdapter | undefined;

  public constructor(deps: {
    workspaces: WorkspaceService;
    agentManager: UniversalAgentManager;
    commerce: CommerceAndFinancialLedger;
    omniroute?: OmniRouteHttpAdapter;
    neokens?: NeokensHttpAdapter;
  }) {
    this.workspaces = deps.workspaces;
    this.agentManager = deps.agentManager;
    this.commerce = deps.commerce;
    this.omniroute = deps.omniroute;
    this.neokens = deps.neokens;
  }

  public listCommands(): readonly SlashCommandDescriptor[] {
    return SLASH_COMMAND_CATALOG;
  }

  public isSlashCommand(rawInput: string): boolean {
    const trimmed = rawInput.trim();
    if (!trimmed.startsWith("/")) return false;
    const token = trimmed.split(/\s+/)[0]?.toLowerCase();
    return SLASH_COMMAND_CATALOG.some((c) => c.command === token);
  }

  public async execute(params: {
    workspaceId: string;
    actorUserId: string;
    rawCommand: string;
  }): Promise<SlashCommandExecutionResult> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const trimmed = params.rawCommand.trim();
    const spaceIdx = trimmed.indexOf(" ");
    const cmdToken = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
    const argument = spaceIdx === -1 ? "" : trimmed.slice(spaceIdx + 1).trim();

    const descriptor = SLASH_COMMAND_CATALOG.find((c) => c.command === cmdToken);
    if (!descriptor) {
      throw new ValidationError(
        `Unknown slash command "${cmdToken}". Supported: ${SLASH_COMMAND_CATALOG.map((c) => c.command).join(", ")}`,
      );
    }
    if (descriptor.requiresArgument && !argument) {
      throw new ValidationError(`Slash command "${descriptor.command}" requires an argument`);
    }
    if (descriptor.requiresOwnerRole) {
      await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    }

    switch (descriptor.command) {
      case "/content-research":
        return {
          command: descriptor.command,
          workspaceId: params.workspaceId,
          argument,
          executedDeterministically: true,
          marginalCostCents: 0,
          summary: `Prepared deterministic content research brief for "${argument}" (0¢ spent).`,
          data: {
            topic: argument,
            workspaceId: params.workspaceId,
            approvedTools: ["apify_authorized_actors", "internal_memory_search"],
            requiredDeliverables: [
              "audience_pain_points",
              "competitor_positioning_summary",
              "verified_source_urls_with_retrieval_dates",
              "original_creative_angles",
            ],
            policy: "Never copy competitor content; cite all sources with retrieval timestamps.",
          },
        };

      case "/content-strategy":
        return {
          command: descriptor.command,
          workspaceId: params.workspaceId,
          argument,
          executedDeterministically: true,
          marginalCostCents: 0,
          summary: `Prepared 10-field commercial content strategy scaffold for "${argument}".`,
          data: {
            objective: argument,
            workspaceId: params.workspaceId,
            strategyFields: {
              commercialObjective: argument,
              audienceSegment: "pending_brand_profile_binding",
              contentPillar: "authority_and_conversion",
              awarenessStage: "problem_to_solution_aware",
              format: "short_form_video_or_carousel",
              distributionChannel: "ghl_social_planner",
              primaryMetric: "verified_qualified_leads_and_sales",
              claimVerificationRequired: true,
            },
          },
        };

      case "/carousel-create":
        return {
          command: descriptor.command,
          workspaceId: params.workspaceId,
          argument,
          executedDeterministically: true,
          marginalCostCents: 0,
          summary: `Prepared 5-slide carousel blueprint for "${argument}" (0¢ spent).`,
          data: {
            topic: argument,
            workspaceId: params.workspaceId,
            recommendedProviderOrder: ["owner_assisted_chatgpt", "openai_gpt_image_api"],
            slides: [
              { slideNumber: 1, role: "hook", requirement: "Bold visual hook + clear value promise" },
              { slideNumber: 2, role: "problem", requirement: "Name the exact customer pain point" },
              { slideNumber: 3, role: "insight", requirement: "Demonstrate differentiated mechanism" },
              { slideNumber: 4, role: "proof", requirement: "Verified evidence or product showcase" },
              { slideNumber: 5, role: "cta", requirement: "Single clear commercial call to action" },
            ],
            sentinelGateRequired: true,
          },
        };

      case "/video-plan":
        return {
          command: descriptor.command,
          workspaceId: params.workspaceId,
          argument,
          executedDeterministically: true,
          marginalCostCents: 0,
          summary: `Prepared direct-LTX video storyboard plan for "${argument}" (fal.ai forbidden).`,
          data: {
            concept: argument,
            workspaceId: params.workspaceId,
            imageProvider: "openai_gpt_image",
            videoProvider: "ltx_direct",
            forbiddenProviders: ["fal.ai"],
            scenes: [
              { sceneNumber: 1, durationSeconds: 3, purpose: "Visual hook & brand framing" },
              { sceneNumber: 2, durationSeconds: 5, purpose: "Product hero & key benefit demonstration" },
              { sceneNumber: 3, durationSeconds: 4, purpose: "Proof, payoff & commercial CTA" },
            ],
            sentinelKeyframeApprovalRequiredBeforeVideo: true,
          },
        };

      case "/ad-copy":
        return {
          command: descriptor.command,
          workspaceId: params.workspaceId,
          argument,
          executedDeterministically: true,
          marginalCostCents: 0,
          summary: `Prepared commercial ad-copy framework for "${argument}" with claim-verification gate.`,
          data: {
            product: argument,
            workspaceId: params.workspaceId,
            sections: ["hook", "agitation", "mechanism", "verified_proof", "offer", "cta"],
            prohibitedPatterns: [
              "unverified_income_guarantees",
              "fabricated_metrics",
              "unauthorized_testimonials",
            ],
            approvalRequiredBeforePublish: true,
          },
        };

      case "/product-brief":
        return {
          command: descriptor.command,
          workspaceId: params.workspaceId,
          argument,
          executedDeterministically: true,
          marginalCostCents: 0,
          summary: `Prepared Product Reference identity checklist for "${argument}".`,
          data: {
            productName: argument,
            workspaceId: params.workspaceId,
            requiredReferenceAssets: [
              "front_product_photo",
              "packaging_photo",
              "approved_vector_logo",
              "dimensions_and_materials_spec",
            ],
            fidelityRule:
              "Preserve exact shape, label, logo, and proportions; prefer compositing verified photography over generative reconstruction.",
          },
        };

      case "/cost-audit": {
        const dashboard = await this.agentManager.getRoutingDashboard(
          params.workspaceId,
          params.actorUserId,
        );
        const pnl = await this.commerce.computeVerifiedProfitLoss(params.workspaceId);
        return {
          command: descriptor.command,
          workspaceId: params.workspaceId,
          argument,
          executedDeterministically: true,
          marginalCostCents: 0,
          summary: `Audit: ${dashboard.totalDecisions} routing decisions (${Math.round(dashboard.cacheHitRate * 100)}% cache hit), est. AI spend ${dashboard.totalEstimatedCostCents}¢, verified net profit ${pnl.netProfitCents}¢.`,
          data: { routingDashboard: dashboard, verifiedProfitLoss: pnl },
        };
      }

      case "/provider-health": {
        const models = await this.agentManager.listModels();
        const transports = {
          omniroute: this.omniroute
            ? {
                configured: this.omniroute.isConfigured(),
                verifiedModelCount: this.omniroute.listVerifiedModels().length,
              }
            : { configured: false, verifiedModelCount: 0 },
          neokens: this.neokens
            ? {
                configured: this.neokens.isConfigured(),
                verifiedModelCount: this.neokens.listVerifiedModels().length,
              }
            : { configured: false, verifiedModelCount: 0 },
        };
        return {
          command: descriptor.command,
          workspaceId: params.workspaceId,
          argument,
          executedDeterministically: true,
          marginalCostCents: 0,
          summary: `${models.length} models in registry; OmniRoute configured=${transports.omniroute.configured}, Neokens configured=${transports.neokens.configured}.`,
          data: { models, transports },
        };
      }
    }
  }
}
