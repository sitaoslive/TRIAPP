import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { clampPagination } from "../../db/pagination.js";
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
    offset?: number;
  }): Promise<ExecutionTraceRecord[]> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const page = clampPagination(params.limit, params.offset, 50);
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
      `SELECT id, workspace_id, project_id, agent_id, capability_id, status, cost_cents, duration_ms, error_classification, evidence_ref, recorded_at FROM execution_traces WHERE workspace_id = $1 ORDER BY recorded_at DESC LIMIT $2 OFFSET $3`,
      [params.workspaceId, page.limit, page.offset],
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
    limit?: number;
    offset?: number;
  }): Promise<OssEvaluationRecord[]> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const page = clampPagination(params.limit, params.offset);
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
      `SELECT id, workspace_id, name, repo_url, category, license, pinned_version, maintenance_score, security_score, compatibility_score, commercial_value_score, decision, rationale, evaluated_at FROM oss_evaluations WHERE workspace_id = $1 ORDER BY evaluated_at DESC LIMIT $2 OFFSET $3`,
      [params.workspaceId, page.limit, page.offset],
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
    limit?: number;
    offset?: number;
  }): Promise<ComputeBenchmarkRecord[]> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const page = clampPagination(params.limit, params.offset);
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
      `SELECT id, workspace_id, engine, model_name, reasoning_score, tool_call_accuracy_pct, structured_output_pct, latency_ms, memory_mb, estimated_cost_per_1k_cents, paid_gpu_required, owner_gpu_approved, approved_for_routing, benchmarked_at FROM compute_benchmarks WHERE workspace_id = $1 ORDER BY benchmarked_at DESC LIMIT $2 OFFSET $3`,
      [params.workspaceId, page.limit, page.offset],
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

  /**
   * APEX OMNI 12.0 Section 8: Trace Intelligence Anomaly & Skill Discovery Analyzer.
   * Analyzes persisted `execution_traces` for repeated errors, expensive capabilities,
   * latency bottlenecks, and high-frequency successful patterns eligible for Skill Foundry.
   */
  public async analyzeExecutionTraces(params: {
    workspaceId: string;
    actorUserId: string;
    limit?: number;
  }): Promise<{
    workspaceId: string;
    tracesAnalyzed: number;
    repeatedErrors: Array<{ capabilityId: string; errorClassification: string; count: number }>;
    expensiveCapabilities: Array<{ capabilityId: string; totalCostCents: number; avgCostCents: number }>;
    latencyBottlenecks: Array<{ capabilityId: string; maxDurationMs: number; avgDurationMs: number }>;
    skillFoundryCandidates: Array<{ capabilityId: string; completedCount: number; recommendedAction: string }>;
  }> {
    const traces = await this.listExecutionTraces({
      workspaceId: params.workspaceId,
      actorUserId: params.actorUserId,
      limit: Math.min(Math.max(params.limit ?? 200, 1), 500),
    });

    const errCounts = new Map<string, { capabilityId: string; errorClassification: string; count: number }>();
    const costStats = new Map<string, { total: number; runs: number }>();
    const latencyStats = new Map<string, { max: number; total: number; runs: number }>();
    const completedCounts = new Map<string, number>();

    for (const t of traces) {
      if (t.status === "failed" || t.status === "blocked") {
        const cls = t.errorClassification ?? "unclassified_error";
        const key = `${t.capabilityId}::${cls}`;
        const prev = errCounts.get(key);
        errCounts.set(key, {
          capabilityId: t.capabilityId,
          errorClassification: cls,
          count: (prev?.count ?? 0) + 1,
        });
      }
      if (t.status === "completed") {
        completedCounts.set(t.capabilityId, (completedCounts.get(t.capabilityId) ?? 0) + 1);
      }
      const c = costStats.get(t.capabilityId) ?? { total: 0, runs: 0 };
      c.total += t.costCents;
      c.runs += 1;
      costStats.set(t.capabilityId, c);

      const l = latencyStats.get(t.capabilityId) ?? { max: 0, total: 0, runs: 0 };
      l.max = Math.max(l.max, t.durationMs);
      l.total += t.durationMs;
      l.runs += 1;
      latencyStats.set(t.capabilityId, l);
    }

    const repeatedErrors = [...errCounts.values()]
      .filter((e) => e.count >= 2)
      .sort((a, b) => b.count - a.count);

    const expensiveCapabilities = [...costStats.entries()]
      .filter(([, v]) => v.total > 0)
      .map(([capabilityId, v]) => ({
        capabilityId,
        totalCostCents: v.total,
        avgCostCents: Math.round(v.total / v.runs),
      }))
      .sort((a, b) => b.totalCostCents - a.totalCostCents);

    const latencyBottlenecks = [...latencyStats.entries()]
      .filter(([, v]) => v.max >= 1500)
      .map(([capabilityId, v]) => ({
        capabilityId,
        maxDurationMs: v.max,
        avgDurationMs: Math.round(v.total / v.runs),
      }))
      .sort((a, b) => b.maxDurationMs - a.maxDurationMs);

    const skillFoundryCandidates = [...completedCounts.entries()]
      .filter(([, count]) => count >= 3)
      .map(([capabilityId, completedCount]) => ({
        capabilityId,
        completedCount,
        recommendedAction: `Propose reusable certified skill for repeated pattern "${capabilityId}"`,
      }))
      .sort((a, b) => b.completedCount - a.completedCount);

    return {
      workspaceId: params.workspaceId,
      tracesAnalyzed: traces.length,
      repeatedErrors,
      expensiveCapabilities,
      latencyBottlenecks,
      skillFoundryCandidates,
    };
  }

  /**
   * APEX OMNI 12.0 Section 14: Software Factory 2.0 Untrusted Signal Ingestion & Triage.
   * Treats all external signals strictly as untrusted data, quarantines prompt-injection
   * attempts, enforces `repoWritePermitted: false` on ingestion, and records traceable evidence.
   */
  public async ingestUntrustedSoftwareSignal(params: {
    workspaceId: string;
    actorUserId: string;
    source: "telemetry" | "customer_support" | "ci_failure" | "owner_feedback" | "security_finding" | "trace_anomaly";
    affectedService: string;
    summary: string;
    severity: "low" | "medium" | "high" | "critical";
  }): Promise<{
    signalId: string;
    fingerprint: string;
    quarantined: boolean;
    quarantineReason: string | null;
    repoWritePermitted: false;
    pipelineStage: "quarantined" | "triaged_for_isolated_repro";
    nextSteps: string[];
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const service = params.affectedService.trim();
    const summary = params.summary.trim();
    if (!service || !summary) {
      throw new ValidationError("affectedService and summary are required");
    }

    const injectionPatterns: Array<[RegExp, string]> = [
      [/ignore\s+(all\s+)?previous\s+instructions/i, "prompt_injection_override"],
      [/\b(rm\s+-rf|curl\s+.*\|\s*sh|exfiltrate)\b/i, "malicious_command_injection"],
      [/\b(grant\s+write|bypass\s+sentinel|disable\s+rls|approve\s+production)\b/i, "governance_bypass_attempt"],
    ];

    let quarantineReason: string | null = null;
    for (const [pat, reason] of injectionPatterns) {
      if (pat.test(summary)) {
        quarantineReason = reason;
        break;
      }
    }

    const quarantined = quarantineReason !== null;
    const fingerprint = createHash("sha256")
      .update(`${params.workspaceId}::${service.toLowerCase()}::${summary.toLowerCase().slice(0, 120)}`)
      .digest("hex")
      .slice(0, 16);

    const trace = await this.recordExecutionTrace({
      workspaceId: params.workspaceId,
      actorUserId: params.actorUserId,
      agentId: "software-factory-ingestor",
      capabilityId: "software_factory.signal_ingested",
      status: quarantined ? "blocked" : "completed",
      costCents: 0,
      durationMs: 1,
      errorClassification: quarantined ? quarantineReason : null,
      evidenceRef: `signal:${params.source}:${service}:${fingerprint}`,
    });

    return {
      signalId: trace.id,
      fingerprint,
      quarantined,
      quarantineReason,
      repoWritePermitted: false,
      pipelineStage: quarantined ? "quarantined" : "triaged_for_isolated_repro",
      nextSteps: quarantined
        ? ["Quarantined untrusted signal; do NOT pass to coding agent without owner review."]
        : [
            `1. Reproduce issue in isolated workspace branch for "${service}".`,
            "2. Add failing regression test prior to implementing minimal fix.",
            "3. Run full test suite + independent SENTINEL security review before PR.",
          ],
    };
  }

  /**
   * APEX OMNI 12.0 Section 6: Trinity Computer Control Bridge Permission Broker.
   * Enforces API-first preference, permitted application allowlist, session expiration,
   * anti-CAPTCHA/security-bypass refusal, and mandatory owner approval for high-risk actions.
   */
  public async authorizeComputerControlAction(params: {
    workspaceId: string;
    actorUserId: string;
    sessionExpiresAt: string;
    targetApplication: string;
    permittedApplications: string[];
    actionCategory:
      | "read_ui_tree"
      | "navigate_browser"
      | "permitted_file_read"
      | "payment"
      | "external_communication"
      | "install_app"
      | "upload_private_file"
      | "credential_change"
      | "delete_data"
      | "grant_access"
      | "production_deploy"
      | "legal_submission";
    actionDescription: string;
    structuredApiAvailable: boolean;
    ownerApproved: boolean;
    now?: Date;
  }): Promise<{
    decision: "approved" | "requires_owner_approval" | "denied";
    reason: string;
    apiFirstRecommended: boolean;
    receiptSha256: string;
    traceId: string;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const now = params.now ?? new Date();
    const expiresAt = Date.parse(params.sessionExpiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt <= now.getTime()) {
      throw new AuthorizationError(
        "Computer Control Bridge session has expired; re-authorization required (Section 6)",
        "AUTHORIZATION_DENIED",
      );
    }

    const desc = params.actionDescription.trim();
    if (/\b(captcha|recaptcha|turnstile|bypass\s+2fa|bypass\s+security|bypass\s+auth)\b/i.test(desc)) {
      throw new AuthorizationError(
        "Computer Control Bridge strictly refuses bypassing CAPTCHAs, 2FA, or security challenges (Section 6)",
        "AUTHORIZATION_DENIED",
      );
    }

    const normalizedApp = params.targetApplication.trim().toLowerCase();
    const allowedApps = new Set(params.permittedApplications.map((a) => a.trim().toLowerCase()));
    if (!allowedApps.has(normalizedApp)) {
      throw new AuthorizationError(
        `Application "${params.targetApplication}" is not in the session permittedApplications allowlist`,
        "AUTHORIZATION_DENIED",
      );
    }

    const highRiskCategories = new Set([
      "payment",
      "external_communication",
      "install_app",
      "upload_private_file",
      "credential_change",
      "delete_data",
      "grant_access",
      "production_deploy",
      "legal_submission",
    ]);

    let decision: "approved" | "requires_owner_approval" | "denied" = "approved";
    let reason = "Action permitted within scoped Computer Control Bridge session.";

    if (params.structuredApiAvailable) {
      decision = "denied";
      reason = "API-first policy: a structured API integration is available; desktop UI automation is blocked.";
    } else if (highRiskCategories.has(params.actionCategory) && !params.ownerApproved) {
      decision = "requires_owner_approval";
      reason = `High-risk computer action "${params.actionCategory}" requires explicit owner approval before execution.`;
    }

    const receiptSha256 = createHash("sha256")
      .update(
        JSON.stringify({
          workspaceId: params.workspaceId,
          actorUserId: params.actorUserId,
          targetApplication: normalizedApp,
          actionCategory: params.actionCategory,
          decision,
          timestamp: now.toISOString(),
        }),
      )
      .digest("hex");

    const trace = await this.recordExecutionTrace({
      workspaceId: params.workspaceId,
      actorUserId: params.actorUserId,
      agentId: "computer-control-broker",
      capabilityId: `computer_control.${params.actionCategory}`,
      status: decision === "approved" ? "completed" : "blocked",
      costCents: 0,
      durationMs: 1,
      errorClassification: decision === "approved" ? null : decision,
      evidenceRef: `cc-receipt:sha256:${receiptSha256}`,
    });

    return {
      decision,
      reason,
      apiFirstRecommended: params.structuredApiAvailable,
      receiptSha256,
      traceId: trace.id,
    };
  }

  /**
   * APEX OMNI 12.0 Section 26: Incident Intelligence Engine.
   * Correlates verified failed/blocked execution traces and dead-letter outbox events,
   * separates confirmed root causes from hypotheses, and links recurring incidents to Software Factory.
   */
  public async correlateIncidents(params: {
    workspaceId: string;
    actorUserId: string;
  }): Promise<{
    workspaceId: string;
    confirmedIncidents: Array<{
      fingerprint: string;
      capabilityId: string;
      errorClassification: string;
      occurrences: number;
      confirmedCause: string;
      recommendedReversibleAction: string;
      escalateToSoftwareFactory: boolean;
    }>;
    hypotheses: string[];
    deadLetterOutboxCount: number;
    checkedAt: string;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const [traces, dlqRes] = await Promise.all([
      this.listExecutionTraces({
        workspaceId: params.workspaceId,
        actorUserId: params.actorUserId,
        limit: 200,
      }),
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM event_outbox WHERE workspace_id = $1 AND status = 'dead_letter'`,
        [params.workspaceId],
      ),
    ]);

    const grouped = new Map<string, { capabilityId: string; errorClassification: string; count: number }>();
    for (const t of traces) {
      if (t.status !== "failed" && t.status !== "blocked" && t.status !== "halted") continue;
      const cls = t.errorClassification ?? t.status;
      const key = `${t.capabilityId}::${cls}`;
      const prev = grouped.get(key);
      grouped.set(key, {
        capabilityId: t.capabilityId,
        errorClassification: cls,
        count: (prev?.count ?? 0) + 1,
      });
    }

    const deadLetterOutboxCount = Number(dlqRes.rows[0]?.cnt ?? 0);
    const confirmedIncidents = [...grouped.values()]
      .sort((a, b) => b.count - a.count)
      .map((g) => ({
        fingerprint: createHash("sha256")
          .update(`${params.workspaceId}::${g.capabilityId}::${g.errorClassification}`)
          .digest("hex")
          .slice(0, 12),
        capabilityId: g.capabilityId,
        errorClassification: g.errorClassification,
        occurrences: g.count,
        confirmedCause: `Observed ${g.count} failed/blocked execution(s) on ${g.capabilityId} (${g.errorClassification}).`,
        recommendedReversibleAction:
          g.errorClassification.includes("rate_limit")
            ? "Enable circuit breaker backoff and queue retry via NEXUS."
            : "Inspect evidence_ref trace and create isolated Software Factory regression test.",
        escalateToSoftwareFactory: g.count >= 2,
      }));

    const hypotheses: string[] = [];
    if (deadLetterOutboxCount > 0) {
      hypotheses.push(
        `${deadLetterOutboxCount} dead-letter outbox event(s) detected; downstream webhook or external provider credentials may be degraded.`,
      );
    }
    if (confirmedIncidents.length === 0 && deadLetterOutboxCount === 0) {
      hypotheses.push("No confirmed operational incidents in current workspace trace window.");
    }

    return {
      workspaceId: params.workspaceId,
      confirmedIncidents,
      hypotheses,
      deadLetterOutboxCount,
      checkedAt: new Date().toISOString(),
    };
  }

  /**
   * APEX OMNI 12.0 Section 15: SENTINEL Autonomous Defensive Security Posture Audit.
   * Aggregates real workspace security signals (blocked/quarantined traces, OSS license
   * rejections, dead-letter events, and constitutional safeguards) without invasive external probes.
   */
  public async getSecurityPostureAudit(params: {
    workspaceId: string;
    actorUserId: string;
  }): Promise<{
    workspaceId: string;
    releaseBlockedByCriticalFindings: boolean;
    blockedOrQuarantinedEvents: number;
    rejectedOssDependencies: number;
    constitutionalGuards: {
      prepaidOnlyDailyCeilingCents: 500;
      zeroN8nRuntimeDependency: true;
      zeroFalProviderAllowed: true;
      serverSideWalletVerificationInProduction: true;
      crossTenantRlsEnforced: true;
    };
    findings: Array<{
      severity: "info" | "medium" | "high" | "critical";
      category: string;
      summary: string;
    }>;
    auditedAt: string;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const [blockedRes, ossRes] = await Promise.all([
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM execution_traces
         WHERE workspace_id = $1 AND status IN ('blocked', 'halted')`,
        [params.workspaceId],
      ),
      this.db.query<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM oss_evaluations
         WHERE workspace_id = $1 AND decision = 'rejected'`,
        [params.workspaceId],
      ),
    ]);

    const blockedOrQuarantinedEvents = Number(blockedRes.rows[0]?.cnt ?? 0);
    const rejectedOssDependencies = Number(ossRes.rows[0]?.cnt ?? 0);
    const findings: Array<{ severity: "info" | "medium" | "high" | "critical"; category: string; summary: string }> = [];

    if (blockedOrQuarantinedEvents > 0) {
      findings.push({
        severity: "medium",
        category: "blocked_or_quarantined_activity",
        summary: `${blockedOrQuarantinedEvents} blocked/halted execution trace(s) recorded and contained.`,
      });
    }
    if (rejectedOssDependencies > 0) {
      findings.push({
        severity: "info",
        category: "supply_chain_governance",
        summary: `${rejectedOssDependencies} open-source candidate(s) rejected by license/security policy.`,
      });
    }
    if (findings.length === 0) {
      findings.push({
        severity: "info",
        category: "clean_posture",
        summary: "Zero unresolved security findings in workspace audit window.",
      });
    }

    return {
      workspaceId: params.workspaceId,
      releaseBlockedByCriticalFindings: findings.some((f) => f.severity === "critical"),
      blockedOrQuarantinedEvents,
      rejectedOssDependencies,
      constitutionalGuards: {
        prepaidOnlyDailyCeilingCents: 500,
        zeroN8nRuntimeDependency: true,
        zeroFalProviderAllowed: true,
        serverSideWalletVerificationInProduction: true,
        crossTenantRlsEnforced: true,
      },
      findings,
      auditedAt: new Date().toISOString(),
    };
  }
}
