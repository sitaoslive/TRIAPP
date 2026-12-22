import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { GovernanceService } from "../governance/governance-service.js";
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


export interface LearningAdjustment {
  kind: "prompt_hint" | "routing_preference" | "price_floor_cents" | "workflow_gate";
  /** prompt_hint: text; routing_preference: provider/model; others: numeric string. */
  value: string;
  scope: string;
}

export function parseLearningAdjustment(proposedAction: string): LearningAdjustment | null {
  try {
    const parsed = JSON.parse(proposedAction) as Partial<LearningAdjustment>;
    if (!["prompt_hint", "routing_preference", "price_floor_cents", "workflow_gate"].includes(parsed.kind ?? "")) return null;
    if (typeof parsed.value !== "string" || !parsed.value.trim() || parsed.value.length > 500) return null;
    if (parsed.kind === "price_floor_cents" && !/^\d+$/.test(parsed.value.trim())) return null;
    return { kind: parsed.kind as LearningAdjustment["kind"], value: parsed.value.trim(),
      scope: typeof parsed.scope === "string" && parsed.scope.trim() ? parsed.scope.trim().slice(0, 80) : "workspace" };
  } catch { return null; }
}

export interface SelfImprovementProposal {
  title: string;
  targetRef: string;
  /** Measurable sandbox evidence; all fields required, none fabricated here. */
  evidence: {
    testsPassed: number;
    testsFailed: number;
    regressionScore: number;
    maxRegressionScore: number;
    costDeltaCentsPerDay: number;
    sampleSize: number;
    metricBefore: number;
    metricAfter: number;
    touchesGovernanceOrFinance: boolean;
    rollbackPlan: string;
  };
}

export interface SelfImprovementDecision {
  decision: "eligible_for_owner_approval" | "blocked_guardrails";
  reasons: string[];
  liftPct: number | null;
  autoApplied: false;
}

/**
 * D-021: measurable self-improvement guardrails. Pure evaluation — a proposal
 * is only ever *eligible for owner approval*; this code never applies code,
 * config, pricing, or policy changes by itself.
 */
