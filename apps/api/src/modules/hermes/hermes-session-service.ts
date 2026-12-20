import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { AuthorizationError, ConflictError, NotFoundError } from "../../errors/app-error.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type HermesAgentRole = "APEX" | "TRINITY" | "NEXUS" | "SENTINEL" | "FINANCE";
export type HermesSessionStatus = "active" | "paused" | "closed";

export interface HermesSessionRecord {
  id: string;
  workspaceId: string;
  projectId: string | null;
  missionId: string | null;
  ownerUserId: string;
  agentRole: HermesAgentRole;
  hermesSessionRef: string;
  modelConfig: Record<string, unknown>;
  status: HermesSessionStatus;
  createdAt: string;
  updatedAt: string;
}

/**
 * Prompt 03 Sections 8–10: Authoritative Hermes Session Mapping.
 * Prevents silent cross-workspace session switching and preserves state across restarts.
 */
export class HermesSessionService {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;

  public constructor(db: DatabaseClient, workspaces: WorkspaceService) {
    this.db = db;
    this.workspaces = workspaces;
  }

  public async createSession(params: {
    workspaceId: string;
    ownerUserId: string;
    agentRole: HermesAgentRole;
    projectId?: string | null;
    missionId?: string | null;
    modelConfig?: Record<string, unknown>;
    now?: Date;
  }): Promise<HermesSessionRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.ownerUserId, "member");
    const id = randomUUID();
    const hermesSessionRef = `hermes:${params.workspaceId}:${id}`;
    const nowIso = (params.now ?? new Date()).toISOString();
    const modelConfig = params.modelConfig ?? {};

    await this.db.query(
      `INSERT INTO hermes_sessions
        (id, workspace_id, project_id, mission_id, owner_user_id, agent_role,
         hermes_session_ref, model_config_json, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9, $10)`,
      [
        id,
        params.workspaceId,
        params.projectId ?? null,
        params.missionId ?? null,
        params.ownerUserId,
        params.agentRole,
        hermesSessionRef,
        JSON.stringify(modelConfig),
        nowIso,
        nowIso,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      projectId: params.projectId ?? null,
      missionId: params.missionId ?? null,
      ownerUserId: params.ownerUserId,
      agentRole: params.agentRole,
      hermesSessionRef,
      modelConfig,
      status: "active",
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  public async resumeSession(params: {
    sessionId: string;
    expectedWorkspaceId: string;
    actorUserId: string;
  }): Promise<HermesSessionRecord> {
    await this.workspaces.assertWorkspaceAccess(params.expectedWorkspaceId, params.actorUserId, "member");
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      project_id: string | null;
      mission_id: string | null;
      owner_user_id: string;
      agent_role: HermesAgentRole;
      hermes_session_ref: string;
      model_config_json: string;
      status: HermesSessionStatus;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, workspace_id, project_id, mission_id, owner_user_id, agent_role,
              hermes_session_ref, model_config_json, status, created_at, updated_at
       FROM hermes_sessions WHERE id = $1`,
      [params.sessionId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError(`Hermes session not found: ${params.sessionId}`);
    }
    if (row.workspace_id !== params.expectedWorkspaceId) {
      throw new AuthorizationError(
        "Hermes session cannot silently switch workspaces",
        "WORKSPACE_ACCESS_DENIED",
      );
    }
    if (row.status === "closed") {
      throw new ConflictError(`Cannot resume closed Hermes session: ${params.sessionId}`);
    }
    if (row.status === "paused") {
      await this.db.query(
        "UPDATE hermes_sessions SET status = 'active', updated_at = $1 WHERE id = $2 AND workspace_id = $3",
        [new Date().toISOString(), params.sessionId, params.expectedWorkspaceId],
      );
      row.status = "active";
    }

    return {
      id: row.id,
      workspaceId: row.workspace_id,
      projectId: row.project_id,
      missionId: row.mission_id,
      ownerUserId: row.owner_user_id,
      agentRole: row.agent_role,
      hermesSessionRef: row.hermes_session_ref,
      modelConfig: JSON.parse(row.model_config_json) as Record<string, unknown>,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /** Persist bounded checkpoint (turns) inside model_config_json; survives restart. */
  public async checkpointSession(params: {
    sessionId: string; workspaceId: string; actorUserId: string;
    turn: { role: string; content: string }; now?: Date;
  }): Promise<{ id: string; turnsStored: number; updatedAt: string }> {
    const session = await this.resumeSession({
      sessionId: params.sessionId, expectedWorkspaceId: params.workspaceId,
      actorUserId: params.actorUserId,
    });
    const turns = Array.isArray(session.modelConfig.turns)
      ? [...(session.modelConfig.turns as unknown[])] : [];
    turns.push({ role: params.turn.role.slice(0, 40),
      content: params.turn.content.slice(0, 4000),
      at: (params.now ?? new Date()).toISOString() });
    const bounded = turns.slice(-50);
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      "UPDATE hermes_sessions SET model_config_json = $1, status = 'active', updated_at = $2 WHERE id = $3 AND workspace_id = $4",
      [JSON.stringify({ ...session.modelConfig, turns: bounded }), nowIso, params.sessionId, params.workspaceId],
    );
    return { id: params.sessionId, turnsStored: bounded.length, updatedAt: nowIso };
  }

  public async pauseSession(params: {
    sessionId: string; workspaceId: string; actorUserId: string; now?: Date;
  }): Promise<{ id: string; status: "paused" }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const res = await this.db.query(
      "UPDATE hermes_sessions SET status = 'paused', updated_at = $1 WHERE id = $2 AND workspace_id = $3 AND status = 'active'",
      [(params.now ?? new Date()).toISOString(), params.sessionId, params.workspaceId],
    );
    if (res.rowCount === 0) throw new NotFoundError(`Active Hermes session not found: ${params.sessionId}`);
    return { id: params.sessionId, status: "paused" };
  }

  public async closeSession(params: {
    sessionId: string;
    workspaceId: string;
    actorUserId: string;
    now?: Date;
  }): Promise<{ id: string; status: "closed" }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const nowIso = (params.now ?? new Date()).toISOString();
    const res = await this.db.query(
      "UPDATE hermes_sessions SET status = 'closed', updated_at = $1 WHERE id = $2 AND workspace_id = $3",
      [nowIso, params.sessionId, params.workspaceId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundError(`Hermes session not found: ${params.sessionId}`);
    }
    return { id: params.sessionId, status: "closed" };
  }

  /**
   * B-004 session recovery after restart/interruption: resumes (paused ->
   * active), returns bounded checkpoint turns and an explicit recovery
   * state. Closed sessions and cross-workspace access fail closed via
   * resumeSession; nothing is silently recreated.
   */
  public async recoverSession(params: {
    sessionId: string; workspaceId: string; actorUserId: string;
  }): Promise<{ session: HermesSessionRecord;
    turns: Array<{ role: string; content: string; at: string }>;
    recoveryState: "resumed_with_checkpoint" | "resumed_empty";
    lastTurnAt: string | null }> {
    const session = await this.resumeSession({
      sessionId: params.sessionId, expectedWorkspaceId: params.workspaceId,
      actorUserId: params.actorUserId });
    const rawTurns = Array.isArray(session.modelConfig.turns)
      ? session.modelConfig.turns as Array<Record<string, unknown>> : [];
    const turns = rawTurns.slice(-50).map((t) => ({
      role: String(t.role ?? "unknown").slice(0, 40),
      content: String(t.content ?? "").slice(0, 4000),
      at: String(t.at ?? "") }));
    return { session, turns,
      recoveryState: turns.length ? "resumed_with_checkpoint" : "resumed_empty",
      lastTurnAt: turns.length ? turns[turns.length - 1]!.at || null : null };
  }

  /** Recoverable (active/paused) sessions for a workspace, newest first. */
  public async listRecoverableSessions(workspaceId: string, actorUserId: string): Promise<
    Array<{ id: string; agentRole: HermesAgentRole; status: HermesSessionStatus;
      turnsStored: number; updatedAt: string }>> {
    const sessions = await this.listWorkspaceSessions(workspaceId, actorUserId);
    return sessions.filter((x) => x.status !== "closed").map((x) => ({
      id: x.id, agentRole: x.agentRole, status: x.status,
      turnsStored: Array.isArray(x.modelConfig.turns) ? x.modelConfig.turns.length : 0,
      updatedAt: x.updatedAt }));
  }

  public async listWorkspaceSessions(
    workspaceId: string,
    actorUserId: string,
  ): Promise<HermesSessionRecord[]> {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      project_id: string | null;
      mission_id: string | null;
      owner_user_id: string;
      agent_role: HermesAgentRole;
      hermes_session_ref: string;
      model_config_json: string;
      status: HermesSessionStatus;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, workspace_id, project_id, mission_id, owner_user_id, agent_role,
              hermes_session_ref, model_config_json, status, created_at, updated_at
       FROM hermes_sessions
       WHERE workspace_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [workspaceId],
    );
    return res.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      projectId: row.project_id,
      missionId: row.mission_id,
      ownerUserId: row.owner_user_id,
      agentRole: row.agent_role,
      hermesSessionRef: row.hermes_session_ref,
      modelConfig: JSON.parse(row.model_config_json) as Record<string, unknown>,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }
}
