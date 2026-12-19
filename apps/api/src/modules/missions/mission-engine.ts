import { createHash, randomUUID } from "node:crypto";
import {
  AutonomyLevelSchema,
  MissionContractSchema,
  ProjectContractSchema,
  QualityInspectionContractSchema,
  type AutonomyLevel,
  type MissionContract,
  type ProjectContract,
  type QualityInspectionContract,
} from "@triapp/contracts";
import type { DatabaseClient } from "../../db/types.js";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../errors/app-error.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export class MissionAndSentinelEngine {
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

  public async createProject(params: {
    workspaceId: string;
    actorUserId: string;
    name: string;
    objective: string;
    now?: Date;
  }): Promise<ProjectContract> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    if (!params.name.trim() || !params.objective.trim()) {
      throw new ValidationError("Project name and objective are required");
    }

    const id = randomUUID();
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();
    const project = ProjectContractSchema.parse({
      schemaVersion: 1,
      id,
      workspaceId: params.workspaceId,
      name: params.name.trim(),
      objective: params.objective.trim(),
      status: "active",
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO projects (id, workspace_id, name, objective, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          project.id,
          project.workspaceId,
          project.name,
          project.objective,
          project.status,
          project.createdAt,
          project.updatedAt,
        ],
      );
      await this.outbox.enqueue(
        {
          eventId: `project.created:${project.id}`,
          workspaceId: project.workspaceId,
          eventType: "project.created",
          payload: { projectId: project.id, name: project.name },
          now,
        },
        tx,
      );
    });

    return project;
  }

  public async createMission(params: {
    workspaceId: string;
    projectId: string;
    actorUserId: string;
    objective: string;
    priority: MissionContract["priority"];
    autonomyLevel: AutonomyLevel;
    budgetCapCents: number;
    stopConditions: string[];
    now?: Date;
  }): Promise<MissionContract> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    const level = AutonomyLevelSchema.parse(params.autonomyLevel);

    const projectCheck = await this.db.query<{ id: string }>(
      "SELECT id FROM projects WHERE id = $1 AND workspace_id = $2",
      [params.projectId, params.workspaceId],
    );
    if (projectCheck.rows.length === 0) {
      throw new NotFoundError("Project not found in workspace");
    }

    const id = randomUUID();
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();
    const mission = MissionContractSchema.parse({
      schemaVersion: 1,
      id,
      workspaceId: params.workspaceId,
      projectId: params.projectId,
      objective: params.objective.trim(),
      priority: params.priority,
      autonomyLevel: level,
      budgetCapCents: params.budgetCapCents,
      status: "approved",
      stopConditions: params.stopConditions,
      createdAt: nowIso,
    });

    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO missions
          (id, workspace_id, project_id, objective, priority, autonomy_level, budget_cap_cents, status, stop_conditions_json, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          mission.id,
          mission.workspaceId,
          mission.projectId,
          mission.objective,
          mission.priority,
          mission.autonomyLevel,
          mission.budgetCapCents,
          mission.status,
          JSON.stringify(mission.stopConditions),
          nowIso,
          nowIso,
        ],
      );
      await this.outbox.enqueue(
        {
          eventId: `mission.approved:${mission.id}`,
          workspaceId: mission.workspaceId,
          eventType: "mission.approved",
          payload: {
            missionId: mission.id,
            projectId: mission.projectId,
            autonomyLevel: mission.autonomyLevel,
          },
          now,
        },
        tx,
      );
    });

    return mission;
  }

  /**
   * Part 18 Section 5: Independent SENTINEL verification pipeline.
   * Computes a real SHA-256 artifact hash and independently inspects artifact contents
   * for placeholders, embedded secrets, fabricated revenue guarantees, and empty payloads.
   * Producing agents CANNOT suppress detected defects or force a passing evaluation.
   */
  public async evaluateArtifactIndependently(params: {
    workspaceId: string;
    targetType: QualityInspectionContract["targetType"];
    targetId: string;
    producerAgent: string;
    artifactPayload: Record<string, unknown>;
    producerReportedDefects?: string[];
    policyVersion?: string;
    now?: Date;
  }): Promise<{
    inspection: QualityInspectionContract;
    evaluatorId: string;
    artifactHash: string;
    criteriaEvaluated: string[];
    policyVersion: string;
  }> {
    const policyVersion = params.policyVersion ?? "sentinel-policy-v1.8";
    const evaluatorId = "SENTINEL_INDEPENDENT_V1";
    const serialized = JSON.stringify(params.artifactPayload ?? {});
    const artifactHash = createHash("sha256").update(serialized).digest("hex");

    const independentDefects: string[] = [];
    const criteriaEvaluated = [
      "non_empty_artifact_schema",
      "zero_production_placeholders",
      "zero_embedded_credentials",
      "zero_fabricated_revenue_guarantees",
      "independent_producer_separation",
    ];

    if (params.producerAgent.trim().toUpperCase() === "SENTINEL") {
      independentDefects.push("producer_self_certification_forbidden");
    }

    if (!params.artifactPayload || Object.keys(params.artifactPayload).length === 0) {
      independentDefects.push("empty_artifact_output");
    }

    // Independent security & integrity checks on actual artifact content
    const secretPatterns: Array<[RegExp, string]> = [
      [/\bsk-[A-Za-z0-9]{16,}\b/, "embedded_openai_secret_detected"],
      [/\bghp_[A-Za-z0-9]{20,}\b/, "embedded_github_token_detected"],
      [/\bAKIA[0-9A-Z]{16}\b/, "embedded_aws_key_detected"],
      [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "embedded_private_key_detected"],
    ];
    for (const [pattern, code] of secretPatterns) {
      if (pattern.test(serialized)) {
        independentDefects.push(code);
      }
    }

    const placeholderPattern = /\b(TODO_PRODUCTION|TBD_PLACEHOLDER|MOCK_ONLY_RESULT|FAKE_SUCCESS)\b/i;
    if (placeholderPattern.test(serialized)) {
      independentDefects.push("production_placeholder_detected");
    }

    const guaranteePattern = /\b(guaranteed\s+(revenue|profit|income|10x)|100%\s+guaranteed\s+roi)\b/i;
    if (guaranteePattern.test(serialized)) {
      independentDefects.push("prohibited_unverified_revenue_guarantee");
    }

    const combinedDefects = Array.from(
      new Set([
        ...independentDefects,
        ...(params.producerReportedDefects ?? []).map((d) => d.trim()).filter((d) => d.length > 0),
      ]),
    );

    const evidenceSummary =
      `[${evaluatorId} policy=${policyVersion} sha256=${artifactHash.slice(0, 16)}] ` +
      `producer=${params.producerAgent} criteria=${criteriaEvaluated.length} defects=${combinedDefects.length}`;

    const inspection = await this.recordSentinelInspection({
      workspaceId: params.workspaceId,
      targetType: params.targetType,
      targetId: params.targetId,
      criticalDefects: combinedDefects,
      evidenceSummary,
      ...(params.now !== undefined ? { now: params.now } : {}),
    });

    return {
      inspection,
      evaluatorId,
      artifactHash,
      criteriaEvaluated,
      policyVersion,
    };
  }

  /**
   * SENTINEL independent deterministic verification:
   * Critical defects ALWAYS force passed=false regardless of any caller claim.
   */
  public async recordSentinelInspection(params: {
    workspaceId: string;
    targetType: QualityInspectionContract["targetType"];
    targetId: string;
    criticalDefects: string[];
    evidenceSummary: string;
    now?: Date;
  }): Promise<QualityInspectionContract> {
    if (!params.evidenceSummary.trim()) {
      throw new ValidationError("SENTINEL inspection requires explicit evidenceSummary");
    }
    const defects = params.criticalDefects.map((d) => d.trim()).filter((d) => d.length > 0);
    const passed = defects.length === 0;
    const id = randomUUID();
    const now = params.now ?? new Date();
    let inspection!: QualityInspectionContract;

    await this.db.withTransaction(async (tx) => {
      if (params.targetType === "mission_output") {
        const lockClause = this.db.engine === "postgres" ? " FOR UPDATE" : "";
        await tx.query<{ id: string }>(
          `SELECT id FROM missions WHERE id = $1 AND workspace_id = $2${lockClause}`,
          [params.targetId, params.workspaceId],
        );
      }

      const lockClause = this.db.engine === "postgres" ? " FOR UPDATE" : "";
      const latest = await tx.query<{ inspected_at: string }>(
        `SELECT inspected_at FROM quality_inspections
         WHERE workspace_id = $1 AND target_type = $2 AND target_id = $3
         ORDER BY inspected_at DESC, id DESC
         LIMIT 1${lockClause}`,
        [params.workspaceId, params.targetType, params.targetId],
      );
      const previousTime = latest.rows[0] ? Date.parse(latest.rows[0].inspected_at) : -Infinity;
      const inspectedAt = new Date(Math.max(now.getTime(), previousTime + 1)).toISOString();
      inspection = QualityInspectionContractSchema.parse({
        schemaVersion: 1,
        id,
        workspaceId: params.workspaceId,
        targetType: params.targetType,
        targetId: params.targetId,
        inspector: "SENTINEL",
        passed,
        criticalDefects: defects,
        evidenceSummary: params.evidenceSummary.trim(),
        inspectedAt,
      });

      await tx.query(
        `INSERT INTO quality_inspections
          (id, workspace_id, target_type, target_id, inspector, passed, critical_defects_json, evidence_summary, inspected_at)
         VALUES ($1, $2, $3, $4, 'SENTINEL', $5, $6, $7, $8)`,
        [
          inspection.id,
          inspection.workspaceId,
          inspection.targetType,
          inspection.targetId,
          inspection.passed,
          JSON.stringify(inspection.criticalDefects),
          inspection.evidenceSummary,
          inspection.inspectedAt,
        ],
      );
      await this.outbox.enqueue(
        {
          eventId: `quality.inspection:${inspection.id}`,
          workspaceId: inspection.workspaceId,
          eventType: passed ? "quality.inspection.passed" : "quality.inspection.failed",
          payload: {
            inspectionId: inspection.id,
            targetId: inspection.targetId,
            passed,
            defectCount: defects.length,
          },
          now: new Date(inspectedAt),
        },
        tx,
      );
    });

    return inspection;
  }

  /**
   * Completes a mission only when its latest SENTINEL inspection passes.
   */
  public async completeMissionWithSentinelEvidence(params: {
    workspaceId: string;
    missionId: string;
    actorUserId: string;
    now?: Date;
  }): Promise<MissionContract> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");

    const nowIso = (params.now ?? new Date()).toISOString();
    return this.db.withTransaction(async (tx) => {
      const lockClause = this.db.engine === "postgres" ? " FOR UPDATE" : "";
      const rowRes = await tx.query<{
        id: string;
        workspace_id: string;
        project_id: string;
        objective: string;
        priority: string;
        autonomy_level: number;
        budget_cap_cents: number | string;
        stop_conditions_json: string;
        created_at: string;
      }>(
        `SELECT id, workspace_id, project_id, objective, priority, autonomy_level, budget_cap_cents, stop_conditions_json, created_at
         FROM missions WHERE id = $1 AND workspace_id = $2${lockClause}`,
        [params.missionId, params.workspaceId],
      );
      const row = rowRes.rows[0];
      if (!row) {
        throw new NotFoundError("Mission not found");
      }

      const latestInspection = await tx.query<{ passed: boolean | number }>(
        `SELECT passed FROM quality_inspections
         WHERE workspace_id = $1 AND target_type = 'mission_output' AND target_id = $2
         ORDER BY inspected_at DESC, id DESC
         LIMIT 1`,
        [params.workspaceId, params.missionId],
      );
      if (latestInspection.rows.length === 0 || !Boolean(latestInspection.rows[0]?.passed)) {
        throw new ConflictError(
          "Mission cannot be marked completed unless its latest SENTINEL inspection passes",
        );
      }

      await tx.query(
        "UPDATE missions SET status = 'completed', updated_at = $1 WHERE id = $2 AND workspace_id = $3",
        [nowIso, params.missionId, params.workspaceId],
      );

      return MissionContractSchema.parse({
        schemaVersion: 1,
        id: row.id,
        workspaceId: row.workspace_id,
        projectId: row.project_id,
        objective: row.objective,
        priority: row.priority,
        autonomyLevel: row.autonomy_level,
        budgetCapCents: Number(row.budget_cap_cents),
        status: "completed",
        stopConditions: JSON.parse(row.stop_conditions_json) as string[],
        createdAt: row.created_at,
      });
    });
  }
}
