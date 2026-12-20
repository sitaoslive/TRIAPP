import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { AppError, ConflictError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import { compileCandidatePlan, type CandidateStep } from "../capabilities/operational-graph.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { FinancialGovernor } from "../financial/financial-governor.js";
import type { ScopedMemoryService } from "../memory/memory-service.js";
import type { MissionAndSentinelEngine } from "../missions/mission-engine.js";
import { NEXUS_RECONCILIATION_REQUIRED, type NexusOrchestrator } from "../nexus/nexus-orchestrator.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type CanonicalAuthority = "APEX" | "HERMES" | "NEXUS" | "SENTINEL" | "FINANCE";

export type ProtocolErrorCategory =
  | "authentication"
  | "authorization"
  | "validation"
  | "budget_or_finance"
  | "loop_prevention"
  | "governance_policy"
  | "verification_failed"
  | "transport_unavailable"
  | "internal";

export interface ProtocolErrorEnvelope {
  code: string;
  category: ProtocolErrorCategory;
  message: string;
  retryable: boolean;
  recoveryAction: string;
  authority: CanonicalAuthority;
}

export interface ExecutionProtocolEnvelope<TData = Record<string, unknown>> {
  protocolVersion: "1.0.0";
  executionId: string;
  correlationId: string;
  workspaceId: string;
  status: "completed" | "blocked" | "failed";
  authoritiesInvolved: CanonicalAuthority[];
  nexusJobId: string | null;
  financeReservationId: string | null;
  financeVerified: boolean;
  hermesMemoryRecordsLoaded: number;
  sentinelVerified: boolean;
  actualCostCents: number;
  data: TData | null;
  error: ProtocolErrorEnvelope | null;
  timestamp: string;
}

export interface CapabilityExecutorDescriptor {
  capabilityId: string;
  description: string;
  requiredPermissions: string[];
  allowedAgentIdentities: string[];
  workspaceRestrictions: "workspace_scoped" | "owner_only";
  costClassification: "zero_cost_deterministic" | "prepaid_budgeted";
  requiresApproval: boolean;
  timeoutMs: number;
  retryPolicy: { maxAttempts: number; backoffMs: number };
  evidenceRequirements: string[];
  supportsCancellation: boolean;
  executor: (ctx: {
    workspaceId: string;
    actorUserId: string;
    producerAgent: string;
    correlationId: string;
    payload: Record<string, unknown>;
    hermesMemoryRecordsLoaded: number;
  }) => Promise<{
    output: Record<string, unknown>;
    actualCostCents: number;
    evidenceSummary: string;
    criticalDefects?: string[];
  }>;
}

export interface GovernedStepRequest {
  correlationId?: string;
  workspaceId: string;
  actorUserId: string;
  producerAgent: string;
  capabilityId: string;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  estimatedCostCents: number;
  provider?: string;
  prepaidWalletVerified?: boolean;
  /** Optional deterministic executor for Hermes capability execution */
  hermesExecutor?: (input: Record<string, unknown>) => Promise<{
    output: Record<string, unknown>;
    actualCostCents: number;
    evidenceSummary: string;
    criticalDefects?: string[];
  }>;
  now?: Date;
}

export interface GovernedHandoffRequest {
  correlationId?: string;
  workspaceId: string;
  actorUserId: string;
  fromAgent: string;
  toAgent: string;
  objective: string;
  idempotencyKey: string;
  visitedAgentChain: string[];
  maxHops?: number;
  estimatedCostCents?: number;
  payload?: Record<string, unknown>;
  now?: Date;
}

const HARD_MAX_HANDOFF_HOPS = 4;

function classifyProtocolError(
  err: unknown,
  defaultAuthority: CanonicalAuthority,
): ProtocolErrorEnvelope {
  if (err instanceof AppError) {
    const code = err.code;
    if (code === "AUTHENTICATION_REQUIRED" || code === "AUTHENTICATION_INVALID") {
      return {
        code,
        category: "authentication",
        message: err.message,
        retryable: false,
        recoveryAction: "Re-authenticate owner session with valid bearer token.",
        authority: "APEX",
      };
    }
    if (code === "AUTHORIZATION_DENIED" || code === "WORKSPACE_ACCESS_DENIED") {
      return {
        code,
        category: "authorization",
        message: err.message,
        retryable: false,
        recoveryAction: "Verify workspace membership and required role.",
        authority: "APEX",
      };
    }
    if (
      code === "BUDGET_EXCEEDED" ||
      code === "PREPAID_ONLY_VIOLATION" ||
      code === "UNKNOWN_COST_BLOCKED"
    ) {
      return {
        code,
        category: "budget_or_finance",
        message: err.message,
        retryable: false,
        recoveryAction: "Stay within USD $5/day prepaid ceiling or obtain explicit owner approval.",
        authority: "FINANCE",
      };
    }
    if (code === "EMERGENCY_HALT_ACTIVE" || code === "APPROVAL_REQUIRED") {
      return {
        code,
        category: "governance_policy",
        message: err.message,
        retryable: false,
        recoveryAction: "Owner review and explicit approval required to proceed.",
        authority: "APEX",
      };
    }
    if (code === "TRANSPORT_UNCONFIGURED" || code === "RATE_LIMITED") {
      return {
        code,
        category: "transport_unavailable",
        message: err.message,
        retryable: code === "RATE_LIMITED",
        recoveryAction:
          code === "RATE_LIMITED"
            ? "Retry with bounded exponential backoff."
            : "Configure verified provider credentials in .env.",
        authority: "HERMES",
      };
    }
    if (code === "IDEMPOTENCY_CONFLICT") {
      return { code, category: "governance_policy", message: err.message, retryable: false,
        recoveryAction: "Use a new request key or reconcile the original persisted job.", authority: "NEXUS" };
    }
    if (code === "VALIDATION_ERROR") {
      return {
        code,
        category: "validation",
        message: err.message,
        retryable: false,
        recoveryAction: "Correct request contract parameters and retry.",
        authority: defaultAuthority,
      };
    }
    return {
      code,
      category: "internal",
      message: err.message,
      retryable: false,
      recoveryAction: "Inspect execution audit trail and correlation ID.",
      authority: defaultAuthority,
    };
  }

  return {
    code: "INTERNAL_EXECUTION_ERROR",
    category: "internal",
    message: err instanceof Error ? err.message : "Unknown execution failure",
    retryable: false,
    recoveryAction: "Capture evidence and escalate to SENTINEL / APEX.",
    authority: defaultAuthority,
  };
}

/**
 * Canonical 5-Authority Governed Execution Protocol:
 * - APEX: executive authority & workspace authorization
 * - NEXUS: durable task orchestration, leases, and loop-proof handoffs
 * - FINANCE: atomic prepaid budget reservation & economic reconciliation (blocks untracked paid calls)
 * - HERMES: scoped agent capability & memory execution
 * - SENTINEL: independent output verification (forbids producer self-certification)
 * - Standard Execution Protocol Error Envelope: never leaks raw exceptions or fake success.
 */
export class GovernedExecutionProtocol {
  private readonly workspaces: WorkspaceService;
  private readonly nexus: NexusOrchestrator;
  private readonly financial: FinancialGovernor;
  private readonly missions: MissionAndSentinelEngine;
  private readonly memory: ScopedMemoryService;
  private readonly emergency: EmergencyControlsService;
  private readonly outbox: EventOutboxService;
  private readonly capabilityRegistry = new Map<string, CapabilityExecutorDescriptor>();

  public constructor(deps: {
    workspaces: WorkspaceService;
    nexus: NexusOrchestrator;
    financial: FinancialGovernor;
    missions: MissionAndSentinelEngine;
    memory: ScopedMemoryService;
    emergency: EmergencyControlsService;
    outbox: EventOutboxService;
  }) {
    this.workspaces = deps.workspaces;
    this.nexus = deps.nexus;
    this.financial = deps.financial;
    this.missions = deps.missions;
    this.memory = deps.memory;
    this.emergency = deps.emergency;
    this.outbox = deps.outbox;
    this.registerBuiltInCapabilities();
  }

  public registerCapabilityExecutor(descriptor: CapabilityExecutorDescriptor): void {
    const id = descriptor.capabilityId.trim();
    if (!id || !Number.isSafeInteger(descriptor.timeoutMs) || descriptor.timeoutMs < 1 || descriptor.timeoutMs > 120000) {
      throw new ValidationError("Capability ID and timeout between 1 and 120000 ms required");
    }
    if (this.capabilityRegistry.has(id)) throw new ConflictError(`Capability already registered: ${id}`);
    this.capabilityRegistry.set(id, { ...descriptor, capabilityId: id,
      requiredPermissions: [...descriptor.requiredPermissions],
      allowedAgentIdentities: [...descriptor.allowedAgentIdentities],
      evidenceRequirements: [...descriptor.evidenceRequirements],
      retryPolicy: { ...descriptor.retryPolicy },
    });
  }

  public listRegisteredCapabilities(): Array<Omit<CapabilityExecutorDescriptor, "executor">> {
    return Array.from(this.capabilityRegistry.values()).map(({ executor: _exec, ...meta }) => structuredClone(meta));
  }

  /**
   * Owner-triggered, bounded execution of existing read-only operational checks.
   * Uses the canonical DAG compiler, NEXUS and SENTINEL. No paid or external action is admitted.
   * The content-addressed run identity makes identical requests replay-safe across restarts.
   */
  public async runOperationalChecks(params: {
    workspaceId: string;
    actorUserId: string;
    runKey: string;
    steps: CandidateStep[];
  }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    if (!params.runKey.trim() || params.runKey.length > 128 || params.steps.length > 8) {
      throw new ValidationError("A run key and at most eight operational checks are required");
    }
    const descriptors = this.listRegisteredCapabilities();
    const plan = compileCandidatePlan({ executableCapabilities: descriptors.map(d => ({
      ...d, status: "registered_unverified",
    })) }, params.steps);
    const readOnlyChecks = new Set(["cap:daily-check", "cap:owner-protocol-check", "nexus.health_check"]);
    for (const step of plan.steps) {
      const descriptor = descriptors.find(d => d.capabilityId === step.capabilityId);
      if (!readOnlyChecks.has(step.capabilityId) || !descriptor || descriptor.requiresApproval ||
          descriptor.costClassification !== "zero_cost_deterministic" || step.estimatedCostCents !== 0) {
        throw new PolicyBlockedError("Only registered zero-cost operational checks may run via this endpoint", "APPROVAL_REQUIRED", 403);
      }
    }
    await this.emergency.assertNotHalted([
      { scopeType: "global_autonomous_missions", scopeId: "global" },
      { scopeType: "workspace", scopeId: params.workspaceId },
    ]);
    const canonicalSteps = plan.steps.map(step => ({
      stepId: step.stepId, capabilityId: step.capabilityId, producerAgent: step.producerAgent,
      dependsOn: [...step.dependsOn].sort(), estimatedCostCents: step.estimatedCostCents,
    })).sort((a,b) => a.stepId < b.stepId ? -1 : a.stepId > b.stepId ? 1 : 0);
    const runId = createHash("sha256").update(JSON.stringify([
      "operational-checks-v1", params.workspaceId, params.actorUserId, params.runKey, canonicalSteps,
    ])).digest("hex");
    type CheckReceipt = { stepId: string; status: "verified" | "blocked"; jobId: string | null;
      inspectionId: string | null; replayed: boolean; reason: string | null };
    const results = new Map<string, CheckReceipt>();
    for (const layer of plan.layers) {
      // Sequential within each layer: bounded local evaluation; dependency failures do not cancel independent work.
      for (const stepId of layer) {
        const step = canonicalSteps.find(s => s.stepId === stepId)!;
        const blocked = (reason: string, jobId: string | null = null): CheckReceipt => ({
          stepId, status: "blocked", jobId, inspectionId: null, replayed: false, reason,
        });
        if (step.dependsOn.some(id => results.get(id)?.status !== "verified")) {
          results.set(stepId, blocked("dependency_not_verified"));
          continue;
        }
        const key = `operational-check:${runId}:${createHash("sha256").update(stepId).digest("hex")}`;
        let job = await this.nexus.findJobByIdempotencyKey(params.workspaceId, key);
        const replayed = job?.status === "completed";
        let failureReason = "check_not_verified";
        if (!job || job.status === "pending" || job.status === "leased") {
          const outcome = await this.executeStep({
            workspaceId: params.workspaceId, actorUserId: params.actorUserId,
            producerAgent: step.producerAgent, capabilityId: step.capabilityId,
            correlationId: runId, idempotencyKey: key, estimatedCostCents: 0,
            payload: { operationalRunId: runId, stepId },
          });
          failureReason = outcome.error?.code ?? failureReason;
          job = await this.nexus.findJobByIdempotencyKey(params.workspaceId, key);
        }
        if (!job || job.jobType !== `protocol:${step.capabilityId}`) {
          results.set(stepId, blocked(failureReason, job?.id ?? null));
          continue;
        }
        let input: { correlationId?: unknown; producerAgent?: unknown; input?: { operationalRunId?: unknown; stepId?: unknown } };
        try { input = JSON.parse(job.payloadJson) as typeof input; } catch {
          results.set(stepId, blocked("invalid_persisted_job", job.id)); continue;
        }
        if (input?.correlationId !== runId || input?.producerAgent !== step.producerAgent ||
            input?.input?.operationalRunId !== runId || input?.input?.stepId !== stepId) {
          results.set(stepId, blocked("persisted_job_mismatch", job.id)); continue;
        }
        const inspectionId = await this.nexus.readVerifiedCheckReceipt(params.workspaceId, job.id);
        results.set(stepId, inspectionId ? { stepId, status: "verified", jobId: job.id,
          inspectionId, replayed, reason: null } : blocked(failureReason, job.id));
      }
    }
    const receipts = [...results.values()];
    return { runId, workspaceId: params.workspaceId,
      status: receipts.every(item => item.status === "verified") ? "completed" as const : "blocked" as const,
      totalEstimatedCostCents: 0, receipts, layers: plan.layers };
  }

  private registerBuiltInCapabilities(): void {
    const builtIns: CapabilityExecutorDescriptor[] = [
      {
        capabilityId: "cap:daily-check",
        description: "Deterministic workspace operational readiness & memory count check",
        requiredPermissions: ["workspace:admin"],
        allowedAgentIdentities: ["hermes-ops", "hermes-strategist", "APEX"],
        workspaceRestrictions: "workspace_scoped",
        costClassification: "zero_cost_deterministic",
        requiresApproval: false,
        timeoutMs: 10_000,
        retryPolicy: { maxAttempts: 2, backoffMs: 500 },
        evidenceRequirements: ["workspace_memory_count", "checked_at_timestamp"],
        supportsCancellation: true,
        executor: async (ctx) => ({
          output: {
            capabilityId: "cap:daily-check",
            workspaceId: ctx.workspaceId,
            scope: ctx.payload["scope"] ?? "daily",
            hermesMemoryRecordsLoaded: ctx.hermesMemoryRecordsLoaded,
            checkedAt: new Date().toISOString(),
          },
          actualCostCents: 0,
          evidenceSummary: `Executed real workspace daily-check (memories=${ctx.hermesMemoryRecordsLoaded})`,
        }),
      },
      {
        capabilityId: "cap:sandbox-e",
        description: "Deterministic 5-authority sandbox execution probe",
        requiredPermissions: ["workspace:admin"],
        allowedAgentIdentities: ["hermes-strategist", "hermes-ops"],
        workspaceRestrictions: "workspace_scoped",
        costClassification: "zero_cost_deterministic",
        requiresApproval: false,
        timeoutMs: 10_000,
        retryPolicy: { maxAttempts: 1, backoffMs: 0 },
        evidenceRequirements: ["correlation_id", "workspace_id"],
        supportsCancellation: true,
        executor: async (ctx) => ({
          output: {
            capabilityId: "cap:sandbox-e",
            workspaceId: ctx.workspaceId,
            correlationId: ctx.correlationId,
            objective: ctx.payload["objective"] ?? "sandbox_probe",
            hermesMemoryRecordsLoaded: ctx.hermesMemoryRecordsLoaded,
          },
          actualCostCents: 0,
          evidenceSummary: `Executed registered sandbox-e capability for workspace ${ctx.workspaceId}`,
        }),
      },
      {
        capabilityId: "cap:owner-protocol-check",
        description: "Deterministic Owner Console 5-authority readiness check",
        requiredPermissions: ["workspace:admin"],
        allowedAgentIdentities: ["hermes-ops", "APEX"],
        workspaceRestrictions: "workspace_scoped",
        costClassification: "zero_cost_deterministic",
        requiresApproval: false,
        timeoutMs: 10_000,
        retryPolicy: { maxAttempts: 2, backoffMs: 500 },
        evidenceRequirements: ["workspace_id", "memory_records_loaded", "checked_at"],
        supportsCancellation: true,
        executor: async (ctx) => ({
          output: {
            capabilityId: "cap:owner-protocol-check",
            workspaceId: ctx.workspaceId,
            trigger: ctx.payload["trigger"] ?? "owner_console",
            hermesMemoryRecordsLoaded: ctx.hermesMemoryRecordsLoaded,
            checkedAt: new Date().toISOString(),
          },
          actualCostCents: 0,
          evidenceSummary: `Executed registered owner-protocol-check for workspace ${ctx.workspaceId}`,
        }),
      },
      {
        capabilityId: "nexus.health_check",
        description: "Inspect NEXUS workspace queue & active job readiness",
        requiredPermissions: ["workspace:admin"],
        allowedAgentIdentities: ["hermes-ops", "APEX"],
        workspaceRestrictions: "workspace_scoped",
        costClassification: "zero_cost_deterministic",
        requiresApproval: false,
        timeoutMs: 10_000,
        retryPolicy: { maxAttempts: 2, backoffMs: 500 },
        evidenceRequirements: ["workspace_id", "memory_records_loaded"],
        supportsCancellation: true,
        executor: async (ctx) => ({
          output: {
            capabilityId: "nexus.health_check",
            workspaceId: ctx.workspaceId,
            hermesMemoryRecordsLoaded: ctx.hermesMemoryRecordsLoaded,
            ...(await this.nexus.inspectWorkspaceQueue(ctx.workspaceId)),
          },
          actualCostCents: 0,
          evidenceSummary: `Read actual scoped NEXUS queue and recent heartbeat counts for workspace ${ctx.workspaceId}`,
        }),
      },
    ];
    for (const item of builtIns) {
      this.registerCapabilityExecutor(item);
    }
  }

  /**
   * Executes a governed 5-authority mission step and ALWAYS returns a standard ExecutionProtocolEnvelope.
   */
  public async executeStep(
    req: GovernedStepRequest,
  ): Promise<ExecutionProtocolEnvelope<Record<string, unknown>>> {
    const executionId = randomUUID();
    let correlationId = req.correlationId?.trim() || randomUUID();
    const now = req.now ?? new Date();
    const authoritiesInvolved: CanonicalAuthority[] = ["APEX"];

    let nexusJobId: string | null = null;
    let financeReservationId: string | null = null;
    let acquiredWorkerId: string | null = null;

    try {
      // 1. APEX Executive Authority & Workspace Boundary
      await this.workspaces.assertWorkspaceAccess(req.workspaceId, req.actorUserId, "admin");

      if (!req.producerAgent.trim() || !req.capabilityId.trim()) {
        return {
          protocolVersion: "1.0.0",
          executionId,
          correlationId,
          workspaceId: req.workspaceId,
          status: "blocked",
          authoritiesInvolved,
          nexusJobId: null,
          financeReservationId: null,
          financeVerified: false,
          hermesMemoryRecordsLoaded: 0,
          sentinelVerified: false,
          actualCostCents: 0,
          data: null,
          error: {
            code: "VALIDATION_ERROR",
            category: "validation",
            message: "producerAgent and capabilityId are required",
            retryable: false,
            recoveryAction: "Provide valid producerAgent and registered capabilityId.",
            authority: "APEX",
          },
          timestamp: now.toISOString(),
        };
      }

      // SENTINEL Independence Rule: producer cannot be SENTINEL self-certifying its own output
      if (req.producerAgent.trim().toUpperCase() === "SENTINEL") {
        return {
          protocolVersion: "1.0.0",
          executionId,
          correlationId,
          workspaceId: req.workspaceId,
          status: "blocked",
          authoritiesInvolved: ["APEX", "SENTINEL"],
          nexusJobId: null,
          financeReservationId: null,
          financeVerified: false,
          hermesMemoryRecordsLoaded: 0,
          sentinelVerified: false,
          actualCostCents: 0,
          data: null,
          error: {
            code: "SELF_CERTIFICATION_FORBIDDEN",
            category: "governance_policy",
            message: "SENTINEL operates independently and cannot act as the producer agent",
            retryable: false,
            recoveryAction: "Assign execution to a specialist/Hermes agent and let SENTINEL verify.",
            authority: "SENTINEL",
          },
          timestamp: now.toISOString(),
        };
      }

      const descriptor = this.capabilityRegistry.get(req.capabilityId.trim());
      if (descriptor) {
        if (descriptor.workspaceRestrictions === "owner_only") {
          await this.workspaces.assertWorkspaceAccess(req.workspaceId, req.actorUserId, "owner");
        }
        if (descriptor.requiresApproval || descriptor.costClassification === "prepaid_budgeted") {
          throw new PolicyBlockedError("Capability requires a commissioned durable approval and billing executor", "APPROVAL_REQUIRED", 403);
        }
        if (req.estimatedCostCents !== 0) throw new ValidationError("Deterministic capability cannot reserve paid resources");
      }
      // Emergency Controls Check
      const haltScopes: Array<{
        scopeType: "global_autonomous_missions" | "global_paid_execution" | "workspace" | "agent" | "provider";
        scopeId: string;
      }> = [
        { scopeType: "global_autonomous_missions", scopeId: "global" },
        { scopeType: "workspace", scopeId: req.workspaceId },
        { scopeType: "agent", scopeId: req.producerAgent.trim() },
        ...(req.provider ? [{ scopeType: "provider" as const, scopeId: req.provider }] : []),
      ];
      if (req.estimatedCostCents > 0) {
        haltScopes.push({ scopeType: "global_paid_execution", scopeId: "global" });
      }
      await this.emergency.assertNotHalted(haltScopes);

      // 2. FINANCE Gate — Agents must NEVER create untracked paid API requests
      if (req.estimatedCostCents > 0) {
        authoritiesInvolved.push("FINANCE");
        if (!req.provider?.trim() || req.prepaidWalletVerified !== true) {
          return {
            protocolVersion: "1.0.0",
            executionId,
            correlationId,
            workspaceId: req.workspaceId,
            status: "blocked",
            authoritiesInvolved,
            nexusJobId: null,
            financeReservationId: null,
            financeVerified: false,
            hermesMemoryRecordsLoaded: 0,
            sentinelVerified: false,
            actualCostCents: 0,
            data: null,
            error: {
              code: "UNTRACKED_PAID_CALL_BLOCKED",
              category: "budget_or_finance",
              message:
                "Paid execution requires explicit provider and FINANCE prepaidWalletVerified=true",
              retryable: false,
              recoveryAction: "Route paid request through FINANCE budget reservation.",
              authority: "FINANCE",
            },
            timestamp: now.toISOString(),
          };
        }
      }

      // 3. NEXUS Durable Task Creation & Lease Acquisition
      authoritiesInvolved.push("NEXUS");
      const job = await this.nexus.submitJob({
        workspaceId: req.workspaceId,
        jobType: `protocol:${req.capabilityId.trim()}`,
        idempotencyKey: req.idempotencyKey,
        payload: {
          correlationId,
          producerAgent: req.producerAgent,
          capabilityId: req.capabilityId,
          actorUserId: req.actorUserId,
          provider: req.provider?.trim() ?? null,
          input: req.payload,
        },
        estimatedCostCents: req.estimatedCostCents,
        ...(req.provider ? { provider: req.provider } : {}),
        ...(req.prepaidWalletVerified !== undefined
          ? { prepaidWalletVerified: req.prepaidWalletVerified }
          : {}),
        now,
      });
      nexusJobId = job.id;
      financeReservationId = job.reservationId;

      // A reused key cannot change the capability, caller, provider, budget or payload.
      // Compare the persisted JSON content, not transient correlation IDs or key order.
      const persisted: unknown = JSON.parse(job.payloadJson);
      const bound = persisted && typeof persisted === "object" && !Array.isArray(persisted) ? persisted as Record<string, unknown> : {};
      if (job.jobType !== `protocol:${req.capabilityId.trim()}` ||
          job.estimatedCostCents !== req.estimatedCostCents ||
          (job.reservationId !== null) !== (req.estimatedCostCents > 0) ||
          bound.producerAgent !== req.producerAgent || bound.capabilityId !== req.capabilityId ||
          bound.actorUserId !== req.actorUserId || bound.provider !== (req.provider?.trim() ?? null) ||
          typeof bound.correlationId !== "string" || !bound.correlationId ||
          (req.correlationId?.trim() && bound.correlationId !== req.correlationId.trim()) ||
          !isDeepStrictEqual(bound.input, JSON.parse(JSON.stringify(req.payload)))) {
        throw new ConflictError("Persisted NEXUS execution does not match the authorized request", "IDEMPOTENCY_CONFLICT");
      }
      correlationId = bound.correlationId;
      const workerId = `hermes:${req.producerAgent.trim()}:${executionId}`;
      const leased = await this.nexus.leaseSpecificJob(req.workspaceId, job.id, workerId, 60, now);
      if (!leased || leased.id !== job.id) {
        return {
          protocolVersion: "1.0.0",
          executionId,
          correlationId,
          workspaceId: req.workspaceId,
          status: "blocked",
          authoritiesInvolved,
          nexusJobId,
          financeReservationId,
          financeVerified: false,
          hermesMemoryRecordsLoaded: 0,
          sentinelVerified: false,
          actualCostCents: 0,
          data: null,
          error: {
            code: "NEXUS_LEASE_CONFLICT",
            category: "governance_policy",
            message: "NEXUS task could not be exclusively leased for execution",
            retryable: true,
            recoveryAction: "Retry after active worker lease expires.",
            authority: "NEXUS",
          },
          timestamp: now.toISOString(),
        };
      }

      acquiredWorkerId = workerId;

      // 4. HERMES Scoped Capability & Memory Execution (Fail-closed if capability unregistered)
      authoritiesInvolved.push("HERMES");
      const registeredDescriptor = this.capabilityRegistry.get(req.capabilityId.trim());
      if (!req.hermesExecutor && !registeredDescriptor) {
        await this.nexus.failJob({
          workspaceId: req.workspaceId,
          jobId: job.id,
          workerId,
          errorMessage: `Unknown capability executor "${req.capabilityId.trim()}" — failed closed`,
          now,
        });
        return {
          protocolVersion: "1.0.0",
          executionId,
          correlationId,
          workspaceId: req.workspaceId,
          status: "blocked",
          authoritiesInvolved,
          nexusJobId,
          financeReservationId,
          financeVerified: financeReservationId !== null || req.estimatedCostCents === 0,
          hermesMemoryRecordsLoaded: 0,
          sentinelVerified: false,
          actualCostCents: 0,
          data: null,
          error: {
            code: "UNKNOWN_CAPABILITY_EXECUTOR",
            category: "governance_policy",
            message: `No registered capability executor exists for "${req.capabilityId.trim()}"; false-success fallback is forbidden`,
            retryable: false,
            recoveryAction:
              "Register a canonical capability executor in GovernedExecutionProtocol before invoking.",
            authority: "HERMES",
          },
          timestamp: now.toISOString(),
        };
      }

      if (
        registeredDescriptor &&
        !registeredDescriptor.allowedAgentIdentities.includes(req.producerAgent.trim())
      ) {
        await this.nexus.failJob({
          workspaceId: req.workspaceId,
          jobId: job.id,
          workerId,
          errorMessage: `Agent "${req.producerAgent}" not authorized for capability "${req.capabilityId}"`,
          now,
        });
        return {
          protocolVersion: "1.0.0",
          executionId,
          correlationId,
          workspaceId: req.workspaceId,
          status: "blocked",
          authoritiesInvolved,
          nexusJobId,
          financeReservationId,
          financeVerified: financeReservationId !== null || req.estimatedCostCents === 0,
          hermesMemoryRecordsLoaded: 0,
          sentinelVerified: false,
          actualCostCents: 0,
          data: null,
          error: {
            code: "AGENT_CAPABILITY_UNAUTHORIZED",
            category: "authorization",
            message: `Agent "${req.producerAgent}" is not permitted to invoke "${req.capabilityId}"`,
            retryable: false,
            recoveryAction: "Invoke capability with an authorized agent identity.",
            authority: "APEX",
          },
          timestamp: now.toISOString(),
        };
      }

      const workspaceMemories = await this.memory.queryWorkspaceMemories({
        workspaceId: req.workspaceId,
        actorUserId: req.actorUserId,
      });
      const hermesMemoryRecordsLoaded = workspaceMemories.length;

      const execOutcome = !registeredDescriptor && req.hermesExecutor
        ? await req.hermesExecutor(req.payload)
        : await registeredDescriptor!.executor({
            workspaceId: req.workspaceId,
            actorUserId: req.actorUserId,
            producerAgent: req.producerAgent,
            correlationId,
            payload: req.payload,
            hermesMemoryRecordsLoaded,
          });

      if (execOutcome.actualCostCents > 0 && !financeReservationId) {
        await this.nexus.failJob({
          workspaceId: req.workspaceId,
          jobId: job.id,
          workerId,
          errorMessage: "Untracked paid cost reported without FINANCE reservation",
          now,
        });
        return {
          protocolVersion: "1.0.0",
          executionId,
          correlationId,
          workspaceId: req.workspaceId,
          status: "blocked",
          authoritiesInvolved: [...authoritiesInvolved, "FINANCE"],
          nexusJobId,
          financeReservationId: null,
          financeVerified: false,
          hermesMemoryRecordsLoaded,
          sentinelVerified: false,
          actualCostCents: 0,
          data: null,
          error: {
            code: "UNTRACKED_PAID_CALL_BLOCKED",
            category: "budget_or_finance",
            message: "Hermes reported non-zero cost without a held FINANCE budget reservation",
            retryable: false,
            recoveryAction: "Reserve budget via FINANCE before invoking billable APIs.",
            authority: "FINANCE",
          },
          timestamp: now.toISOString(),
        };
      }

      // 5. SENTINEL Independent Verification (independent artifact hashing & policy audit)
      authoritiesInvolved.push("SENTINEL");
      const sentinelEval = await this.missions.evaluateArtifactIndependently({
        workspaceId: req.workspaceId,
        targetType: "mission_output",
        targetId: job.id,
        producerAgent: req.producerAgent,
        artifactPayload: execOutcome.output,
        ...(execOutcome.criticalDefects ? { producerReportedDefects: execOutcome.criticalDefects } : {}),
        now,
      });
      const inspection = sentinelEval.inspection;
      const defects = inspection.criticalDefects;

      if (!inspection.passed) {
        await this.nexus.failJob({
          workspaceId: req.workspaceId,
          jobId: job.id,
          workerId,
          errorMessage: `SENTINEL rejected output: ${defects.join("; ")}`,
          now,
        });
        return {
          protocolVersion: "1.0.0",
          executionId,
          correlationId,
          workspaceId: req.workspaceId,
          status: "failed",
          authoritiesInvolved,
          nexusJobId,
          financeReservationId,
          financeVerified: true,
          hermesMemoryRecordsLoaded,
          sentinelVerified: false,
          actualCostCents: 0,
          data: { inspectionId: inspection.id, criticalDefects: defects },
          error: {
            code: "SENTINEL_VERIFICATION_FAILED",
            category: "verification_failed",
            message: `SENTINEL rejected output with ${defects.length} critical defect(s)`,
            retryable: true,
            recoveryAction: "Address SENTINEL critical defects and re-run governed task.",
            authority: "SENTINEL",
          },
          timestamp: now.toISOString(),
        };
      }

      // 6. NEXUS Completion, FINANCE Economic Reconciliation & Hermes Verified Episodic Memory
      await this.nexus.completeJob({
        workspaceId: req.workspaceId,
        jobId: job.id,
        workerId,
        result: {
          output: execOutcome.output,
          sentinelInspectionId: inspection.id,
          correlationId,
        },
        actualCostCents: execOutcome.actualCostCents,
        now,
      });

      acquiredWorkerId = null;
      await this.memory.store({
        workspaceId: req.workspaceId,
        actorUserId: req.actorUserId,
        category: "episodic",
        epistemicType: "verified_fact",
        provenance: `protocol:${executionId}`,
        confidence: 1,
        sensitivity: "internal",
        content: `Verified execution ${req.capabilityId} by ${req.producerAgent} (cost=${execOutcome.actualCostCents}¢, inspection=${inspection.id})`,
        now,
      });

      return {
        protocolVersion: "1.0.0",
        executionId,
        correlationId,
        workspaceId: req.workspaceId,
        status: "completed",
        authoritiesInvolved: authoritiesInvolved.includes("FINANCE")
          ? authoritiesInvolved
          : [...authoritiesInvolved, "FINANCE"],
        nexusJobId,
        financeReservationId,
        financeVerified: true,
        hermesMemoryRecordsLoaded,
        sentinelVerified: true,
        actualCostCents: execOutcome.actualCostCents,
        data: {
          output: execOutcome.output,
          sentinelInspectionId: inspection.id,
        },
        error: null,
        timestamp: now.toISOString(),
      };
    } catch (err) {
      // A failed / interrupted execution is not evidence of zero external cost.
      // Keep the reservation until independent reconciliation establishes the charge.
      const protocolError = classifyProtocolError(err, "NEXUS");
      if (nexusJobId && acquiredWorkerId) {
        try {
          await this.nexus.failJob({
            workspaceId: req.workspaceId, jobId: nexusJobId, workerId: acquiredWorkerId,
            errorMessage: NEXUS_RECONCILIATION_REQUIRED + ` execution interrupted: ${protocolError.code}`, releaseBudget: false, now,
          });
        } catch {
          // A competing terminal transition or database failure requires reconciliation.
          protocolError.recoveryAction += " Durable job failure could not be recorded; reconcile the current lease before retry.";
        }
      }
      return {
        protocolVersion: "1.0.0",
        executionId,
        correlationId,
        workspaceId: req.workspaceId,
        status: protocolError.category === "budget_or_finance" || protocolError.category === "governance_policy"
          ? "blocked"
          : "failed",
        authoritiesInvolved,
        nexusJobId,
        financeReservationId,
        financeVerified: false,
        hermesMemoryRecordsLoaded: 0,
        sentinelVerified: false,
        actualCostCents: 0,
        data: null,
        error: protocolError,
        timestamp: now.toISOString(),
      };
    }
  }

  /**
   * Orchestrated Agent-to-Agent Handoff through NEXUS (prevents uncontrolled loops & circular delegation).
   */
  public async dispatchOrchestratedHandoff(
    req: GovernedHandoffRequest,
  ): Promise<ExecutionProtocolEnvelope<{ handoffJobId: string; hopDepth: number; chain: string[] }>> {
    const executionId = randomUUID();
    const correlationId = req.correlationId?.trim() || randomUUID();
    const now = req.now ?? new Date();

    try {
      await this.workspaces.assertWorkspaceAccess(req.workspaceId, req.actorUserId, "member");

      const from = req.fromAgent.trim();
      const to = req.toAgent.trim();
      const maxHops = Math.min(req.maxHops ?? HARD_MAX_HANDOFF_HOPS, HARD_MAX_HANDOFF_HOPS);
      const chain = [...req.visitedAgentChain, from];

      if (!from || !to || from === to || chain.includes(to)) {
        return {
          protocolVersion: "1.0.0",
          executionId,
          correlationId,
          workspaceId: req.workspaceId,
          status: "blocked",
          authoritiesInvolved: ["APEX", "NEXUS"],
          nexusJobId: null,
          financeReservationId: null,
          financeVerified: false,
          hermesMemoryRecordsLoaded: 0,
          sentinelVerified: false,
          actualCostCents: 0,
          data: null,
          error: {
            code: "PROTOCOL_LOOP_DETECTED",
            category: "loop_prevention",
            message: `Circular or self-referential agent handoff blocked: ${from} -> ${to} (chain: ${chain.join(" -> ")})`,
            retryable: false,
            recoveryAction: "Route task completion back to NEXUS/APEX instead of looping between agents.",
            authority: "NEXUS",
          },
          timestamp: now.toISOString(),
        };
      }

      if (chain.length > maxHops) {
        return {
          protocolVersion: "1.0.0",
          executionId,
          correlationId,
          workspaceId: req.workspaceId,
          status: "blocked",
          authoritiesInvolved: ["APEX", "NEXUS"],
          nexusJobId: null,
          financeReservationId: null,
          financeVerified: false,
          hermesMemoryRecordsLoaded: 0,
          sentinelVerified: false,
          actualCostCents: 0,
          data: null,
          error: {
            code: "PROTOCOL_MAX_HOPS_EXCEEDED",
            category: "loop_prevention",
            message: `Handoff hop depth ${chain.length} exceeds hard orchestration ceiling (${maxHops})`,
            retryable: false,
            recoveryAction: "Escalate task graph to APEX executive authority.",
            authority: "NEXUS",
          },
          timestamp: now.toISOString(),
        };
      }

      const estimatedCostCents = req.estimatedCostCents ?? 0;
      if (estimatedCostCents > 0) {
        return {
          protocolVersion: "1.0.0",
          executionId,
          correlationId,
          workspaceId: req.workspaceId,
          status: "blocked",
          authoritiesInvolved: ["APEX", "NEXUS", "FINANCE"],
          nexusJobId: null,
          financeReservationId: null,
          financeVerified: false,
          hermesMemoryRecordsLoaded: 0,
          sentinelVerified: false,
          actualCostCents: 0,
          data: null,
          error: {
            code: "UNTRACKED_PAID_CALL_BLOCKED",
            category: "budget_or_finance",
            message: "Agent handoffs cannot attach untracked paid spend; reserve via FINANCE in /v1/protocol/execute",
            retryable: false,
            recoveryAction: "Use governed execution step with FINANCE prepaid reservation.",
            authority: "FINANCE",
          },
          timestamp: now.toISOString(),
        };
      }

      const job = await this.nexus.submitJob({
        workspaceId: req.workspaceId,
        jobType: `handoff:${to}`,
        idempotencyKey: req.idempotencyKey,
        estimatedCostCents: 0,
        payload: {
          correlationId,
          fromAgent: from,
          toAgent: to,
          objective: req.objective,
          visitedAgentChain: [...chain, to],
          input: req.payload ?? {},
        },
        now,
      });

      await this.outbox.enqueue({
        workspaceId: req.workspaceId,
        eventType: "protocol.handoff.orchestrated",
        payload: {
          handoffJobId: job.id,
          correlationId,
          fromAgent: from,
          toAgent: to,
          hopDepth: chain.length,
        },
      });

      return {
        protocolVersion: "1.0.0",
        executionId,
        correlationId,
        workspaceId: req.workspaceId,
        status: "completed",
        authoritiesInvolved: ["APEX", "NEXUS"],
        nexusJobId: job.id,
        financeReservationId: null,
        financeVerified: true,
        hermesMemoryRecordsLoaded: 0,
        sentinelVerified: false,
        actualCostCents: 0,
        data: {
          handoffJobId: job.id,
          hopDepth: chain.length,
          chain: [...chain, to],
        },
        error: null,
        timestamp: now.toISOString(),
      };
    } catch (err) {
      return {
        protocolVersion: "1.0.0",
        executionId,
        correlationId,
        workspaceId: req.workspaceId,
        status: "failed",
        authoritiesInvolved: ["APEX", "NEXUS"],
        nexusJobId: null,
        financeReservationId: null,
        financeVerified: false,
        hermesMemoryRecordsLoaded: 0,
        sentinelVerified: false,
        actualCostCents: 0,
        data: null,
        error: classifyProtocolError(err, "NEXUS"),
        timestamp: now.toISOString(),
      };
    }
  }
}
