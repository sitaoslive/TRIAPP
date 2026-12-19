import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type LearningDomain =
  | "sales"
  | "content"
  | "campaign"
  | "tool_execution"
  | "regression"
  | "owner_feedback"
  | "profitability"
  | "workflow";

export interface LearningRecord {
  id: string;
  workspaceId: string;
  sourceDomain: LearningDomain;
  outcome: "success" | "failure" | "mixed";
  observation: string;
  lessonLearned: string;
  proposedAction: string;
  touchesGovernanceOrFinance: boolean;
  status: "recorded" | "skill_proposed" | "applied" | "rejected_policy";
  evidenceRef: string;
}

export interface ExperimentRecord {
  id: string;
  workspaceId: string;
  name: string;
  domain: string;
  championRef: string;
  challengerRef: string;
  metricName: string;
  championScore: number;
  challengerScore: number;
  sampleSize: number;
  winner: "pending" | "champion" | "challenger" | "inconclusive";
  status: "running" | "concluded" | "rolled_back";
}

/**
 * Master Directive Part IV Section 7: Continuous Learning & Champion-vs-Challenger Engine.
 * Enforces: Observe -> Execute -> Measure -> Evaluate -> Learn -> Improve -> Validate.
 * Strictly forbids learning from silently modifying core permissions, financial limits, or security policies.
 */
export class ContinuousLearningEngine {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly outbox: EventOutboxService;

  public constructor(deps: {
    db: DatabaseClient;
    workspaces: WorkspaceService;
    outbox: EventOutboxService;
  }) {
    this.db = deps.db;
    this.workspaces = deps.workspaces;
    this.outbox = deps.outbox;
  }

  public async recordLearning(params: {
    workspaceId: string;
    actorUserId: string;
    sourceDomain: LearningDomain;
    outcome: "success" | "failure" | "mixed";
    observation: string;
    lessonLearned: string;
    proposedAction: string;
    touchesGovernanceOrFinance: boolean;
    evidenceRef: string;
    now?: Date;
  }): Promise<LearningRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    if (!params.observation.trim() || !params.lessonLearned.trim() || !params.evidenceRef.trim()) {
      throw new ValidationError("observation, lessonLearned, and evidenceRef are required");
    }

    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    const status = params.touchesGovernanceOrFinance
      ? "rejected_policy"
      : params.outcome === "success"
        ? "skill_proposed"
        : "recorded";

    await this.db.query(
      `INSERT INTO learning_records
        (id, workspace_id, source_domain, outcome, observation, lesson_learned, proposed_action,
         touches_governance_or_finance, status, evidence_ref, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        params.workspaceId,
        params.sourceDomain,
        params.outcome,
        params.observation.trim(),
        params.lessonLearned.trim(),
        params.proposedAction.trim(),
        params.touchesGovernanceOrFinance,
        status,
        params.evidenceRef.trim(),
        nowIso,
      ],
    );

    if (params.touchesGovernanceOrFinance) {
      throw new PolicyBlockedError(
        "Continuous learning cannot modify permissions, financial limits, or security policies (Section 7)",
        "APPROVAL_REQUIRED",
        403,
      );
    }

    await this.outbox.enqueue({
      workspaceId: params.workspaceId,
      eventType: "learning.record.created",
      payload: { learningId: id, sourceDomain: params.sourceDomain, outcome: params.outcome, status },
    });

    return {
      id,
      workspaceId: params.workspaceId,
      sourceDomain: params.sourceDomain,
      outcome: params.outcome,
      observation: params.observation.trim(),
      lessonLearned: params.lessonLearned.trim(),
      proposedAction: params.proposedAction.trim(),
      touchesGovernanceOrFinance: false,
      status,
      evidenceRef: params.evidenceRef.trim(),
    };
  }

  public async createExperiment(params: {
    workspaceId: string;
    actorUserId: string;
    name: string;
    domain: string;
    championRef: string;
    challengerRef: string;
    metricName: string;
    now?: Date;
  }): Promise<ExperimentRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO experiments
        (id, workspace_id, name, domain, champion_ref, challenger_ref, metric_name,
         champion_score, challenger_score, sample_size, winner, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 0, 0, 0, 'pending', 'running', $8, $9)`,
      [
        id,
        params.workspaceId,
        params.name.trim(),
        params.domain.trim(),
        params.championRef.trim(),
        params.challengerRef.trim(),
        params.metricName.trim(),
        nowIso,
        nowIso,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      name: params.name.trim(),
      domain: params.domain.trim(),
      championRef: params.championRef.trim(),
      challengerRef: params.challengerRef.trim(),
      metricName: params.metricName.trim(),
      championScore: 0,
      challengerScore: 0,
      sampleSize: 0,
      winner: "pending",
      status: "running",
    };
  }

  /**
   * Concludes a Champion-vs-Challenger experiment deterministically (requires minimum sampleSize >= 20
   * and >= 5% lift to promote challenger; otherwise inconclusive or champion retained).
   */
  public async evaluateExperiment(params: {
    workspaceId: string;
    actorUserId: string;
    experimentId: string;
    championScore: number;
    challengerScore: number;
    sampleSize: number;
    now?: Date;
  }): Promise<{ experimentId: string; winner: "champion" | "challenger" | "inconclusive"; status: "concluded" }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const existing = await this.db.query<{ id: string }>(
      "SELECT id FROM experiments WHERE id = $1 AND workspace_id = $2",
      [params.experimentId, params.workspaceId],
    );
    if (!existing.rows[0]) {
      throw new NotFoundError(`Experiment ${params.experimentId} not found`);
    }

    let winner: "champion" | "challenger" | "inconclusive" = "inconclusive";
    if (params.sampleSize >= 20) {
      if (params.challengerScore > params.championScore * 1.05) {
        winner = "challenger";
      } else if (params.championScore >= params.challengerScore) {
        winner = "champion";
      }
    }

    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `UPDATE experiments
       SET champion_score = $1, challenger_score = $2, sample_size = $3,
           winner = $4, status = 'concluded', updated_at = $5
       WHERE id = $6 AND workspace_id = $7`,
      [
        params.championScore,
        params.challengerScore,
        params.sampleSize,
        winner,
        nowIso,
        params.experimentId,
        params.workspaceId,
      ],
    );

    return { experimentId: params.experimentId, winner, status: "concluded" };
  }
}
