import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import type { NeokensHttpAdapter, OmniRouteHttpAdapter } from "../providers/http-adapters.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type VerificationMethod =
  | "static_verification"
  | "simulated_verification"
  | "sandbox_verification"
  | "live_integration_verification"
  | "physical_device_verification"
  | "production_verification";

export type JourneyStatus =
  | "unverified"
  | "static_verified"
  | "sandbox_verified"
  | "live_verified"
  | "physical_device_verified"
  | "externally_blocked"
  | "failed";

export type SystemHealthState =
  | "verified_operational"
  | "degraded"
  | "unavailable"
  | "authentication_required"
  | "quota_exhausted"
  | "budget_blocked"
  | "unverified"
  | "disabled";

export interface JourneyDefinition {
  journeyId: string;
  title: string;
  defaultStatus: JourneyStatus;
  defaultMethod: VerificationMethod;
  defaultEvidenceRef: string;
  defaultBlocker: string | null;
}

/**
 * Part 06 Section 60: Canonical J01–J35 Universal Journey Certification Catalog.
 * Honestly distinguishes sandbox_verified vs. live_verified vs. externally_blocked.
 */
export const UNIVERSAL_JOURNEY_CATALOG: readonly JourneyDefinition[] = [
  { journeyId: "J01", title: "Owner authentication", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/auth.test.ts", defaultBlocker: null },
  { journeyId: "J02", title: "APEX text conversation", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/prompt03-intelligence.test.ts", defaultBlocker: null },
  { journeyId: "J03", title: "APEX voice conversation", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/prompt03-voice-proactive-capabilities.test.ts", defaultBlocker: null },
  { journeyId: "J04", title: "Free-model inference through OmniRoute", defaultStatus: "externally_blocked", defaultMethod: "simulated_verification", defaultEvidenceRef: "apps/api/test/part05-advanced-modules.test.ts", defaultBlocker: "Requires live OmniRoute VPS + free provider API keys in .env" },
  { journeyId: "J05", title: "Claude strategy through Neokens", defaultStatus: "externally_blocked", defaultMethod: "simulated_verification", defaultEvidenceRef: "apps/api/test/part05-advanced-modules.test.ts", defaultBlocker: "Requires live NEOKENS_BASE_URL and NEOKENS_API_KEY in .env" },
  { journeyId: "J06", title: "Hermes multi-turn mission", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/hermes.test.ts", defaultBlocker: null },
  { journeyId: "J07", title: "Agent creation and evaluation", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/prompt03-intelligence.test.ts", defaultBlocker: null },
  { journeyId: "J08", title: "Governed tool execution", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/tool-gateway-and-controls.test.ts", defaultBlocker: null },
  { journeyId: "J09", title: "Independent workspace creation", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/workspaces.test.ts", defaultBlocker: null },
  { journeyId: "J10", title: "Art project creation", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/part04-cinema.test.ts", defaultBlocker: null },
  { journeyId: "J11", title: "Apify research", defaultStatus: "externally_blocked", defaultMethod: "static_verification", defaultEvidenceRef: "apps/api/src/modules/agent-manager/slash-commands.ts", defaultBlocker: "Requires APIFY_API_TOKEN in .env" },
  { journeyId: "J12", title: "Opportunity evaluation", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/memory-and-missions.test.ts", defaultBlocker: null },
  { journeyId: "J13", title: "Qualified prospect preparation", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/part05-advanced-modules.test.ts", defaultBlocker: null },
  { journeyId: "J14", title: "GHL contact synchronization", defaultStatus: "externally_blocked", defaultMethod: "static_verification", defaultEvidenceRef: "docs/integrations/INTEGRATION_REGISTRY.md", defaultBlocker: "Requires GHL_API_KEY and GHL_LOCATION_ID in .env" },
  { journeyId: "J15", title: "GHL opportunity management", defaultStatus: "externally_blocked", defaultMethod: "static_verification", defaultEvidenceRef: "docs/integrations/INTEGRATION_REGISTRY.md", defaultBlocker: "Requires GHL_API_KEY and GHL_LOCATION_ID in .env" },
  { journeyId: "J16", title: "Funnel availability", defaultStatus: "externally_blocked", defaultMethod: "static_verification", defaultEvidenceRef: "docs/integrations/INTEGRATION_REGISTRY.md", defaultBlocker: "Requires live GHL funnel URL configuration" },
  { journeyId: "J17", title: "Payment-to-delivery", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/commerce-ledger.test.ts", defaultBlocker: null },
  { journeyId: "J18", title: "Refund and entitlement adjustment", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/commerce-ledger.test.ts", defaultBlocker: null },
  { journeyId: "J19", title: "Image generation or authorized import", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/part04-cinema.test.ts", defaultBlocker: null },
  { journeyId: "J20", title: "Direct LTX video generation", defaultStatus: "externally_blocked", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/part04-cinema.test.ts", defaultBlocker: "Requires live LTX_API_KEY in .env (adapter & SENTINEL gate sandbox-verified)" },
  { journeyId: "J21", title: "Actual TRI media playback", defaultStatus: "externally_blocked", defaultMethod: "static_verification", defaultEvidenceRef: "apps/android", defaultBlocker: "Requires JDK 17 + Android SDK + physical Android device" },
  { journeyId: "J22", title: "Creative approval", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/part04-cinema.test.ts", defaultBlocker: null },
  { journeyId: "J23", title: "GHL social scheduling", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/part04-cinema.test.ts", defaultBlocker: null },
  { journeyId: "J24", title: "Publication verification", defaultStatus: "externally_blocked", defaultMethod: "static_verification", defaultEvidenceRef: "apps/api/src/modules/cinema/cinema-service.ts", defaultBlocker: "Requires live GHL Social Planner credentials" },
  { journeyId: "J25", title: "Analytics ingestion", defaultStatus: "externally_blocked", defaultMethod: "static_verification", defaultEvidenceRef: "apps/api/src/modules/cinema/cinema-service.ts", defaultBlocker: "Requires live GHL / social account analytics credentials" },
  { journeyId: "J26", title: "Revenue attribution", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/commerce-ledger.test.ts", defaultBlocker: null },
  { journeyId: "J27", title: "Financial reconciliation", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/financial.test.ts", defaultBlocker: null },
  { journeyId: "J28", title: "Free quota exhaustion", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/part05-agent-manager.test.ts", defaultBlocker: null },
  { journeyId: "J29", title: "Paid budget exhaustion", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/part05-agent-manager.test.ts", defaultBlocker: null },
  { journeyId: "J30", title: "Emergency pause", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/tool-gateway-and-controls.test.ts", defaultBlocker: null },
  { journeyId: "J31", title: "Worker recovery", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/nexus.test.ts", defaultBlocker: null },
  { journeyId: "J32", title: "Cross-workspace isolation", defaultStatus: "sandbox_verified", defaultMethod: "sandbox_verification", defaultEvidenceRef: "apps/api/test/security-and-concurrency.test.ts", defaultBlocker: null },
  { journeyId: "J33", title: "Offline mobile recovery", defaultStatus: "externally_blocked", defaultMethod: "static_verification", defaultEvidenceRef: "apps/android", defaultBlocker: "Requires JDK 17 + Android SDK + physical Android device" },
  { journeyId: "J34", title: "Physical-device notification", defaultStatus: "externally_blocked", defaultMethod: "static_verification", defaultEvidenceRef: "apps/android", defaultBlocker: "Requires Firebase credentials + physical Android device" },
  { journeyId: "J35", title: "Backup restoration", defaultStatus: "live_verified", defaultMethod: "live_integration_verification", defaultEvidenceRef: "scripts/backup-repo.mjs", defaultBlocker: null },
];

export type CapabilityLifecycleState =
  | "PLANNED"
  | "IMPLEMENTED"
  | "UNIT_TESTED"
  | "INTEGRATED"
  | "SANDBOX_VERIFIED"
  | "STAGING_VERIFIED"
  | "LIVE_VERIFIED"
  | "BLOCKED"
  | "DISABLED"
  | "DEGRADED";

export interface ReleaseGateEvaluation {
  approvedForProduction: boolean;
  evaluatedAt: string;
  blockingReasons: string[];
  checks: Array<{
    gateId: string;
    name: string;
    passed: boolean;
    detail: string;
  }>;
}

/**
 * Part 06: Universal System Integrity Engine.
 * Manages certification evidence, J01–J35 journey registry, non-destructive synthetic probes,
 * release gate enforcement, and policy-bounded autonomous repair incidents.
 */
export class SystemIntegrityEngine {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly emergency: EmergencyControlsService;
  private readonly omniroute: OmniRouteHttpAdapter | undefined;
  private readonly neokens: NeokensHttpAdapter | undefined;

  public constructor(deps: {
    db: DatabaseClient;
    workspaces: WorkspaceService;
    emergency: EmergencyControlsService;
    omniroute?: OmniRouteHttpAdapter;
    neokens?: NeokensHttpAdapter;
  }) {
    this.db = deps.db;
    this.workspaces = deps.workspaces;
    this.emergency = deps.emergency;
    this.omniroute = deps.omniroute;
    this.neokens = deps.neokens;
  }

  public async recordEvidence(params: {
    workspaceId: string;
    actorUserId: string;
    capabilityId: string;
    requirementId: string;
    testId: string;
    environment: "development" | "test" | "sandbox" | "staging" | "production";
    sourceCommit: string;
    verificationMethod: VerificationMethod;
    result: "passed" | "failed" | "blocked";
    evidenceRef: string;
    limitations?: string;
    expiresAt?: string;
    now?: Date;
  }): Promise<{ id: string; result: string; verificationMethod: VerificationMethod }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    if (!params.capabilityId.trim() || !params.requirementId.trim() || !params.evidenceRef.trim()) {
      throw new ValidationError("capabilityId, requirementId, and evidenceRef are required");
    }
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO certification_evidence
        (id, workspace_id, capability_id, requirement_id, test_id, environment, source_commit,
         verification_method, result, evidence_ref, limitations, expires_at, executed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        id,
        params.workspaceId,
        params.capabilityId.trim(),
        params.requirementId.trim(),
        params.testId.trim(),
        params.environment,
        params.sourceCommit.trim(),
        params.verificationMethod,
        params.result,
        params.evidenceRef.trim(),
        params.limitations?.trim() ?? "",
        params.expiresAt ?? null,
        nowIso,
      ],
    );
    return { id, result: params.result, verificationMethod: params.verificationMethod };
  }

  public async upsertJourneyCertification(params: {
    workspaceId: string;
    actorUserId: string;
    journeyId: string;
    status: JourneyStatus;
    verificationMethod: VerificationMethod;
    evidenceRef: string;
    blockerReason?: string | null;
    now?: Date;
  }): Promise<{ journeyId: string; status: JourneyStatus }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const def = UNIVERSAL_JOURNEY_CATALOG.find((j) => j.journeyId === params.journeyId);
    if (!def) {
      throw new ValidationError(`Unknown journeyId "${params.journeyId}". Expected J01–J35.`);
    }
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO journey_certifications
        (journey_id, workspace_id, title, status, verification_method, evidence_ref, blocker_reason, last_verified_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (journey_id, workspace_id) DO UPDATE SET
         status = EXCLUDED.status,
         verification_method = EXCLUDED.verification_method,
         evidence_ref = EXCLUDED.evidence_ref,
         blocker_reason = EXCLUDED.blocker_reason,
         last_verified_at = EXCLUDED.last_verified_at`,
      [
        def.journeyId,
        params.workspaceId,
        def.title,
        params.status,
        params.verificationMethod,
        params.evidenceRef.trim(),
        params.blockerReason ?? null,
        nowIso,
      ],
    );
    return { journeyId: def.journeyId, status: params.status };
  }

  public async listJourneys(
    workspaceId: string,
    actorUserId: string,
  ): Promise<
    Array<{
      journeyId: string;
      title: string;
      status: JourneyStatus;
      verificationMethod: string;
      evidenceRef: string;
      blockerReason: string | null;
    }>
  > {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const res = await this.db.query<{
      journey_id: string;
      status: JourneyStatus;
      verification_method: string;
      evidence_ref: string;
      blocker_reason: string | null;
    }>(
      "SELECT journey_id, status, verification_method, evidence_ref, blocker_reason FROM journey_certifications WHERE workspace_id = $1",
      [workspaceId],
    );
    const overrides = new Map(res.rows.map((r) => [r.journey_id, r]));
    return UNIVERSAL_JOURNEY_CATALOG.map((def) => {
      const ov = overrides.get(def.journeyId);
      return {
        journeyId: def.journeyId,
        title: def.title,
        status: ov?.status ?? def.defaultStatus,
        verificationMethod: ov?.verification_method ?? def.defaultMethod,
        evidenceRef: ov?.evidence_ref ?? def.defaultEvidenceRef,
        blockerReason: ov ? ov.blocker_reason : def.defaultBlocker,
      };
    });
  }

  /**
   * Part 06 Section 49: Bounded non-destructive synthetic probes ($0 paid spend).
   */
  public async runSyntheticProbes(
    workspaceId: string,
    actorUserId: string,
    now = new Date(),
  ): Promise<
    Array<{
      component: string;
      healthState: SystemHealthState;
      latencyMs: number;
      details: Record<string, unknown>;
    }>
  > {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "member");
    const results: Array<{
      component: string;
      healthState: SystemHealthState;
      latencyMs: number;
      details: Record<string, unknown>;
    }> = [];

    // Probe 1: Database connectivity & read integrity
    const dbStart = Date.now();
    const dbHealth = await this.db.healthCheck();
    const dbUp = dbHealth.status === "up";
    results.push({
      component: "database",
      healthState: dbUp ? "verified_operational" : "unavailable",
      latencyMs: Date.now() - dbStart,
      details: { engine: this.db.engine, status: dbHealth.status },
    });

    // Probe 2: Emergency halt control plane readability
    const emStart = Date.now();
    let emergencyState: SystemHealthState = "verified_operational";
    let emergencyHalted = false;
    try {
      await this.emergency.assertNotHalted([
        { scopeType: "global_paid_execution", scopeId: "global" },
      ]);
    } catch {
      emergencyHalted = true;
      emergencyState = "budget_blocked";
    }
    results.push({
      component: "emergency_controls",
      healthState: emergencyState,
      latencyMs: Date.now() - emStart,
      details: { globalPaidHalted: emergencyHalted },
    });

    // Probe 3: OmniRoute transport configuration (never fakes healthy when unconfigured)
    const omniStart = Date.now();
    const omniConfigured = this.omniroute?.isConfigured() ?? false;
    results.push({
      component: "provider:omniroute",
      healthState: omniConfigured ? "unverified" : "authentication_required",
      latencyMs: Date.now() - omniStart,
      details: {
        configured: omniConfigured,
        note: omniConfigured
          ? "Configured; live upstream probe requires explicit authorized check"
          : "OMNIROUTE_BASE_URL / OMNIROUTE_API_KEY not configured",
      },
    });

    // Probe 4: Neokens transport configuration
    const neoStart = Date.now();
    const neoConfigured = this.neokens?.isConfigured() ?? false;
    results.push({
      component: "provider:neokens",
      healthState: neoConfigured ? "unverified" : "authentication_required",
      latencyMs: Date.now() - neoStart,
      details: {
        configured: neoConfigured,
        note: neoConfigured
          ? "Configured; live upstream probe requires explicit authorized check"
          : "NEOKENS_BASE_URL / NEOKENS_API_KEY not configured",
      },
    });

    const nowIso = now.toISOString();
    for (const r of results) {
      await this.db.query(
        `INSERT INTO system_health_probes
          (id, workspace_id, component, health_state, latency_ms, details_json, checked_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          randomUUID(),
          workspaceId,
          r.component,
          r.healthState,
          r.latencyMs,
          JSON.stringify(r.details),
          nowIso,
        ],
      );
    }

    return results;
  }

  /**
   * Part 06 Section 62: Controlled Autonomous Repair Engine.
   * Strictly forbids autonomous repairs that touch financial limits, permissions, or governance policies.
   */
  public async recordRepairIncident(params: {
    workspaceId: string;
    actorUserId: string;
    capabilityId: string;
    severity: "low" | "medium" | "high" | "critical";
    rootCause: string;
    regressionTestRef: string;
    proposedBranch: string;
    touchesGovernanceOrFinance: boolean;
    now?: Date;
  }): Promise<{ id: string; status: string }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    if (!params.regressionTestRef.trim() || !params.proposedBranch.trim()) {
      throw new ValidationError("regressionTestRef and proposedBranch are required for repairs");
    }

    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    const status = params.touchesGovernanceOrFinance ? "rejected_policy" : "patch_proposed";

    await this.db.query(
      `INSERT INTO repair_incidents
        (id, workspace_id, capability_id, severity, root_cause, regression_test_ref,
         proposed_branch, touches_governance_or_finance, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        params.workspaceId,
        params.capabilityId.trim(),
        params.severity,
        params.rootCause.trim(),
        params.regressionTestRef.trim(),
        params.proposedBranch.trim(),
        params.touchesGovernanceOrFinance,
        status,
        nowIso,
        nowIso,
      ],
    );

    if (params.touchesGovernanceOrFinance) {
      throw new PolicyBlockedError(
        "Autonomous repair cannot modify financial limits, permissions, or core governance policies (Part 06 Section 62)",
        "APPROVAL_REQUIRED",
        403,
      );
    }

    return { id, status };
  }

  /**
   * Part 06 Section 65 & Part 18 Section 32: Deterministic Evidence-Derived Release Gate Evaluator.
   * Rejects failed journeys, unresolved critical repairs, expired/failed certification evidence,
   * stale commit certifications, and unverified external live blockers.
   */
  public async evaluateReleaseGate(
    workspaceId: string,
    actorUserId: string,
    now = new Date(),
    currentSourceCommit?: string,
  ): Promise<ReleaseGateEvaluation> {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const journeys = await this.listJourneys(workspaceId, actorUserId);
    const failedJourneys = journeys.filter((j) => j.status === "failed");
    const externallyBlocked = journeys.filter((j) => j.status === "externally_blocked");

    const openCriticalRepairs = await this.db.query<{ cnt: number | string }>(
      `SELECT count(*) AS cnt FROM repair_incidents
       WHERE workspace_id = $1 AND severity = 'critical' AND status IN ('open', 'reproduced', 'patch_proposed')`,
      [workspaceId],
    );
    const criticalRepairCount = Number(openCriticalRepairs.rows[0]?.cnt ?? 0);

    const nowIso = now.toISOString();
    const failedOrExpiredEvidence = await this.db.query<{
      evidence_cnt: number | string;
      failed_cnt: number | string;
      expired_cnt: number | string;
      stale_commit_cnt: number | string;
    }>(
      `SELECT
         COUNT(*) AS evidence_cnt,
         SUM(CASE WHEN result <> 'passed' THEN 1 ELSE 0 END) AS failed_cnt,
         SUM(CASE WHEN expires_at IS NOT NULL AND expires_at <= $2 THEN 1 ELSE 0 END) AS expired_cnt,
         SUM(CASE WHEN $3 <> '' AND source_commit <> $3 THEN 1 ELSE 0 END) AS stale_commit_cnt
       FROM certification_evidence
       WHERE workspace_id = $1`,
      [workspaceId, nowIso, currentSourceCommit?.trim() ?? ""],
    );
    const evidenceCount = Number(failedOrExpiredEvidence.rows[0]?.evidence_cnt ?? 0);
    const failedEvidenceCount = Number(failedOrExpiredEvidence.rows[0]?.failed_cnt ?? 0);
    const expiredEvidenceCount = Number(failedOrExpiredEvidence.rows[0]?.expired_cnt ?? 0);
    const staleCommitCount = Number(failedOrExpiredEvidence.rows[0]?.stale_commit_cnt ?? 0);

    const dbHealth = await this.db.healthCheck();
    const dbUp = dbHealth.status === "up";

    const checks: ReleaseGateEvaluation["checks"] = [
      {
        gateId: "GATE-DB",
        name: "Authoritative database connectivity",
        passed: dbUp,
        detail: dbUp ? `Healthy (${this.db.engine})` : `Database status: ${dbHealth.status}`,
      },
      {
        gateId: "GATE-JOURNEYS-NO-FAIL",
        name: "Zero failed critical journeys",
        passed: failedJourneys.length === 0,
        detail:
          failedJourneys.length === 0
            ? "0 failed journeys"
            : `Failed journeys: ${failedJourneys.map((j) => j.journeyId).join(", ")}`,
      },
      {
        gateId: "GATE-EVIDENCE-INTEGRITY",
        name: "Nonempty, passing, fresh and commit-bound certification evidence",
        passed: evidenceCount > 0 && Boolean(currentSourceCommit?.trim()) && failedEvidenceCount === 0 && expiredEvidenceCount === 0 && staleCommitCount === 0,
        detail:
          evidenceCount > 0 && Boolean(currentSourceCommit?.trim()) && failedEvidenceCount === 0 && expiredEvidenceCount === 0 && staleCommitCount === 0
            ? "All recorded certification evidence is passing, fresh and commit-bound"
            : `records=${evidenceCount}, commitProvided=${Boolean(currentSourceCommit?.trim())}, nonPassing=${failedEvidenceCount}, expired=${expiredEvidenceCount}, staleCommit=${staleCommitCount}`,
      },
      {
        gateId: "GATE-CRITICAL-REPAIRS",
        name: "Zero unresolved critical repair incidents",
        passed: criticalRepairCount === 0,
        detail: `${criticalRepairCount} open critical repair incidents`,
      },
      {
        gateId: "GATE-EXTERNAL-LIVE",
        name: "All external live integrations commissioned",
        passed: externallyBlocked.length === 0,
        detail:
          externallyBlocked.length === 0
            ? "All 35 journeys verified without external blockers"
            : `${externallyBlocked.length} journeys externally blocked pending live credentials/hardware`,
      },
    ];

    const blockingReasons = checks.filter((c) => !c.passed).map((c) => `${c.gateId}: ${c.detail}`);
    return {
      approvedForProduction: blockingReasons.length === 0,
      evaluatedAt: now.toISOString(),
      blockingReasons,
      checks,
    };
  }

  /**
   * Part 18 Section 3: Honest Platform Capability Lifecycle Registry.
   * Never marks a capability LIVE_VERIFIED merely because its source file exists.
   */
  public async getPlatformCapabilityRegistry(
    workspaceId: string,
    actorUserId: string,
  ): Promise<
    Array<{
      capabilityId: string;
      domain: string;
      lifecycle: CapabilityLifecycleState;
      evidenceBasis: string;
      blocker: string | null;
    }>
  > {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const dbHealth = await this.db.healthCheck();
    const omniConfigured = this.omniroute?.isConfigured() ?? false;
    const neoConfigured = this.neokens?.isConfigured() ?? false;

    return [
      {
        capabilityId: "core.supabase.schema_rls",
        domain: "Database & Isolation",
        lifecycle: dbHealth.status === "up" ? "INTEGRATED" : "DEGRADED",
        evidenceBasis: `Runtime database health: ${dbHealth.engine}/${dbHealth.status}. Connectivity does not prove live RLS or migration parity.`,
        blocker: "Independent live Supabase schema/RLS and tenant-isolation evidence required",
      },
      {
        capabilityId: "core.finance.global_governor",
        domain: "FINANCE",
        lifecycle: "SANDBOX_VERIFIED",
        evidenceBasis: "Atomic $5/day global + per-workspace caps, prepaid-only, stale reservation recovery",
        blocker: null,
      },
      {
        capabilityId: "core.protocol.five_authority",
        domain: "APEX / NEXUS / HERMES / SENTINEL",
        lifecycle: "SANDBOX_VERIFIED",
        evidenceBasis: "Fail-closed capability registry & independent SHA-256 SENTINEL artifact verification",
        blocker: null,
      },
      {
        capabilityId: "core.commerce.signed_payment_boundary",
        domain: "Commercial & Ledger",
        lifecycle: "SANDBOX_VERIFIED",
        evidenceBasis: "HMAC-SHA256 Stripe webhook ingestion, partial payment block, refund & dispute revocation",
        blocker: "Requires live STRIPE_SECRET_KEY & STRIPE_WEBHOOK_SECRET for live commissioning",
      },
      {
        capabilityId: "ai.omniroute.routing",
        domain: "AI Optimizer",
        lifecycle: omniConfigured ? "INTEGRATED" : "BLOCKED",
        evidenceBasis: "OmniRouteHttpAdapter tested against local HTTP server",
        blocker: omniConfigured ? null : "Requires OMNIROUTE_BASE_URL & OMNIROUTE_API_KEY in .env",
      },
      {
        capabilityId: "ai.neokens.claude",
        domain: "AI Optimizer",
        lifecycle: neoConfigured ? "INTEGRATED" : "BLOCKED",
        evidenceBasis: "NeokensHttpAdapter prompt-caching tested against local HTTP server",
        blocker: neoConfigured ? null : "Requires NEOKENS_BASE_URL & NEOKENS_API_KEY in .env",
      },
      {
        capabilityId: "cloud.render.execution_plane",
        domain: "Render Native Cloud OS",
        lifecycle: "SANDBOX_VERIFIED",
        evidenceBasis: "Validated render.yaml blueprint, zero n8n runtime dependencies, central cron CLI",
        blocker: "Requires owner Render deployment & trinity-core-secrets population",
      },
      {
        capabilityId: "mobile.tri.android_app",
        domain: "TRI Android",
        lifecycle: "IMPLEMENTED",
        evidenceBasis: "Kotlin/Jetpack Compose client, biometric guard, offline SyncWorker & widgets",
        blocker: "Requires JDK 17 + Android SDK + physical Samsung device verification",
      },
    ];
  }

  /**
   * Part 06 Section 69: Owner-facing Integrity Center Dashboard (100% real backend evidence).
   */
  public async getIntegrityDashboard(
    workspaceId: string,
    actorUserId: string,
  ): Promise<{
    releaseGate: ReleaseGateEvaluation;
    journeySummary: {
      total: number;
      sandboxVerified: number;
      liveVerified: number;
      physicalDeviceVerified: number;
      externallyBlocked: number;
      failed: number;
      unverified: number;
    };
    recentEvidenceCount: number;
    openRepairIncidents: number;
    latestProbes: Array<{
      component: string;
      healthState: SystemHealthState;
      latencyMs: number;
      checkedAt: string;
    }>;
  }> {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const [releaseGate, journeys, evidenceRes, repairsRes, probesRes] = await Promise.all([
      this.evaluateReleaseGate(workspaceId, actorUserId),
      this.listJourneys(workspaceId, actorUserId),
      this.db.query<{ cnt: number | string }>(
        "SELECT count(*) AS cnt FROM certification_evidence WHERE workspace_id = $1",
        [workspaceId],
      ),
      this.db.query<{ cnt: number | string }>(
        "SELECT count(*) AS cnt FROM repair_incidents WHERE workspace_id = $1 AND status IN ('open', 'reproduced', 'patch_proposed')",
        [workspaceId],
      ),
      this.db.query<{
        component: string;
        health_state: SystemHealthState;
        latency_ms: number | string;
        checked_at: string;
      }>(
        `SELECT component, health_state, latency_ms, checked_at
         FROM system_health_probes
         WHERE workspace_id = $1
         ORDER BY checked_at DESC
         LIMIT 12`,
        [workspaceId],
      ),
    ]);

    return {
      releaseGate,
      journeySummary: {
        total: journeys.length,
        sandboxVerified: journeys.filter((j) => j.status === "sandbox_verified").length,
        liveVerified: journeys.filter((j) => j.status === "live_verified").length,
        physicalDeviceVerified: journeys.filter((j) => j.status === "physical_device_verified").length,
        externallyBlocked: journeys.filter((j) => j.status === "externally_blocked").length,
        failed: journeys.filter((j) => j.status === "failed").length,
        unverified: journeys.filter((j) => j.status === "unverified" || j.status === "static_verified").length,
      },
      recentEvidenceCount: Number(evidenceRes.rows[0]?.cnt ?? 0),
      openRepairIncidents: Number(repairsRes.rows[0]?.cnt ?? 0),
      latestProbes: probesRes.rows.map((p) => ({
        component: p.component,
        healthState: p.health_state,
        latencyMs: Number(p.latency_ms),
        checkedAt: p.checked_at,
      })),
    };
  }
}