export function evaluateSelfImprovementProposal(proposal: SelfImprovementProposal): SelfImprovementDecision {
  const e = proposal.evidence;
  const reasons: string[] = [];
  if (!proposal.title.trim() || !proposal.targetRef.trim()) reasons.push("title and targetRef are required");
  if (e.touchesGovernanceOrFinance) reasons.push("governance/finance changes can never self-apply");
  if (!Number.isInteger(e.testsPassed) || e.testsPassed <= 0) reasons.push("passing sandbox tests are required evidence");
  if (!Number.isInteger(e.testsFailed) || e.testsFailed !== 0) reasons.push("zero failed tests must be explicitly measured");
  if (!Number.isInteger(e.sampleSize) || e.sampleSize < 20) reasons.push("sample size must be a measured integer >= 20");
  if (![e.regressionScore, e.maxRegressionScore, e.costDeltaCentsPerDay, e.metricBefore, e.metricAfter].every(Number.isFinite)
      || e.regressionScore < 0 || e.maxRegressionScore < 0) reasons.push("finite measured metrics and nonnegative regression scores are required");
  if (e.testsFailed > 0) reasons.push(`${e.testsFailed} failing test(s) block promotion`);
  if (e.regressionScore > e.maxRegressionScore) reasons.push("regression score exceeds guardrail ceiling");
  if (e.sampleSize < 20) reasons.push("sampleSize >= 20 required for a measurable claim");
  if (e.costDeltaCentsPerDay > 500) reasons.push("cost delta exceeds USD 5/day prepaid ceiling");
  if (!e.rollbackPlan.trim()) reasons.push("rollback plan is required");
  const liftPct = e.metricBefore !== 0
    ? Number((((e.metricAfter - e.metricBefore) / Math.abs(e.metricBefore)) * 100).toFixed(2)) : null;
  if (liftPct === null || liftPct < 5) reasons.push("metric lift >= 5% required (or metricBefore is zero/unmeasurable)");
  return { decision: reasons.length === 0 ? "eligible_for_owner_approval" : "blocked_guardrails",
    reasons, liftPct, autoApplied: false };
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
  private readonly governance: GovernanceService | undefined;

  public constructor(deps: {
    db: DatabaseClient;
    workspaces: WorkspaceService;
    outbox: EventOutboxService;
    governance?: GovernanceService;
  }) {
    this.db = deps.db;
    this.workspaces = deps.workspaces;
    this.outbox = deps.outbox;
    this.governance = deps.governance;
  }

  /** C-008: consumable approval, or test-sandbox boolean only. */
  private async assertOwnerApproval(params: {
    workspaceId: string; actorUserId: string; approvalId?: string;
    approvedByOwner?: boolean; actionType: string; targetId: string;
  }): Promise<void> {
    if (params.approvalId && this.governance) {
      await this.governance.consumeApprovalForExecution({
        workspaceId: params.workspaceId, approvalId: params.approvalId,
        consumedBy: params.actorUserId, actionType: params.actionType,
        targetId: params.targetId,
      });
      return;
    }
    if (!(params.approvedByOwner && process.env.NODE_ENV === "test")) {
      throw new PolicyBlockedError(
        "Owner approval required: supply a consumable approvalId (caller boolean is test-sandbox only)",
        "APPROVAL_REQUIRED", 403);
    }
  }

  /**
   * Internal outbox consumer: learn from a persisted domain event, not a
   * caller's assertion. Fixed summaries intentionally exclude payloads,
   * raw errors, prompts, customer records and credentials.
   * Source identity is scoped, deterministic and replay-safe. Observation
   * is not validation, approval, model training or a runtime adjustment.
   */
  public async observeTrustedOutcome(event: {
    workspaceId: string; eventId: string; eventType: string;
  }, now = new Date()): Promise<{ id: string; inserted: boolean } | null> {
    const definitions = {
      "mission.completed": ["workflow", "success", "A persisted mission reached completion.",
        "Completion is scoped to its recorded evidence; it is not verified market success or revenue.",
        "Compare independent verification and actual outcomes before proposing an adjustment."],
      "nexus.job.completed": ["tool_execution", "success", "NEXUS recorded a completed job.",
        "Inspect independent result verification before treating completion as task quality.",
        "Review execution evidence and compare validated outcomes."],
      "nexus.job.dead_letter": ["regression", "failure", "NEXUS recorded a terminal job failure.",
        "Reproduce and investigate the failure before proposing a repair.",
        "Review the authorized job evidence and add a regression test."],
      "quality.inspection.passed": ["regression", "success", "SENTINEL recorded a passing inspection.",
        "Retain the inspection evidence as a candidate for comparative evaluation.",
        "Review the inspection scope and compare future results."],
      "quality.inspection.failed": ["regression", "failure", "SENTINEL recorded a failed inspection.",
        "A failed inspection requires root-cause analysis; do not promote the result.",
        "Review the inspection evidence and prepare a regression test."],
    } as const;
    if (!Object.hasOwn(definitions, event.eventType)) return null;
    const definition = definitions[event.eventType as keyof typeof definitions];
    const source = await this.db.query<{ event_id: string }>(
      "SELECT event_id FROM event_outbox WHERE workspace_id = $1 AND event_id = $2 AND event_type = $3",
      [event.workspaceId, event.eventId, event.eventType]);
    if (!source.rows[0]) return null;
    const id = "trusted-outcome:" + createHash("sha256")
      .update(JSON.stringify([event.workspaceId, event.eventId, event.eventType])).digest("hex");
    const result = await this.db.query(
      `INSERT INTO learning_records
        (id, workspace_id, source_domain, outcome, observation, lesson_learned, proposed_action,
         touches_governance_or_finance, status, evidence_ref, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'recorded',$9,$10) ON CONFLICT (id) DO NOTHING`,
      [id, event.workspaceId, ...definition, false, `outbox:${event.eventId}`, now.toISOString()]);
    return { id, inserted: result.rowCount === 1 };
  }

  public async listObservedOutcomes(params: { workspaceId: string; actorUserId: string }): Promise<Array<{
    id: string; sourceDomain: string; outcome: string; status: string;
    observation: string; lessonLearned: string; proposedAction: string; evidenceRef: string; createdAt: string;
  }>> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    const result = await this.db.query<{
      id: string; source_domain: string; outcome: string; status: string; observation: string;
      lesson_learned: string; proposed_action: string; evidence_ref: string; created_at: string;
    }>(`SELECT id, source_domain, outcome, status, observation, lesson_learned, proposed_action,
      evidence_ref, created_at FROM learning_records WHERE workspace_id = $1 AND id LIKE 'trusted-outcome:%'
      ORDER BY created_at DESC, id DESC LIMIT 50`, [params.workspaceId]);
    return result.rows.map(row => ({ id: row.id, sourceDomain: row.source_domain,
      outcome: row.outcome, status: row.status, observation: row.observation, lessonLearned: row.lesson_learned,
      proposedAction: row.proposed_action, evidenceRef: row.evidence_ref, createdAt: row.created_at }));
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
    approvalId?: string; approvedByOwner?: boolean; experimentId?: string; now?: Date;
  }): Promise<{ learningId: string; status: "applied" }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    if (params.learningId.startsWith("trusted-outcome:")) {
      throw new PolicyBlockedError("Trusted observations are evidence only; create a separately validated learning proposal", "APPROVAL_REQUIRED", 403);
    }
    await this.assertOwnerApproval({ ...params,
      actionType: "learning.apply", targetId: params.learningId });
    const row = await this.db.query<{ id: string; status: string; touches_governance_or_finance: boolean | number }>(
      "SELECT id, status, touches_governance_or_finance FROM learning_records WHERE id = $1 AND workspace_id = $2",
      [params.learningId, params.workspaceId]);
    const record = row.rows[0];
    if (!record) throw new NotFoundError(`Learning ${params.learningId} not found`);
    if (Boolean(record.touches_governance_or_finance) || record.status === "rejected_policy") {
      throw new PolicyBlockedError("Governance/finance learnings can never auto-apply", "APPROVAL_REQUIRED", 403);
    }
    if (record.status === "applied") return { learningId: params.learningId, status: "applied" };
    const full = await this.db.query<{ proposed_action: string; outcome: string }>(
      "SELECT proposed_action, outcome FROM learning_records WHERE id = $1 AND workspace_id = $2",
      [params.learningId, params.workspaceId]);
    const adjustment = parseLearningAdjustment(full.rows[0]?.proposed_action ?? "");
    if (!params.experimentId && !adjustment) {
      throw new PolicyBlockedError(
        "Apply requires a concluded challenger experiment or a structured adjustment JSON in proposedAction (prompt_hint/routing_preference/price_floor_cents/workflow_gate); free-text learnings stay recorded, not fake-applied",
        "APPROVAL_REQUIRED", 403);
    }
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
    approvalId?: string; approvedByOwner?: boolean; reason: string; now?: Date;
  }): Promise<{ experimentId: string; status: "rolled_back" }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    if (!params.reason.trim()) {
      throw new PolicyBlockedError("Rollback requires a reason", "APPROVAL_REQUIRED", 403);
    }
    await this.assertOwnerApproval({ ...params,
      actionType: "learning.rollback", targetId: params.experimentId });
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

  /**
   * Closed-loop consumer (B-009): applied structured adjustments, read by the
   * agent runtime (prompt hints) and routing (preferences). Bounded, latest
   * wins per kind+scope, governance/finance never included.
   */
  public async getActiveAdjustments(params: {
    workspaceId: string; actorUserId: string;
  }): Promise<Array<LearningAdjustment & { learningId: string }>> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const res = await this.db.query<{ id: string; proposed_action: string }>(
      `SELECT id, proposed_action FROM learning_records
       WHERE workspace_id = $1 AND status = 'applied' AND touches_governance_or_finance = $2
       ORDER BY created_at DESC LIMIT 100`,
      [params.workspaceId, false]);
    const seen = new Set<string>();
    const active: Array<LearningAdjustment & { learningId: string }> = [];
    for (const row of res.rows) {
      const adj = parseLearningAdjustment(row.proposed_action);
      if (!adj) continue;
      const key = `${adj.kind}:${adj.scope}`;
      if (seen.has(key)) continue;
      seen.add(key);
      active.push({ ...adj, learningId: row.id });
    }
    return active;
  }

  /**
   * Guardrailed promotion (D-021): challenger may only be promoted with owner
   * approval, concluded experiment, sample>=20, >=5% lift, regression within
   * ceiling, and cost delta inside the USD 5/day prepaid ceiling.
   */
  public async promoteChallenger(params: {
    workspaceId: string; actorUserId: string; experimentId: string;
    approvalId?: string; approvedByOwner?: boolean; regressionScore: number; maxRegressionScore: number;
    costDeltaCentsPerDay: number; now?: Date;
  }): Promise<{ experimentId: string; promoted: true; liftPct: number }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    await this.assertOwnerApproval({ ...params,
      actionType: "learning.promote", targetId: params.experimentId });
    const row = await this.db.query<{ winner: string; status: string; sample_size: number | string;
      champion_score: number | string; challenger_score: number | string }>(
      "SELECT winner, status, sample_size, champion_score, challenger_score FROM experiments WHERE id = $1 AND workspace_id = $2",
      [params.experimentId, params.workspaceId]);
    const e = row.rows[0];
    if (!e) throw new NotFoundError(`Experiment ${params.experimentId} not found`);
    const champ = Number(e.champion_score);
    const chall = Number(e.challenger_score);
    const liftPct = champ !== 0 ? ((chall - champ) / Math.abs(champ)) * 100 : 0;
    const blocked: string[] = [];
    if (e.status !== "concluded" || e.winner !== "challenger") blocked.push("experiment not concluded with challenger winner");
    if (Number(e.sample_size) < 20) blocked.push("sampleSize < 20");
    if (liftPct < 5) blocked.push("lift < 5%");
    if (params.regressionScore > params.maxRegressionScore) blocked.push("regression above ceiling");
    if (params.costDeltaCentsPerDay > 500) blocked.push("cost delta exceeds USD 5/day ceiling");
    if (blocked.length > 0) {
      throw new PolicyBlockedError(`Promotion blocked: ${blocked.join("; ")}`, "APPROVAL_REQUIRED", 403);
    }
    await this.outbox.enqueue({
      workspaceId: params.workspaceId, eventType: "learning.challenger.promoted",
      payload: { experimentId: params.experimentId, liftPct: Number(liftPct.toFixed(2)),
        promotedBy: params.actorUserId },
      ...(params.now ? { now: params.now } : {}),
    });
    return { experimentId: params.experimentId, promoted: true, liftPct: Number(liftPct.toFixed(2)) };
  }

  /** Post-promotion rollback trigger check (measurable, owner executes rollback). */
  public checkRollbackTriggers(params: {
    metricBefore: number; metricAfter: number; errorRatePct: number;
    maxErrorRatePct: number; costDeltaCentsPerDay: number;
  }): { rollbackRecommended: boolean; reasons: string[] } {
    const reasons: string[] = [];
    if (params.metricBefore !== 0 && params.metricAfter < params.metricBefore) {
      reasons.push("primary metric regressed below champion baseline");
    }
    if (params.errorRatePct > params.maxErrorRatePct) reasons.push("error rate above guardrail ceiling");
    if (params.costDeltaCentsPerDay > 500) reasons.push("cost delta exceeds USD 5/day ceiling");
    return { rollbackRecommended: reasons.length > 0, reasons };
  }

  /** Record a self-improvement proposal evaluation (never auto-applies). */
  public async recordSelfImprovementProposal(params: {
    workspaceId: string; actorUserId: string; proposal: SelfImprovementProposal; now?: Date;
  }): Promise<SelfImprovementDecision & { learningId: string | null }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const decision = evaluateSelfImprovementProposal(params.proposal);
    if (params.proposal.evidence.touchesGovernanceOrFinance) {
      return { ...decision, learningId: null };
    }
    const record = await this.recordLearning({
      workspaceId: params.workspaceId, actorUserId: params.actorUserId,
      sourceDomain: "regression",
      outcome: decision.decision === "eligible_for_owner_approval" ? "success" : "failure",
      observation: JSON.stringify({ type: "self_improvement_proposal", ...params.proposal, decision }),
      lessonLearned: decision.decision === "eligible_for_owner_approval"
        ? `Proposal "${params.proposal.title}" passed guardrails; awaiting owner approval (not applied)`
        : `Proposal "${params.proposal.title}" blocked: ${decision.reasons.join("; ")}`,
      proposedAction: params.proposal.targetRef,
      touchesGovernanceOrFinance: false,
      evidenceRef: `self-improvement:${params.proposal.targetRef}`,
      ...(params.now ? { now: params.now } : {}),
    });
    return { ...decision, learningId: record.id };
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
