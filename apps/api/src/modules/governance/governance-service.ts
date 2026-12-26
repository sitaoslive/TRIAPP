import { createHash, randomUUID } from "node:crypto";
import { readPublicationApprovalSnapshot, SOCIAL_PUBLICATION_APPROVAL_ACTIONS } from "../cinema/publication-approval-snapshot.js";
import type { DatabaseClient } from "../../db/types.js";
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../errors/app-error.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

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
  /** C-008: sha256 of canonical {actionType,targetId,estimatedCostCents,payload}. */
  payloadHash: string | null;
  expiresAt: string | null;
  consumedAt: string | null;
  consumedBy: string | null;
  /** BT-19: business this approval belongs to, when known. */
  businessId: string | null;
}

/** Canonical JSON (sorted keys) so approval payload hashing is stable. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function approvalPayloadHash(params: {
  actionType: string; targetId: string; estimatedCostCents: number; payload?: unknown;
}): string {
  return createHash("sha256").update(canonicalJson({
    actionType: params.actionType, targetId: params.targetId,
    estimatedCostCents: params.estimatedCostCents,
    // undefined payload = approval not payload-bound (sentinel); an explicit
    // payload (including null) binds exactly.
    payload: params.payload === undefined ? "__unbound__" : params.payload,
  })).digest("hex");
}

function socialPublicationSummary(targetId: string, p: {
  channel: string; ghlAccountRef: string; scheduledForIso: string; timezone: string;
  approvedAssetId: string; approvedAssetVersion: number; assetSha256: string; caption: string;
}): string {
  return `Review social publication ${targetId} | ${p.channel} | Account: ${p.ghlAccountRef} | ${p.scheduledForIso} (${p.timezone}) | Asset: ${p.approvedAssetId} v${p.approvedAssetVersion} SHA256 ${p.assetSha256} | Caption: ${JSON.stringify(p.caption)} | Zero cost; no live transport commissioned.`;
}

interface ApprovalRow extends Record<string, unknown> {
  id: string; workspace_id: string; requested_by: string; action_type: string;
  target_id: string; summary: string; estimated_cost_cents: number | string;
  status: "pending" | "approved" | "rejected" | "expired";
  decided_by: string | null; decision_reason: string | null;
  created_at: string; decided_at: string | null;
  payload_hash?: string | null; expires_at?: string | null;
  consumed_at?: string | null; consumed_by?: string | null; business_id?: string | null;
}

const APPROVAL_COLUMNS = `id, workspace_id, requested_by, action_type, target_id, summary,
  estimated_cost_cents, status, decided_by, decision_reason, created_at, decided_at,
  payload_hash, expires_at, consumed_at, consumed_by, business_id`;

function rowToApproval(r: ApprovalRow): ApprovalRequestRecord {
  return {
    id: r.id, workspaceId: r.workspace_id, requestedBy: r.requested_by,
    actionType: r.action_type, targetId: r.target_id, summary: r.summary,
    estimatedCostCents: Number(r.estimated_cost_cents), status: r.status,
    decidedBy: r.decided_by, decisionReason: r.decision_reason,
    createdAt: r.created_at, decidedAt: r.decided_at,
    payloadHash: r.payload_hash ?? null, expiresAt: r.expires_at ?? null,
    consumedAt: r.consumed_at ?? null, consumedBy: r.consumed_by ?? null,
    businessId: r.business_id ?? null,
  };
}

export class GovernanceService {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly outbox: EventOutboxService;

  public constructor(
    db: DatabaseClient,
    workspaces: WorkspaceService,
    outbox: EventOutboxService,
  ) {
    this.db = db;
    this.workspaces = workspaces;
    this.outbox = outbox;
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
    /** Exact execution payload the approval binds to (hashed, not stored). */
    payload?: unknown;
    /** Approval lifetime; default 24h, bounded [5min, 7d]. */
    ttlSeconds?: number;
    businessId?: string;
    now?: Date;
  }): Promise<ApprovalRequestRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.requestedBy, "member");
    if (!params.actionType.trim() || !params.targetId.trim() || !params.summary.trim()) {
      throw new ValidationError("actionType, targetId, and summary are required");
    }
    const estimatedCostCents = params.estimatedCostCents ?? 0;
    if (!Number.isInteger(estimatedCostCents) || estimatedCostCents < 0 || estimatedCostCents > 500) {
      throw new ValidationError("estimatedCostCents must be an integer in [0, 500] (USD 5/day ceiling)");
    }
    const ttlSeconds = params.ttlSeconds ?? 24 * 3600;
    if (!Number.isInteger(ttlSeconds) || ttlSeconds < 300 || ttlSeconds > 7 * 24 * 3600) {
      throw new ValidationError("ttlSeconds must be an integer in [300, 604800]");
    }
    const id = randomUUID();
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
    const actionType = params.actionType.trim();
    const targetId = params.targetId.trim();
    const social = SOCIAL_PUBLICATION_APPROVAL_ACTIONS.has(actionType);
    return this.db.withTransaction(async (tx) => {
      let payload = params.payload;
      let summary = params.summary.trim();
      if (social) {
        if (estimatedCostCents !== 0 || params.businessId !== undefined) {
          throw new ValidationError("Social schedule approval must be zero cost and scoped to the stored workspace schedule");
        }
        const snapshot = await readPublicationApprovalSnapshot(tx, params.workspaceId, targetId, this.db.engine === "postgres");
        if (!snapshot.ok) {
          if (snapshot.code === "PUBLICATION_NOT_FOUND") throw new NotFoundError(snapshot.message);
          throw new ConflictError(snapshot.message);
        }
        if (payload !== undefined && canonicalJson(payload) !== canonicalJson(snapshot.payload)) {
          throw new ConflictError("Supplied approval payload differs from the current publication snapshot");
        }
        payload = snapshot.payload;
        // Show the actual stored destination, caption, time and asset identity.
        summary = socialPublicationSummary(targetId, snapshot.payload);
      }
      const payloadHash = approvalPayloadHash({ actionType, targetId, estimatedCostCents, payload });
      if (social) {
        const existing = (await tx.query<ApprovalRow>(
          `SELECT ${APPROVAL_COLUMNS} FROM approval_requests
           WHERE workspace_id=$1 AND action_type=$2 AND target_id=$3 AND payload_hash=$4
             AND status IN ('pending','approved') AND consumed_at IS NULL AND expires_at > $5
             AND summary=$6 AND estimated_cost_cents=0
           ORDER BY created_at DESC, id DESC LIMIT 1`, [params.workspaceId, actionType, targetId, payloadHash, nowIso, summary])).rows[0];
        if (existing) return rowToApproval(existing);
      }
      await tx.query(
        `INSERT INTO approval_requests
          (id, workspace_id, requested_by, action_type, target_id, summary, estimated_cost_cents, status, decided_by, decision_reason, created_at, decided_at, payload_hash, expires_at, consumed_at, consumed_by, business_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', NULL, NULL, $8, NULL, $9, $10, NULL, NULL, $11)`,
        [id, params.workspaceId, params.requestedBy, params.actionType.trim(),
         targetId, summary, estimatedCostCents, nowIso,
         payloadHash, expiresAt, params.businessId ?? null],
      );
      await this.outbox.enqueue(
        { eventId: `approval.requested:${id}`, workspaceId: params.workspaceId,
          eventType: "approval.requested",
          payload: { approvalId: id, actionType: params.actionType.trim(),
            targetId: params.targetId.trim(), estimatedCostCents, payloadHash, expiresAt },
          now },
        tx,
      );
      return {
        id, workspaceId: params.workspaceId, requestedBy: params.requestedBy,
        actionType, targetId, summary, estimatedCostCents, status: "pending",
        decidedBy: null, decisionReason: null, createdAt: nowIso, decidedAt: null,
        payloadHash, expiresAt, consumedAt: null, consumedBy: null,
        businessId: params.businessId ?? null,
      };
    });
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
    if (!params.reason.trim()) throw new ValidationError("Decision reason is required");
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();
    let selfApproved = false;
    await this.db.withTransaction(async (tx) => {
      const existing = await tx.query<ApprovalRow>(
        `SELECT ${APPROVAL_COLUMNS} FROM approval_requests WHERE id = $1 AND workspace_id = $2`,
        [params.approvalId, params.workspaceId],
      );
      const row = existing.rows[0];
      if (!row) throw new NotFoundError(`Approval request not found: ${params.approvalId}`);
      if (row.status !== "pending") {
        throw new ConflictError(`Approval request is already '${row.status}'`);
      }
      // C-008 expiry: an approval decided after its TTL is expired, never approved.
      if (!row.expires_at || !Number.isFinite(Date.parse(row.expires_at)) || Date.parse(row.expires_at) <= now.getTime()) {
        await tx.query(
          `UPDATE approval_requests SET status = 'expired' WHERE id = $1 AND workspace_id = $2 AND status = 'pending'`,
          [params.approvalId, params.workspaceId],
        );
        throw new ConflictError("Approval request has expired and cannot be decided");
      }
      if (params.decision === "approved" && SOCIAL_PUBLICATION_APPROVAL_ACTIONS.has(row.action_type)) {
        const snapshot = await readPublicationApprovalSnapshot(tx, params.workspaceId, row.target_id, this.db.engine === "postgres");
        if (!snapshot.ok || Number(row.estimated_cost_cents) !== 0 || row.consumed_at != null ||
            row.payload_hash !== approvalPayloadHash({ actionType: row.action_type, targetId: row.target_id,
              estimatedCostCents: 0, payload: snapshot.payload }) ||
            row.summary !== socialPublicationSummary(row.target_id, snapshot.payload)) {
          throw new ConflictError("Publication changed or approval lacks the current review snapshot; request a new approval");
        }
      }
      // C-008 separation of duties: when another owner exists, the requester
      // cannot decide their own request. Single-owner workspaces are allowed
      // but the self-approval is recorded in audit metadata.
      if (row.requested_by === params.decidedBy) {
        const owners = await tx.query<{ cnt: number | string }>(
          `SELECT COUNT(*) AS cnt FROM workspace_memberships
           WHERE workspace_id = $1 AND role = 'owner' AND user_id <> $2`,
          [params.workspaceId, params.decidedBy],
        );
        if (Number(owners.rows[0]?.cnt ?? 0) > 0) {
          throw new AuthorizationError(
            "Separation of duties: requester cannot decide their own approval while another owner exists",
            "AUTHORIZATION_DENIED",
          );
        }
        selfApproved = true;
      }
      const updated = await tx.query(
        `UPDATE approval_requests
         SET status = $1, decided_by = $2, decision_reason = $3, decided_at = $4
         WHERE id = $5 AND workspace_id = $6 AND status = 'pending'`,
        [params.decision, params.decidedBy, params.reason.trim(), nowIso, params.approvalId, params.workspaceId],
      );
      if (updated.rowCount === 0) throw new ConflictError("Approval request was already decided");
      await this.outbox.enqueue(
        { eventId: `approval.${params.decision}:${params.approvalId}`,
          workspaceId: params.workspaceId, eventType: `approval.${params.decision}`,
          payload: { approvalId: params.approvalId, decidedBy: params.decidedBy,
            reason: params.reason.trim(), selfApproved },
          now },
        tx,
      );
    });
    await this.recordAudit({
      workspaceId: params.workspaceId, actorId: params.decidedBy,
      action: `approval.${params.decision}`, resourceType: "approval_request",
      resourceId: params.approvalId, outcome: "allowed",
      metadata: { reason: params.reason.trim(), selfApproved }, now,
    });
    const loaded = await this.db.query<ApprovalRow>(
      `SELECT ${APPROVAL_COLUMNS} FROM approval_requests WHERE id = $1 AND workspace_id = $2`,
      [params.approvalId, params.workspaceId],
    );
    const updated = loaded.rows[0];
    if (!updated) throw new NotFoundError(`Approval request not found: ${params.approvalId}`);
    return rowToApproval(updated);
  }

  public async listApprovals(params: {
    workspaceId: string;
    actorUserId: string;
    status?: "pending" | "approved" | "rejected" | "expired";
  }): Promise<ApprovalRequestRecord[]> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const res = params.status
      ? await this.db.query<ApprovalRow>(
          `SELECT ${APPROVAL_COLUMNS} FROM approval_requests
           WHERE workspace_id = $1 AND status = $2 ORDER BY created_at DESC LIMIT 200`,
          [params.workspaceId, params.status])
      : await this.db.query<ApprovalRow>(
          `SELECT ${APPROVAL_COLUMNS} FROM approval_requests
           WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 200`,
          [params.workspaceId]);
    return res.rows.map(rowToApproval);
  }

  private assertApprovalUsable(
    row: ApprovalRow | undefined,
    params: { actionType?: string; targetId?: string; payload?: unknown;
      maxCostCents?: number; now: Date },
  ): ApprovalRequestRecord {
    if (!row || row.status !== "approved") {
      throw new AuthorizationError(
        "Execution blocked: approval is missing, pending, rejected, expired, or belongs to another workspace",
        "AUTHORIZATION_DENIED",
      );
    }
    if (row.consumed_at) {
      throw new AuthorizationError(
        "Execution blocked: approval was already consumed (single-use)",
        "AUTHORIZATION_DENIED",
      );
    }
    if (!row.expires_at || !Number.isFinite(Date.parse(row.expires_at)) || Date.parse(row.expires_at) <= params.now.getTime()) {
      throw new AuthorizationError("Execution blocked: approval has expired", "AUTHORIZATION_DENIED");
    }
    if (params.actionType !== undefined && params.actionType !== row.action_type) {
      throw new AuthorizationError(
        "Execution blocked: approval was granted for a different actionType",
        "AUTHORIZATION_DENIED",
      );
    }
    if (params.targetId !== undefined && params.targetId !== row.target_id) {
      throw new AuthorizationError(
        "Execution blocked: approval was granted for a different targetId",
        "AUTHORIZATION_DENIED",
      );
    }
    if (params.payload !== undefined) {
      const expected = approvalPayloadHash({
        actionType: row.action_type, targetId: row.target_id,
        estimatedCostCents: Number(row.estimated_cost_cents), payload: params.payload,
      });
      const unbound = approvalPayloadHash({
        actionType: row.action_type, targetId: row.target_id,
        estimatedCostCents: Number(row.estimated_cost_cents),
      });
      if (row.payload_hash !== unbound && row.payload_hash !== expected) {
        throw new AuthorizationError(
          "Execution blocked: execution payload does not match the approved payload hash",
          "AUTHORIZATION_DENIED",
        );
      }
    }
    if (params.maxCostCents !== undefined &&
        params.maxCostCents > Number(row.estimated_cost_cents)) {
      throw new AuthorizationError(
        "Execution blocked: cost exceeds approved amount", "AUTHORIZATION_DENIED",
      );
    }
    return rowToApproval(row);
  }

  /**
   * C-008 execution gate (read-only check). Prefer consumeApprovalForExecution
   * at the actual execution point so the approval cannot be reused.
   */
  public async assertApprovedForExecution(params: {
    workspaceId: string;
    approvalId: string;
    /** Actor context only; assert does not consume the approval. */
    consumedBy?: string;
    actionType?: string;
    targetId?: string;
    payload?: unknown;
    maxCostCents?: number;
    now?: Date;
  }): Promise<ApprovalRequestRecord> {
    const res = await this.db.query<ApprovalRow>(
      `SELECT ${APPROVAL_COLUMNS} FROM approval_requests WHERE id = $1 AND workspace_id = $2`,
      [params.approvalId, params.workspaceId],
    );
    return this.assertApprovalUsable(res.rows[0], { ...params, now: params.now ?? new Date() });
  }

  /**
   * C-008 single-use consumption: atomically marks the approval consumed.
   * A second call (or a concurrent one) fails. Call inside the same
   * transaction as the gated effect when possible via `tx`.
   */
  public async consumeApprovalForExecution(params: {
    workspaceId: string;
    approvalId: string;
    consumedBy: string;
    actionType?: string;
    targetId?: string;
    payload?: unknown;
    maxCostCents?: number;
    now?: Date;
    tx?: { query: DatabaseClient["query"] };
  }): Promise<ApprovalRequestRecord> {
    const now = params.now ?? new Date();
    const run = async (q: { query: DatabaseClient["query"] }) => {
      const res = await q.query<ApprovalRow>(
        `SELECT ${APPROVAL_COLUMNS} FROM approval_requests WHERE id = $1 AND workspace_id = $2`,
        [params.approvalId, params.workspaceId],
      );
      const record = this.assertApprovalUsable(res.rows[0], { ...params, now });
      const updated = await q.query(
        `UPDATE approval_requests SET consumed_at = $1, consumed_by = $2
         WHERE id = $3 AND workspace_id = $4 AND status = 'approved' AND consumed_at IS NULL`,
        [now.toISOString(), params.consumedBy, params.approvalId, params.workspaceId],
      );
      if (updated.rowCount === 0) {
        throw new AuthorizationError(
          "Execution blocked: approval was already consumed (single-use)",
          "AUTHORIZATION_DENIED",
        );
      }
      return { ...record, consumedAt: now.toISOString(), consumedBy: params.consumedBy };
    };
    return params.tx ? run(params.tx) : this.db.withTransaction(run);
  }
}
