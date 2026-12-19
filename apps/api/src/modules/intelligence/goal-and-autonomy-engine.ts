import { randomUUID } from "node:crypto";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";

export type AutonomyModeLevel =
  | "L0_OBSERVE"
  | "L1_PREPARE"
  | "L2_EXECUTE_INTERNAL"
  | "L3_DELEGATED_EXTERNAL"
  | "L4_CONTINUOUS_MANAGED";

export type ActionCategory =
  | "autonomous_internal"
  | "delegated_external"
  | "approval_required"
  | "prohibited";

export type AttentionCategory =
  | "critical_decision"
  | "urgent_operational"
  | "important_opportunity"
  | "financial_issue"
  | "approval_needed"
  | "completed_work"
  | "routine_info";

export interface PersistentGoal {
  id: string;
  workspaceId: string;
  businessObjective: string;
  targetOutcome: string;
  currentBaseline: string;
  successMetric: string;
  priority: "low" | "medium" | "high" | "critical";
  autonomyLevel: AutonomyModeLevel;
  dependencies: string[];
  status: "active" | "completed" | "blocked" | "paused";
  progressPct: number;
  supportingEvidence: string[];
  nextAction: string;
  createdAt: string;
  updatedAt: string;
}

export interface AttentionTriageDecision {
  category: AttentionCategory;
  deliveryMode: "immediate_push" | "bundle_in_briefing";
  suppressedByQuietHours: boolean;
  reason: string;
}

const LEVEL_RANK: Record<AutonomyModeLevel, number> = {
  L0_OBSERVE: 0,
  L1_PREPARE: 1,
  L2_EXECUTE_INTERNAL: 2,
  L3_DELEGATED_EXTERNAL: 3,
  L4_CONTINUOUS_MANAGED: 4,
};

/**
 * Part IV Sections 30, 31, 33 & 34:
 * Persistent Goal Engine, Executive Attention Manager & 5-Level Autonomy Governance.
 */
export class GoalAndAutonomyEngine {
  private readonly goals = new Map<string, PersistentGoal>();

  public createGoal(params: {
    workspaceId: string;
    businessObjective: string;
    targetOutcome: string;
    currentBaseline: string;
    successMetric: string;
    priority: PersistentGoal["priority"];
    autonomyLevel: AutonomyModeLevel;
    dependencies: string[];
    nextAction: string;
    now?: Date;
  }): PersistentGoal {
    if (!params.workspaceId.trim() || !params.businessObjective.trim() || !params.targetOutcome.trim()) {
      throw new ValidationError("workspaceId, businessObjective, and targetOutcome are required");
    }
    const nowIso = (params.now ?? new Date()).toISOString();
    const goal: PersistentGoal = {
      id: randomUUID(),
      workspaceId: params.workspaceId,
      businessObjective: params.businessObjective.trim(),
      targetOutcome: params.targetOutcome.trim(),
      currentBaseline: params.currentBaseline.trim(),
      successMetric: params.successMetric.trim(),
      priority: params.priority,
      autonomyLevel: params.autonomyLevel,
      dependencies: params.dependencies.map((d) => d.trim()).filter(Boolean),
      status: "active",
      progressPct: 0,
      supportingEvidence: [],
      nextAction: params.nextAction.trim(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.goals.set(goal.id, goal);
    return goal;
  }

  public listWorkspaceGoals(workspaceId: string): PersistentGoal[] {
    return Array.from(this.goals.values()).filter((g) => g.workspaceId === workspaceId);
  }

  /**
   * Part IV Section 33 & 34: Enforce action authorization against workspace autonomy level.
   */
  public authorizeAction(params: {
    workspaceAutonomyLevel: AutonomyModeLevel;
    actionCategory: ActionCategory;
    hasValidStandingDelegation: boolean;
    hasExplicitOwnerApproval: boolean;
  }): { permitted: true; mode: string } {
    if (params.actionCategory === "prohibited") {
      throw new PolicyBlockedError(
        "Action is strictly prohibited under Trinity constitutional policy",
        "APPROVAL_REQUIRED",
        403,
      );
    }

    if (params.actionCategory === "approval_required") {
      if (!params.hasExplicitOwnerApproval) {
        throw new PolicyBlockedError(
          "Action requires explicit owner approval before execution",
          "APPROVAL_REQUIRED",
          403,
        );
      }
      return { permitted: true, mode: "explicit_owner_approval" };
    }

    const rank = LEVEL_RANK[params.workspaceAutonomyLevel];
    if (params.actionCategory === "autonomous_internal") {
      if (rank < LEVEL_RANK.L2_EXECUTE_INTERNAL) {
        throw new PolicyBlockedError(
          `Workspace autonomy level ${params.workspaceAutonomyLevel} permits observation/preparation only`,
          "APPROVAL_REQUIRED",
          403,
        );
      }
      return { permitted: true, mode: "autonomous_internal" };
    }

    // delegated_external
    if (rank < LEVEL_RANK.L3_DELEGATED_EXTERNAL || !params.hasValidStandingDelegation) {
      throw new PolicyBlockedError(
        "Delegated external action requires L3+ autonomy and a valid bounded standing delegation",
        "APPROVAL_REQUIRED",
        403,
      );
    }
    return { permitted: true, mode: "delegated_external" };
  }

  /**
   * Part IV Section 31: Executive Attention Management with quiet-hour respect.
   * Bundles routine updates into briefings so the owner is never spammed.
   */
  public triageAttentionItem(params: {
    category: AttentionCategory;
    isQuietHours: boolean;
  }): AttentionTriageDecision {
    const isUrgent =
      params.category === "critical_decision" ||
      params.category === "urgent_operational" ||
      params.category === "financial_issue";

    if (params.category === "routine_info" || params.category === "completed_work") {
      return {
        category: params.category,
        deliveryMode: "bundle_in_briefing",
        suppressedByQuietHours: false,
        reason: "Routine/completed updates are bundled into morning/evening executive briefings",
      };
    }

    if (params.isQuietHours && !isUrgent) {
      return {
        category: params.category,
        deliveryMode: "bundle_in_briefing",
        suppressedByQuietHours: true,
        reason: "Deferred to next owner briefing due to active quiet hours",
      };
    }

    return {
      category: params.category,
      deliveryMode: "immediate_push",
      suppressedByQuietHours: false,
      reason: isUrgent
        ? "Urgent financial/operational/critical decision requires immediate owner visibility"
        : "Actionable approval or opportunity outside quiet hours",
    };
  }
}
