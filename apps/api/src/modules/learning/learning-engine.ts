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
    regressionScore?: number;
    maxRegressionScore?: number;
    now?: Date;
  }): Promise<{ experimentId: string; winner: "champion" | "challenger" | "inconclusive"; status: "concluded"; guardrailsPassed: boolean }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const existing = await this.db.query<{ id: string }>(
      "SELECT id FROM experiments WHERE id = $1 AND workspace_id = $2",
      [params.experimentId, params.workspaceId],
    );
    if (!existing.rows[0]) {
      throw new NotFoundError(`Experiment ${params.experimentId} not found`);
    }

    const guardrailsPassed = (params.regressionScore ?? 0) <= (params.maxRegressionScore ?? 0);
    let winner: "champion" | "challenger" | "inconclusive" = "inconclusive";
    if (!guardrailsPassed) {
      winner = "champion";
    } else if (params.sampleSize >= 20) {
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

    return { experimentId: params.experimentId, winner, status: "concluded", guardrailsPassed };
  }

  /**
   * Approval-gated apply (B-009/D-021): only owner/admin, only concluded
   * challenger experiments or skill_proposed learnings, never governance/finance.
   * Applying records status + outbox event; consumers act on the event.
   */
  public async applyLearning(params: {
    workspaceId: string; actorUserId: string; learningId: string;
    approvedByOwner: boolean; experimentId?: string; now?: Date;
  }): Promise<{ learningId: string; status: "applied" }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    if (!params.approvedByOwner) {
      throw new PolicyBlockedError("Applying learning requires explicit owner approval", "APPROVAL_REQUIRED", 403);
    }
    const row = await this.db.query<{ id: string; status: string; touches_governance_or_finance: boolean | number }>(
      "SELECT id, status, touches_governance_or_finance FROM learning_records WHERE id = $1 AND workspace_id = $2",
      [params.learningId, params.workspaceId]);
    const record = row.rows[0];
    if (!record) throw new NotFoundError(`Learning ${params.learningId} not found`);
    if (Boolean(record.touches_governance_or_finance) || record.status === "rejected_policy") {
      throw new PolicyBlockedError("Governance/finance learnings can never auto-apply", "APPROVAL_REQUIRED", 403);
    }
    if (record.status === "applied") return { learningId: params.learningId, status: "applied" };
    if (params.experimentId) {
      const exp = await this.db.query<{ winner: string; status: string; sample_size: number }>(
        "SELECT winner, status, sample_size FROM experiments WHERE id = $1 AND workspace_id = $2",
        [params.experimentId, params.workspaceId]);
      const e = exp.rows[0];
      if (!e || e.status !== "concluded" || e.winner !== "challenger" || Number(e.sample_size) < 20) {
        throw new PolicyBlockedError(
          "Experiment must be concluded with challenger winner and sampleSize>=20 before apply",
          "APPROVAL_REQUIRED", 403);
      }
    }
    await this.db.query("UPDATE learning_records SET status = 'applied' WHERE id = $1 AND workspace_id = $2",
      [params.learningId, params.workspaceId]);
    await this.outbox.enqueue({
      workspaceId: params.workspaceId, eventType: "learning.applied",
      payload: { learningId: params.learningId, experimentId: params.experimentId ?? null,
        appliedBy: params.actorUserId },
      ...(params.now ? { now: params.now } : {}),
    });
    return { learningId: params.learningId, status: "applied" };
  }

  public async rollbackExperiment(params: {
    workspaceId: string; actorUserId: string; experimentId: string;
    approvedByOwner: boolean; reason: string; now?: Date;
  }): Promise<{ experimentId: string; status: "rolled_back" }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    if (!params.approvedByOwner || !params.reason.trim()) {
      throw new PolicyBlockedError("Rollback requires owner approval and reason", "APPROVAL_REQUIRED", 403);
    }
    const res = await this.db.query(
      "UPDATE experiments SET status = 'rolled_back', updated_at = $1 WHERE id = $2 AND workspace_id = $3 AND status = 'concluded'",
      [(params.now ?? new Date()).toISOString(), params.experimentId, params.workspaceId]);
    if (res.rowCount === 0) throw new NotFoundError(`Concluded experiment ${params.experimentId} not found`);
    await this.outbox.enqueue({
      workspaceId: params.workspaceId, eventType: "learning.experiment.rolled_back",
      payload: { experimentId: params.experimentId, reason: params.reason.trim().slice(0, 500) },
      ...(params.now ? { now: params.now } : {}),
    });
    return { experimentId: params.experimentId, status: "rolled_back" };
  }

  public async listLearnings(params: {
    workspaceId: string; actorUserId: string; limit?: number;
  }): Promise<Array<{ id: string; status: string; sourceDomain: string; outcome: string }>> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const res = await this.db.query<{ id: string; status: string; source_domain: string; outcome: string }>(
      `SELECT id, status, source_domain, outcome FROM learning_records
       WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [params.workspaceId, Math.max(1, Math.min(100, Math.floor(params.limit ?? 25)))]);
    return res.rows.map((r) => ({ id: r.id, status: r.status, sourceDomain: r.source_domain, outcome: r.outcome }));
  }

  /**
   * APEX OMNI 12.0 Section 23: Creative Taste Learning & Hill-Climbing (Per-Business Isolated).
   * Persists brand-isolated creative evaluation signals in canonical `learning_records`
   * (never leaking Trinity visual style into Atomé Design, PETWISE, or client workspaces).
   */
  public async recordCreativeTasteSignal(params: {
    workspaceId: string;
    actorUserId: string;
    brandProfile: string;
    assetRef: string;
    decision: "approved" | "rejected";
    hookStrength: number;
    visualConsistency: number;
    productFidelity: number;
    brandFit: number;
    audioQuality: number;
    retentionPct?: number;
    ownerNote?: string;
    now?: Date;
  }): Promise<{
    id: string;
    workspaceId: string;
    brandProfile: string;
    compositeScore: number;
    decision: "approved" | "rejected";
  }> {
    const scores = [
      params.hookStrength,
      params.visualConsistency,
      params.productFidelity,
      params.brandFit,
      params.audioQuality,
    ];
    if (scores.some((s) => !Number.isFinite(s) || s < 0 || s > 100)) {
      throw new ValidationError("Creative taste rubric scores must be between 0 and 100");
    }
    const compositeScore = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
    const payload = {
      type: "creative_taste_signal",
      brandProfile: params.brandProfile.trim(),
      assetRef: params.assetRef.trim(),
      decision: params.decision,
      compositeScore,
      scores: {
        hookStrength: params.hookStrength,
        visualConsistency: params.visualConsistency,
        productFidelity: params.productFidelity,
        brandFit: params.brandFit,
        audioQuality: params.audioQuality,
        retentionPct: params.retentionPct ?? null,
      },
      ownerNote: params.ownerNote?.trim() ?? "",
    };

    const rec = await this.recordLearning({
      workspaceId: params.workspaceId,
      actorUserId: params.actorUserId,
      sourceDomain: "content",
      outcome: params.decision === "approved" ? "success" : "failure",
      observation: JSON.stringify(payload),
      lessonLearned: `${params.brandProfile.trim()} ${params.decision} creative asset (${compositeScore}/100)`,
      proposedAction:
        params.decision === "approved"
          ? `Reinforce ${params.brandProfile.trim()} taste profile (score=${compositeScore})`
          : `Avoid rejected pattern in ${params.brandProfile.trim()} (score=${compositeScore})`,
      touchesGovernanceOrFinance: false,
      evidenceRef: `creative-taste:${params.assetRef.trim()}`,
      ...(params.now ? { now: params.now } : {}),
    });

    return {
      id: rec.id,
      workspaceId: params.workspaceId,
      brandProfile: params.brandProfile.trim(),
      compositeScore,
      decision: params.decision,
    };
  }

  public async getCreativeTasteProfile(params: {
    workspaceId: string;
    actorUserId: string;
    brandProfile?: string;
  }): Promise<{
    workspaceId: string;
    brandProfile: string;
    approvedCount: number;
    rejectedCount: number;
    avgApprovedScore: number | null;
    avgRejectedScore: number | null;
    hillClimbingReady: boolean;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const res = await this.db.query<{ observation: string }>(
      `SELECT observation FROM learning_records
       WHERE workspace_id = $1 AND source_domain = 'content'
       ORDER BY created_at DESC
       LIMIT 200`,
      [params.workspaceId],
    );

    const targetBrand = params.brandProfile?.trim().toLowerCase() || null;
    let approvedSum = 0;
    let approvedCount = 0;
    let rejectedSum = 0;
    let rejectedCount = 0;

    for (const row of res.rows) {
      try {
        const parsed = JSON.parse(row.observation) as {
          type?: string;
          brandProfile?: string;
          decision?: "approved" | "rejected";
          compositeScore?: number;
        };
        if (parsed.type !== "creative_taste_signal") continue;
        if (targetBrand && parsed.brandProfile?.toLowerCase() !== targetBrand) continue;
        if (parsed.decision === "approved") {
          approvedSum += Number(parsed.compositeScore ?? 0);
          approvedCount += 1;
        } else if (parsed.decision === "rejected") {
          rejectedSum += Number(parsed.compositeScore ?? 0);
          rejectedCount += 1;
        }
      } catch {
        // Ignore non-JSON creative learning rows
      }
    }

    return {
      workspaceId: params.workspaceId,
      brandProfile: params.brandProfile?.trim() || "workspace_default",
      approvedCount,
      rejectedCount,
      avgApprovedScore: approvedCount > 0 ? Math.round(approvedSum / approvedCount) : null,
      avgRejectedScore: rejectedCount > 0 ? Math.round(rejectedSum / rejectedCount) : null,
      hillClimbingReady: approvedCount >= 1 && rejectedCount >= 1,
    };
  }
}
