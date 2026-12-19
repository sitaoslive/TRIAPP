import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { AuthorizationError, ValidationError } from "../../errors/app-error.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type ExecutionTraceStatus = "started" | "completed" | "failed" | "blocked" | "halted";
export type OssDecision = "approved_poc" | "approved_pinned" | "deferred" | "rejected";
export type ComputeEngineType =
  | "ollama"
  | "llama_cpp"
  | "cloud_omniroute"
  | "cloud_neokens"
  | "deterministic";

export interface ExecutionTraceRecord {
  id: string;
  workspaceId: string;
  projectId: string | null;
  agentId: string;
  capabilityId: string;
  status: ExecutionTraceStatus;
  costCents: number;
  durationMs: number;
  errorClassification: string | null;
  evidenceRef: string;
  recordedAt: string;
}

export interface OssEvaluationRecord {
  id: string;
  workspaceId: string;
  name: string;
  repoUrl: string;
  category: string;
  license: string;
  pinnedVersion: string | null;
  maintenanceScore: number;
  securityScore: number;
  compatibilityScore: number;
  commercialValueScore: number;
  decision: OssDecision;
  rationale: string;
  evaluatedAt: string;
}

export interface ComputeBenchmarkRecord {
  id: string;
  workspaceId: string;
  engine: ComputeEngineType;
  modelName: string;
  reasoningScore: number;
  toolCallAccuracyPct: number;
  structuredOutputPct: number;
  latencyMs: number;
  memoryMb: number;
  estimatedCostPer1kCents: number;
  paidGpuRequired: boolean;
  ownerGpuApproved: boolean;
  approvedForRouting: boolean;
  benchmarkedAt: string;
}

const RESTRICTED_COMMERCIAL_LICENSES = new Set([
  "AGPL-3.0",
  "AGPL-3.0-ONLY",
  "GPL-3.0-ONLY",
  "SSPL-1.0",
  "UNLICENSED",
  "PROPRIETARY_UNKNOWN",
]);

