import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { ConflictError, NotFoundError, ValidationError } from "../../errors/app-error.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";
import { PolicyEngine, type PolicyContext, type PolicyDecision } from "./policy-engine.js";

export interface AuditLogRecord {
  id: string;
  workspaceId: string;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: "allowed" | "denied" | "failed";
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ApprovalRequestRecord {
  id: string;
  workspaceId: string;
  requestedBy: string;
  actionType: string;
  targetId: string;
  summary: string;
  estimatedCostCents: number;
  status: "pending" | "approved" | "rejected" | "expired";
  decidedBy: string | null;
  decisionReason: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export class GovernanceService {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly outbox: EventOutboxService;
  private readonly policyEngine: PolicyEngine;

  public constructor(
    db: DatabaseClient,
    workspaces: WorkspaceService,
    outbox: EventOutboxService,
    policyEngine: PolicyEngine = new PolicyEngine(),
  ) {
    this.db = db;
    this.workspaces = workspaces;
    this.outbox = outbox;
    this.policyEngine = policyEngine;
  }

  public async recordAudit(params: {
    workspaceId: string;
    actorId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    outcome: "allowed" | "denied" | "failed";
    metadata?: Record<string, unknown>;
    now?: Date;
  }): Promise<AuditLogRecord> {
    const id = randomUUID();
    const createdAt = (params.now ?? new Date()).toISOString();
    const metadata = params.metadata ?? {};

    await this.db.query(
      `INSERT INTO audit_logs
        (id, workspace_id, actor_id, action, resource_type, resource_id, outcome, metadata_json, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        params.workspaceId,
        params.actorId,
        params.action,
        params.resourceType,
        params.resourceId,
        params.outcome,
        JSON.stringify(metadata),
        createdAt,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      actorId: params.actorId,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      outcome: params.outcome,
      metadata,
      createdAt,
    };
  }

  public async listAuditLogs(params: {
    workspaceId: string;
    actorUserId: string;
    limit?: number;
  }): Promise<AuditLogRecord[]> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const limit = Math.max(1, Math.min(params.limit ?? 50, 200));

    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      actor_id: string;
      action: string;
      resource_type: string;
      resource_id: string;
      outcome: "allowed" | "denied" | "failed";
      metadata_json: string;
      created_at: string;
    }>(
      `SELECT id, workspace_id, actor_id, action, resource_type, resource_id, outcome, metadata_json, created_at
       FROM audit_logs
       WHERE workspace_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [params.workspaceId, limit],
    );

    return res.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      actorId: row.actor_id,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      outcome: row.outcome,
      metadata: JSON.parse(row.metadata_json) as Record<string, unknown>,
      createdAt: row.created_at,
    }));
  }

  public async createApprovalRequest(params: {
    workspaceId: string;
    requestedBy: string;
    actionType: string;
    targetId: string;
    summary: string;
    estimatedCostCents?: number;
    now?: Date;
  }): Promise<ApprovalRequestRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.requestedBy, "member");
    if (!params.actionType.trim() || !params.targetId.trim() || !params.summary.trim()) {
      throw new ValidationError("actionType, targetId, and summary are required");
    }
    const estimatedCostCents = params.estimatedCostCents ?? 0;
    if (!Number.isInteger(estimatedCostCents) || estimatedCostCents < 0) {
      throw new ValidationError("estimatedCostCents must be a non-negative integer");
    }

    const id = randomUUID();
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();

    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO approval_requests
          (id, workspace_id, requested_by, action_type, target_id, summary, estimated_cost_cents, status, decided_by, decision_reason, created_at, decided_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', NULL, NULL, $8, NULL)`,
        [
          id,
          params.workspaceId,
          params.requestedBy,
          params.actionType.trim(),
          params.targetId.trim(),
          params.summary.trim(),
          estimatedCostCents,
          nowIso,
        ],
      );
      await this.outbox.enqueue(
        {
          eventId: `approval.requested:${id}`,
          workspaceId: params.workspaceId,
          eventType: "approval.requested",
          payload: {
            approvalId: id,
            actionType: params.actionType.trim(),
            targetId: params.targetId.trim(),
            estimatedCostCents,
          },
          now,
        },
        tx,
      );
    });

    return {
      id,
      workspaceId: params.workspaceId,
      requestedBy: params.requestedBy,
      actionType: params.actionType.trim(),
      targetId: params.targetId.trim(),
      summary: params.summary.trim(),
      estimatedCostCents,
      status: "pending",
      decidedBy: null,
      decisionReason: null,
      createdAt: nowIso,
      decidedAt: null,
    };
  }

  public async decideApproval(params: {
    workspaceId: string;
    approvalId: string;
    decidedBy: string;
    decision: "approved" | "rejected";
    reason: string;
    now?: Date;
  }): Promise<ApprovalRequestRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.decidedBy, "owner");
    if (!params.reason.trim()) {
      throw new ValidationError("Decision reason is required");
    }

    const now = params.now ?? new Date();
    const nowIso = now.toISOString();

    await this.db.withTransaction(async (tx) => {
      const existing = await tx.query<{ status: string }>(
        "SELECT status FROM approval_requests WHERE id = $1 AND workspace_id = $2",
        [params.approvalId, params.workspaceId],
      );
      const row = existing.rows[0];
      if (!row) {
        throw new NotFoundError(`Approval request not found: ${params.approvalId}`);
      }
      if (row.status !== "pending") {
        throw new ConflictError(`Approval request is already '${row.status}'`);
      }

      await tx.query(
        `UPDATE approval_requests
         SET status = $1, decided_by = $2, decision_reason = $3, decided_at = $4
         WHERE id = $5 AND workspace_id = $6`,
        [params.decision, params.decidedBy, params.reason.trim(), nowIso, params.approvalId, params.workspaceId],
      );

      await this.outbox.enqueue(
        {
          eventId: `approval.${params.decision}:${params.approvalId}`,
          workspaceId: params.workspaceId,
          eventType: `approval.${params.decision}`,
          payload: {
            approvalId: params.approvalId,
            decidedBy: params.decidedBy,
            reason: params.reason.trim(),
          },
          now,
        },
        tx,
      );
    });

    await this.recordAudit({
      workspaceId: params.workspaceId,
      actorId: params.decidedBy,
      action: `approval.${params.decision}`,
      resourceType: "approval_request",
      resourceId: params.approvalId,
      outcome: "allowed",
      metadata: { reason: params.reason.trim() },
      now,
    });

    const loaded = await this.db.query<{
      id: string;
      workspace_id: string;
      requested_by: string;
      action_type: string;
      target_id: string;
      summary: string;
      estimated_cost_cents: number | string;
      status: "pending" | "approved" | "rejected" | "expired";
      decided_by: string | null;
      decision_reason: string | null;
      created_at: string;
      decided_at: string | null;
    }>(
      `SELECT id, workspace_id, requested_by, action_type, target_id, summary,
              estimated_cost_cents, status, decided_by, decision_reason, created_at, decided_at
       FROM approval_requests WHERE id = $1 AND workspace_id = $2`,
      [params.approvalId, params.workspaceId],
    );
    const updated = loaded.rows[0];
    if (!updated) {
      throw new NotFoundError(`Approval request not found: ${params.approvalId}`);
    }
    return {
      id: updated.id,
      workspaceId: updated.workspace_id,
      requestedBy: updated.requested_by,
      actionType: updated.action_type,
      targetId: updated.target_id,
      summary: updated.summary,
      estimatedCostCents: Number(updated.estimated_cost_cents),
      status: updated.status,
      decidedBy: updated.decided_by,
      decisionReason: updated.decision_reason,
      createdAt: updated.created_at,
      decidedAt: updated.decided_at,
    };
  }

  public async listApprovals(params: {
    workspaceId: string;
    actorUserId: string;
    status?: "pending" | "approved" | "rejected" | "expired";
  }): Promise<ApprovalRequestRecord[]> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const res = params.status
      ? await this.db.query<{
          id: string;
          workspace_id: string;
          requested_by: string;
          action_type: string;
          target_id: string;
          summary: string;
          estimated_cost_cents: number | string;
          status: "pending" | "approved" | "rejected" | "expired";
          decided_by: string | null;
          decision_reason: string | null;
          created_at: string;
          decided_at: string | null;
        }>(
          `SELECT id, workspace_id, requested_by, action_type, target_id, summary,
                  estimated_cost_cents, status, decided_by, decision_reason, created_at, decided_at
           FROM approval_requests
           WHERE workspace_id = $1 AND status = $2
           ORDER BY created_at DESC`,
          [params.workspaceId, params.status],
        )
      : await this.db.query<{
          id: string;
          workspace_id: string;
          requested_by: string;
          action_type: string;
          target_id: string;
          summary: string;
          estimated_cost_cents: number | string;
          status: "pending" | "approved" | "rejected" | "expired";
          decided_by: string | null;
          decision_reason: string | null;
          created_at: string;
          decided_at: string | null;
        }>(
          `SELECT id, workspace_id, requested_by, action_type, target_id, summary,
                  estimated_cost_cents, status, decided_by, decision_reason, created_at, decided_at
           FROM approval_requests
           WHERE workspace_id = $1
           ORDER BY created_at DESC`,
          [params.workspaceId],
        );

    return res.rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      requestedBy: r.requested_by,
      actionType: r.action_type,
      targetId: r.target_id,
      summary: r.summary,
      estimatedCostCents: Number(r.estimated_cost_cents),
      status: r.status,
      decidedBy: r.decided_by,
      decisionReason: r.decision_reason,
      createdAt: r.created_at,
      decidedAt: r.decided_at,
    }));
  }

  /**
   * Verify approval binding: load approval by ID, check status='approved',
   * verify cost match (if provided), verify not expired, and cost binding TTL.
   * GOV-002: Bind approval to exact intent/resource/version/scope/cost.
   */
  public async verifyApprovalBinding(params: {
    workspaceId: string;
    approvalId: string;
    expectedCostCents?: number;
    maxAgeColdSeconds?: number; // TTL for approval (default 3600s = 1h)
    now?: Date;
  }): Promise<ApprovalRequestRecord> {
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      requested_by: string;
      action_type: string;
      target_id: string;
      summary: string;
      estimated_cost_cents: number | string;
      status: "pending" | "approved" | "rejected" | "expired";
      decided_by: string | null;
      decision_reason: string | null;
      created_at: string;
      decided_at: string | null;
    }>(
      `SELECT id, workspace_id, requested_by, action_type, target_id, summary,
              estimated_cost_cents, status, decided_by, decision_reason, created_at, decided_at
       FROM approval_requests WHERE id = $1 AND workspace_id = $2`,
      [params.approvalId, params.workspaceId],
    );
    const approval = res.rows[0];
    if (!approval) {
      throw new NotFoundError(`Approval not found: ${params.approvalId}`);
    }

    // Check status is explicitly approved (not pending, rejected, or expired)
    if (approval.status !== "approved") {
      throw new ValidationError(
        `Approval is not in 'approved' state: ${approval.status}`,
      );
    }

    // Check decided_at is set (must have been decided)
    if (approval.decided_at === null) {
      throw new ValidationError(
        "Approval has no decision timestamp",
      );
    }

    // Check cost binding: if caller specifies expected cost, it must match
    const approvalCost = Number(approval.estimated_cost_cents);
    if (params.expectedCostCents !== undefined && approvalCost !== params.expectedCostCents) {
      throw new ValidationError(
        `Approval cost mismatch: approved ${approvalCost}¢ but execution will cost ${params.expectedCostCents}¢`,
      );
    }

    // Check expiry: approval must not be older than TTL
    const now = params.now ?? new Date();
    const decidedAtTime = new Date(approval.decided_at).getTime();
    const nowTime = now.getTime();
    const ageSeconds = (nowTime - decidedAtTime) / 1000;
    const maxAge = params.maxAgeColdSeconds ?? 3600; // 1 hour default
    if (ageSeconds > maxAge) {
      throw new ValidationError(
        `Approval has expired: ${Math.floor(ageSeconds)}s old (max ${maxAge}s)`,
      );
    }

    return {
      id: approval.id,
      workspaceId: approval.workspace_id,
      requestedBy: approval.requested_by,
      actionType: approval.action_type,
      targetId: approval.target_id,
      summary: approval.summary,
      estimatedCostCents: approvalCost,
      status: approval.status,
      decidedBy: approval.decided_by,
      decisionReason: approval.decision_reason,
      createdAt: approval.created_at,
      decidedAt: approval.decided_at,
    };
  }

  /**
   * Evaluate a policy context against deterministic rules (GOV-001)
   */
  public evaluatePolicy(context: PolicyContext): PolicyDecision {
    return this.policyEngine.evaluatePolicy(context);
  }

  /**
   * Register a custom policy rule with the engine
   */
  public registerPolicyRule(rule: Parameters<typeof this.policyEngine.registerRule>[0]): void {
    this.policyEngine.registerRule(rule);
  }
}
