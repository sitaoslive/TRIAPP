import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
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
 * Durable PostgreSQL / SQLite backed Persistent Goal Engine (`persistent_goals`),
 * Executive Attention Manager & 5-Level Autonomy Governance.
 */
export class GoalAndAutonomyEngine {
  private readonly db: DatabaseClient;

  public constructor(db: DatabaseClient) {
    this.db = db;
  }

  public async createGoal(params: {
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
  }): Promise<PersistentGoal> {
    if (!params.workspaceId.trim() || !params.businessObjective.trim() || !params.targetOutcome.trim()) {
      throw new ValidationError("workspaceId, businessObjective, and targetOutcome are required");
    }
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    const dependencies = params.dependencies.map((d) => d.trim()).filter(Boolean);

    await this.db.query(
      `INSERT INTO persistent_goals
        (id, workspace_id, business_objective, target_outcome, current_baseline, success_metric,
         priority, autonomy_level, dependencies_json, status, progress_pct, supporting_evidence_json,
         next_action, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', 0, '[]', $10, $11, $12)`,
      [
        id,
        params.workspaceId,
        params.businessObjective.trim(),
        params.targetOutcome.trim(),
        params.currentBaseline.trim(),
        params.successMetric.trim(),
        params.priority,
        params.autonomyLevel,
        JSON.stringify(dependencies),
        params.nextAction.trim(),
        nowIso,
        nowIso,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      businessObjective: params.businessObjective.trim(),
      targetOutcome: params.targetOutcome.trim(),
      currentBaseline: params.currentBaseline.trim(),
      successMetric: params.successMetric.trim(),
      priority: params.priority,
      autonomyLevel: params.autonomyLevel,
      dependencies,
      status: "active",
      progressPct: 0,
      supportingEvidence: [],
      nextAction: params.nextAction.trim(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  public async listWorkspaceGoals(workspaceId: string): Promise<PersistentGoal[]> {
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      business_objective: string;
      target_outcome: string;
      current_baseline: string;
      success_metric: string;
      priority: PersistentGoal["priority"];
      autonomy_level: AutonomyModeLevel;
      dependencies_json: string;
      status: PersistentGoal["status"];
      progress_pct: number | string;
      supporting_evidence_json: string;
      next_action: string;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, workspace_id, business_objective, target_outcome, current_baseline, success_metric,
              priority, autonomy_level, dependencies_json, status, progress_pct,
              supporting_evidence_json, next_action, created_at, updated_at
       FROM persistent_goals
       WHERE workspace_id = $1
       ORDER BY created_at DESC`,
      [workspaceId],
    );
    return res.rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      businessObjective: r.business_objective,
      targetOutcome: r.target_outcome,
      currentBaseline: r.current_baseline,
      successMetric: r.success_metric,
      priority: r.priority,
      autonomyLevel: r.autonomy_level,
      dependencies: JSON.parse(r.dependencies_json) as string[],
      status: r.status,
      progressPct: Number(r.progress_pct),
      supportingEvidence: JSON.parse(r.supporting_evidence_json) as string[],
      nextAction: r.next_action,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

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

    if (rank < LEVEL_RANK.L3_DELEGATED_EXTERNAL || !params.hasValidStandingDelegation) {
      throw new PolicyBlockedError(
        "Delegated external action requires L3+ autonomy and a valid bounded standing delegation",
        "APPROVAL_REQUIRED",
        403,
      );
    }
    return { permitted: true, mode: "delegated_external" };
  }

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

  /**
   * Section 30: Durably advance persistent goal progress & evidence across sessions.
   */
  public async updateGoalProgress(params: {
    workspaceId: string;
    goalId: string;
    progressPct: number;
    status: PersistentGoal["status"];
    newEvidence?: string;
    nextAction: string;
    now?: Date;
  }): Promise<PersistentGoal> {
    if (!Number.isInteger(params.progressPct) || params.progressPct < 0 || params.progressPct > 100) {
      throw new ValidationError("progressPct must be an integer between 0 and 100");
    }
    const goals = await this.listWorkspaceGoals(params.workspaceId);
    const existing = goals.find((g) => g.id === params.goalId);
    if (!existing) {
      throw new ValidationError(`Persistent goal not found: ${params.goalId}`);
    }
    const evidence = [...existing.supportingEvidence];
    if (params.newEvidence?.trim()) {
      evidence.push(params.newEvidence.trim());
    }
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `UPDATE persistent_goals
       SET progress_pct = $1, status = $2, supporting_evidence_json = $3, next_action = $4, updated_at = $5
       WHERE id = $6 AND workspace_id = $7`,
      [
        params.progressPct,
        params.status,
        JSON.stringify(evidence),
        params.nextAction.trim(),
        nowIso,
        params.goalId,
        params.workspaceId,
      ],
    );
    return {
      ...existing,
      progressPct: params.progressPct,
      status: params.status,
      supportingEvidence: evidence,
      nextAction: params.nextAction.trim(),
      updatedAt: nowIso,
    };
  }

  /**
   * Section 64: Profit-First Mission Prioritization.
   * Ranks candidate missions by risk-adjusted expected contribution profit per day and cost efficiency.
   */
  public rankCandidateMissionsByProfitFirst(
    candidates: Array<{
      missionKey: string;
      expectedContributionProfitCents: number;
      estimatedCostCents: number;
      timeToOutcomeDays: number;
      confidence: number;
      riskScore: number;
      hasVerifiedRevenueEvidence: boolean;
    }>,
  ) {
    return [...candidates]
      .map((c) => {
        const safeDays = Math.max(1, c.timeToOutcomeDays);
        const safeRisk = Math.max(1, Math.min(10, c.riskScore));
        const evidenceMultiplier = c.hasVerifiedRevenueEvidence ? 1.5 : 1.0;
        const netExpectedCents = Math.round(
          c.expectedContributionProfitCents * c.confidence - c.estimatedCostCents,
        );
        const priorityScore = Math.round(
          ((netExpectedCents / safeDays) * evidenceMultiplier) / safeRisk,
        );
        return {
          ...c,
          netExpectedCents,
          priorityScore,
        };
      })
      .sort((a, b) => b.priorityScore - a.priorityScore);
  }
}