function scrubTraceSensitiveStrings(raw: string): string {
  return raw
    .replace(/(postgresql|postgres|mysql|mongodb):\/\/[^\s"']+/gi, "$1://[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._-]{12,}/gi, "Bearer [REDACTED]")
    .replace(/\b(sk-[A-Za-z0-9_-]{10,}|ghp_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9_-]{8,})\b/g, "[REDACTED_SECRET]");
}

/**
 * Part IV Universal Platform Operations:
 * - Section 15: Centralized Observability & Execution Trace Ledger (auto-redacted)
 * - Section 26: Governed Open-Source Discovery & Commercial License Guard
 * - Section 4: Local Intelligence & Compute Benchmarks (Paid GPU Approval Guard)
 * - Section 31: Disaster Recovery Posture Summary
 */
export class UniversalPlatformOpsService {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;

  public constructor(params: { db: DatabaseClient; workspaces: WorkspaceService }) {
    this.db = params.db;
    this.workspaces = params.workspaces;
  }

  public async recordExecutionTrace(params: {
    workspaceId: string;
    actorUserId: string;
    projectId?: string | null;
    agentId: string;
    capabilityId: string;
    status: ExecutionTraceStatus;
    costCents: number;
    durationMs: number;
    errorClassification?: string | null;
    evidenceRef: string;
  }): Promise<ExecutionTraceRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    if (!params.agentId.trim() || !params.capabilityId.trim() || !params.evidenceRef.trim()) {
      throw new ValidationError("agentId, capabilityId, and evidenceRef are required");
    }

    const id = randomUUID();
    const nowIso = new Date().toISOString();
    const cleanEvidence = scrubTraceSensitiveStrings(params.evidenceRef.trim());
    const cleanError = params.errorClassification
      ? scrubTraceSensitiveStrings(params.errorClassification.trim())
      : null;

    await this.db.query(
      `INSERT INTO execution_traces (
         id, workspace_id, project_id, agent_id, capability_id,
         status, cost_cents, duration_ms, error_classification, evidence_ref, recorded_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        params.workspaceId,
        params.projectId ?? null,
        params.agentId.trim(),
        params.capabilityId.trim(),
        params.status,
        params.costCents,
        params.durationMs,
        cleanError,
        cleanEvidence,
        nowIso,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      projectId: params.projectId ?? null,
      agentId: params.agentId.trim(),
      capabilityId: params.capabilityId.trim(),
      status: params.status,
      costCents: params.costCents,
      durationMs: params.durationMs,
      errorClassification: cleanError,
      evidenceRef: cleanEvidence,
      recordedAt: nowIso,
    };
  }

  public async listExecutionTraces(params: {
    workspaceId: string;
    actorUserId: string;
    limit?: number;
  }): Promise<ExecutionTraceRecord[]> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const limit = Math.min(100, Math.max(1, params.limit ?? 50));
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      project_id: string | null;
      agent_id: string;
      capability_id: string;
      status: ExecutionTraceStatus;
      cost_cents: number | string;
      duration_ms: number | string;
      error_classification: string | null;
      evidence_ref: string;
      recorded_at: string;
    }>(
      `SELECT * FROM execution_traces WHERE workspace_id = $1 ORDER BY recorded_at DESC LIMIT $2`,
      [params.workspaceId, limit],
    );

    return res.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      projectId: row.project_id,
      agentId: row.agent_id,
      capabilityId: row.capability_id,
      status: row.status,
      costCents: Number(row.cost_cents),
      durationMs: Number(row.duration_ms),
      errorClassification: row.error_classification,
      evidenceRef: row.evidence_ref,
      recordedAt: String(row.recorded_at),
    }));
  }

  public async evaluateOssCandidate(params: {
    workspaceId: string;
    actorUserId: string;
    name: string;
    repoUrl: string;
    category: string;
    license: string;
    pinnedVersion?: string | null;
    maintenanceScore: number;
    securityScore: number;
    compatibilityScore: number;
    commercialValueScore: number;
    decision: OssDecision;
    rationale: string;
  }): Promise<OssEvaluationRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const normalizedLicense = params.license.trim().toUpperCase();

    if (params.decision === "approved_pinned") {
      if (!params.pinnedVersion || !params.pinnedVersion.trim()) {
        throw new ValidationError(
          "Part IV Section 26: approved_pinned open-source dependencies must specify an exact pinnedVersion",
        );
      }
      if (RESTRICTED_COMMERCIAL_LICENSES.has(normalizedLicense)) {
        throw new AuthorizationError(
          `Open-source dependency "${params.name}" with license "${normalizedLicense}" cannot be approved_pinned for closed commercial distribution`,
          "AUTHORIZATION_DENIED",
        );
      }
    }

    const id = randomUUID();
    const nowIso = new Date().toISOString();
    const pinnedVersion = params.pinnedVersion?.trim() || null;

    await this.db.query(
      `INSERT INTO oss_evaluations (
         id, workspace_id, name, repo_url, category, license, pinned_version,
         maintenance_score, security_score, compatibility_score, commercial_value_score,
         decision, rationale, evaluated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (workspace_id, repo_url) DO UPDATE SET
         name = EXCLUDED.name,
         category = EXCLUDED.category,
         license = EXCLUDED.license,
         pinned_version = EXCLUDED.pinned_version,
         maintenance_score = EXCLUDED.maintenance_score,
         security_score = EXCLUDED.security_score,
         compatibility_score = EXCLUDED.compatibility_score,
         commercial_value_score = EXCLUDED.commercial_value_score,
         decision = EXCLUDED.decision,
         rationale = EXCLUDED.rationale,
         evaluated_at = EXCLUDED.evaluated_at`,
      [
        id,
        params.workspaceId,
        params.name.trim(),
        params.repoUrl.trim(),
        params.category.trim(),
        normalizedLicense,
        pinnedVersion,
        params.maintenanceScore,
        params.securityScore,
        params.compatibilityScore,
        params.commercialValueScore,
        params.decision,
        params.rationale.trim(),
        nowIso,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      name: params.name.trim(),
      repoUrl: params.repoUrl.trim(),
      category: params.category.trim(),
      license: normalizedLicense,
      pinnedVersion,
      maintenanceScore: params.maintenanceScore,
      securityScore: params.securityScore,
      compatibilityScore: params.compatibilityScore,
      commercialValueScore: params.commercialValueScore,
      decision: params.decision,
      rationale: params.rationale.trim(),
      evaluatedAt: nowIso,
    };
  }

  public async listOssEvaluations(params: {
    workspaceId: string;
    actorUserId: string;
  }): Promise<OssEvaluationRecord[]> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      name: string;
      repo_url: string;
      category: string;
      license: string;
      pinned_version: string | null;
      maintenance_score: number | string;
      security_score: number | string;
      compatibility_score: number | string;
      commercial_value_score: number | string;
      decision: OssDecision;
      rationale: string;
      evaluated_at: string;
    }>(
      `SELECT * FROM oss_evaluations WHERE workspace_id = $1 ORDER BY evaluated_at DESC`,
      [params.workspaceId],
    );

    return res.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      repoUrl: row.repo_url,
      category: row.category,
      license: row.license,
      pinnedVersion: row.pinned_version,
      maintenanceScore: Number(row.maintenance_score),
      securityScore: Number(row.security_score),
      compatibilityScore: Number(row.compatibility_score),
      commercialValueScore: Number(row.commercial_value_score),
      decision: row.decision,
      rationale: row.rationale,
      evaluatedAt: String(row.evaluated_at),
    }));
  }

  public async recordComputeBenchmark(params: {
    workspaceId: string;
    actorUserId: string;
    engine: ComputeEngineType;
    modelName: string;
    reasoningScore: number;
    toolCallAccuracyPct: number;
    structuredOutputPct: number;
    latencyMs: number;
    memoryMb: number;
    estimatedCostPer1kCents: number;
    paidGpuRequired: boolean;
    ownerGpuApproved: boolean;
    approvedForRouting: boolean;
  }): Promise<ComputeBenchmarkRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");

    // Part IV Section 4: Never provision or approve paid GPU inference without explicit owner approval
    if (params.paidGpuRequired && !params.ownerGpuApproved && params.approvedForRouting) {
      throw new AuthorizationError(
        "Part IV Section 4: Paid GPU infrastructure cannot be approved for routing without explicit ownerGpuApproved authorization",
        "AUTHORIZATION_DENIED",
      );
    }

    const id = randomUUID();
    const nowIso = new Date().toISOString();

    await this.db.query(
      `INSERT INTO compute_benchmarks (
         id, workspace_id, engine, model_name, reasoning_score,
         tool_call_accuracy_pct, structured_output_pct, latency_ms, memory_mb,
         estimated_cost_per_1k_cents, paid_gpu_required, owner_gpu_approved,
         approved_for_routing, benchmarked_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        id,
        params.workspaceId,
        params.engine,
        params.modelName.trim(),
        params.reasoningScore,
        params.toolCallAccuracyPct,
        params.structuredOutputPct,
        params.latencyMs,
        params.memoryMb,
        params.estimatedCostPer1kCents,
        params.paidGpuRequired,
        params.ownerGpuApproved,
        params.approvedForRouting,
        nowIso,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      engine: params.engine,
      modelName: params.modelName.trim(),
      reasoningScore: params.reasoningScore,
      toolCallAccuracyPct: params.toolCallAccuracyPct,
      structuredOutputPct: params.structuredOutputPct,
      latencyMs: params.latencyMs,
      memoryMb: params.memoryMb,
      estimatedCostPer1kCents: params.estimatedCostPer1kCents,
      paidGpuRequired: params.paidGpuRequired,
      ownerGpuApproved: params.ownerGpuApproved,
      approvedForRouting: params.approvedForRouting,
      benchmarkedAt: nowIso,
    };
  }

  public async listComputeBenchmarks(params: {
    workspaceId: string;
    actorUserId: string;
  }): Promise<ComputeBenchmarkRecord[]> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      engine: ComputeEngineType;
      model_name: string;
      reasoning_score: number | string;
      tool_call_accuracy_pct: number | string;
      structured_output_pct: number | string;
      latency_ms: number | string;
      memory_mb: number | string;
      estimated_cost_per_1k_cents: number | string;
      paid_gpu_required: boolean | number;
      owner_gpu_approved: boolean | number;
      approved_for_routing: boolean | number;
      benchmarked_at: string;
    }>(
      `SELECT * FROM compute_benchmarks WHERE workspace_id = $1 ORDER BY benchmarked_at DESC`,
      [params.workspaceId],
    );

    return res.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      engine: row.engine,
      modelName: row.model_name,
      reasoningScore: Number(row.reasoning_score),
      toolCallAccuracyPct: Number(row.tool_call_accuracy_pct),
      structuredOutputPct: Number(row.structured_output_pct),
      latencyMs: Number(row.latency_ms),
      memoryMb: Number(row.memory_mb),
      estimatedCostPer1kCents: Number(row.estimated_cost_per_1k_cents),
      paidGpuRequired: Boolean(row.paid_gpu_required),
      ownerGpuApproved: Boolean(row.owner_gpu_approved),
      approvedForRouting: Boolean(row.approved_for_routing),
      benchmarkedAt: String(row.benchmarked_at),
    }));
  }

  public async getDisasterRecoveryStatus(params: {
    workspaceId: string;
    actorUserId: string;
  }): Promise<{
    workspaceId: string;
    rpoTargetMinutes: number;
    rtoTargetMinutes: number;
    backupMechanism: string;
    restoreDrillCommand: string;
    tracesRecorded: number;
    ossEvaluationsRecorded: number;
    computeBenchmarksRecorded: number;
    checkedAt: string;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const [tracesRes, ossRes, benchRes] = await Promise.all([
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM execution_traces WHERE workspace_id = $1`,
        [params.workspaceId],
      ),
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM oss_evaluations WHERE workspace_id = $1`,
        [params.workspaceId],
      ),
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM compute_benchmarks WHERE workspace_id = $1`,
        [params.workspaceId],
      ),
    ]);

    return {
      workspaceId: params.workspaceId,
      rpoTargetMinutes: 15,
      rtoTargetMinutes: 30,
      backupMechanism: "Offline verified git bundle + SHA-256 manifest + Supabase automated WAL/PITR",
      restoreDrillCommand: "npm run backup:verify && git clone <bundle> <isolated-restore-dir>",
      tracesRecorded: Number(tracesRes.rows[0]?.cnt ?? 0),
      ossEvaluationsRecorded: Number(ossRes.rows[0]?.cnt ?? 0),
      computeBenchmarksRecorded: Number(benchRes.rows[0]?.cnt ?? 0),
      checkedAt: new Date().toISOString(),
    };
  }
}
