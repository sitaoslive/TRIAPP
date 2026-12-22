import {
  FabricOutbox,
  MissionQueue,
  sentinelGate,
  type EvidenceBundle,
  type MissionContract,
  type SentinelVerdict,
} from "../agent-fabric/agent-fabric.js";
import {
  BudgetPolicyError,
  ConflictError,
  NotFoundError,
  PolicyBlockedError,
  ValidationError,
} from "../../errors/app-error.js";
import { getBusinessType, type BusinessTypeId } from "./business-registry.js";
import { assertNonEmpty, cloneRecord } from "./types.js";

/**
 * Revenue workflow orchestration (Layer 12) on the Layer 11 agent fabric.
 *
 * There is deliberately NO second queue/fabric here: every pipeline stage
 * is a mission on the shared MissionQueue (leases, dependencies, evidence
 * bundles, owner-gate parking) and repeated failures dead-letter through
 * the shared FabricOutbox. Sandbox / fail-closed invariants:
 *  - budget is exactly 0 (supervised default; the USD 5/day prepaid ceiling
 *    in business-registry/FinancialGovernor is a ceiling, not an allowance);
 *    any spend > 0 is blocked by the SENTINEL gate, and an unknown price
 *    (null) blocks too — unknown is never treated as 0;
 *  - the publish stage never executes here: without an owner approval it is
 *    blocked, and even with one it parks on the live-publish owner gate;
 *  - verified revenue stays 0 and production stays NO-GO.
 */

export const REVENUE_PIPELINE_STAGES = [
  "research",
  "score",
  "create",
  "qa",
  "package",
  "approval",
  "publish",
] as const;
export type RevenueStage = (typeof REVENUE_PIPELINE_STAGES)[number];

export type RevenueStageState =
  | "pending"
  | "completed"
  | "blocked_owner_gate"
  | "dead_lettered";

export interface StageCheckpoint {
  stage: RevenueStage;
  missionId: string;
  state: RevenueStageState;
  /** Sandbox cost accounting: always 0 for a completed stage. */
  costCents: number;
  evidenceRef: string | null;
  failureCount: number;
  blockedReason: string | null;
  updatedAt: string;
}

export interface RevenueWorkflow {
  workflowId: string;
  workspaceId: string;
  businessTypeId: BusinessTypeId;
  productRef: string;
  authorizationRef: string;
  ownerApprovalRef: string | null;
  checkpoints: StageCheckpoint[];
  /** Blocked spend attempts (unknown price or amount > 0); never charged. */
  blockedSpendAttempts: number;
  totalCostCents: 0;
  verifiedRevenueMinor: 0;
  mode: "sandbox";
  productionGo: false;
  createdAt: string;
}

export interface RunStageInput {
  agentId: string;
  evidence: EvidenceBundle;
  /** 0 = sandbox/free. null = unknown price (blocks). > 0 = spend (blocks). */
  costCents: number | null;
  ownerApprovalRef?: string;
  consentGranted?: boolean | null;
  licenseCleared?: boolean | null;
  killSwitchEngaged?: boolean;
  now?: Date;
}

export interface RevenueOrchestrationSnapshot {
  version: 1;
  workflows: RevenueWorkflow[];
  /** Serialized shared-queue missions (MissionQueue has no serializer). */
  missions: MissionContract[];
  evidenceByMission: Record<string, EvidenceBundle>;
}

const missionIdFor = (workflowId: string, stage: RevenueStage): string =>
  `${workflowId}:${stage}`;

export class RevenueOrchestrator {
  public readonly queue: MissionQueue;
  public readonly outbox: FabricOutbox;
  private readonly workflows = new Map<string, RevenueWorkflow>();
  private readonly maxStageFailures: number;

  public constructor(options?: {
    queue?: MissionQueue;
    outbox?: FabricOutbox;
    maxStageFailures?: number;
  }) {
    this.queue = options?.queue ?? new MissionQueue();
    this.outbox = options?.outbox ?? new FabricOutbox();
    this.maxStageFailures = options?.maxStageFailures ?? 3;
    if (!Number.isInteger(this.maxStageFailures) || this.maxStageFailures < 1) {
      throw new ValidationError("maxStageFailures must be a positive integer");
    }
  }

  public startWorkflow(input: {
    workflowId: string;
    workspaceId: string;
    businessTypeId: BusinessTypeId;
    productRef: string;
    authorizationRef: string;
    now?: Date;
  }): RevenueWorkflow {
    const workflowId = assertNonEmpty(input.workflowId, "workflowId");
    if (this.workflows.has(workflowId)) {
      throw new ConflictError(`revenue workflow ${workflowId} already exists`);
    }
    getBusinessType(input.businessTypeId); // validates against the 20-type registry
    const now = input.now ?? new Date();
    const workflow: RevenueWorkflow = {
      workflowId,
      workspaceId: assertNonEmpty(input.workspaceId, "workspaceId"),
      businessTypeId: input.businessTypeId,
      productRef: assertNonEmpty(input.productRef, "productRef"),
      authorizationRef: assertNonEmpty(input.authorizationRef, "authorizationRef"),
      ownerApprovalRef: null,
      checkpoints: REVENUE_PIPELINE_STAGES.map((stage) => ({
        stage,
        missionId: missionIdFor(workflowId, stage),
        state: "pending" as const,
        costCents: 0,
        evidenceRef: null,
        failureCount: 0,
        blockedReason: null,
        updatedAt: now.toISOString(),
      })),
      blockedSpendAttempts: 0,
      totalCostCents: 0,
      verifiedRevenueMinor: 0,
      mode: "sandbox",
      productionGo: false,
      createdAt: now.toISOString(),
    };
    REVENUE_PIPELINE_STAGES.forEach((stage, index) => {
      this.queue.enqueue({
        id: missionIdFor(workflowId, stage),
        workspaceId: workflow.workspaceId,
        intent: `revenue ${stage} for ${workflow.productRef} (${workflow.businessTypeId})`,
        authorizationRef: workflow.authorizationRef,
        constraints: {
          permissions: ["revenue:sandbox"],
          budgetCapCents: 0,
          outboundAllowed: false,
          deploymentAllowed: false,
          liveTradingAllowed: false,
          paidInferenceAllowed: false,
        },
        evidenceRequired: ["diff", "tests", "ci", "traceability"],
        stopConditions: ["spend>0", "publish without owner approval", "unknown price"],
        dependencies: index === 0 ? [] : [missionIdFor(workflowId, REVENUE_PIPELINE_STAGES[index - 1]!)],
        leaseTargets: [`revenue:${workflowId}:${stage}`],
        now,
      });
    });
    this.workflows.set(workflowId, workflow);
    return cloneRecord(workflow);
  }

  private workflow(workflowId: string): RevenueWorkflow {
    const found = this.workflows.get(workflowId);
    if (!found) throw new NotFoundError(`revenue workflow ${workflowId} not found`);
    return found;
  }

  private checkpoint(workflow: RevenueWorkflow, stage: RevenueStage): StageCheckpoint {
    return workflow.checkpoints.find((c) => c.stage === stage)!;
  }

  public getWorkflow(workflowId: string): RevenueWorkflow {
    return cloneRecord(this.workflow(workflowId));
  }

  /**
   * SENTINEL gate evaluated before any spend-bearing or publish stage (and
   * before every stage, cheaply). Spend > 0 always blocks at budget 0;
   * publish always blocks in sandbox; unknowns fail closed.
   */
  public sentinelCheck(
    workflowId: string,
    stage: RevenueStage,
    input: Pick<RunStageInput, "costCents" | "ownerApprovalRef" | "consentGranted" | "licenseCleared" | "killSwitchEngaged">,
  ): SentinelVerdict {
    const workflow = this.workflow(workflowId);
    const reasons: string[] = [];
    if (input.costCents === null) {
      reasons.push("unknown price is not 0: stage blocked until price verified");
    } else if (!Number.isInteger(input.costCents) || input.costCents < 0) {
      reasons.push("costCents must be a non-negative integer or null (unknown)");
    } else if (input.costCents > 0) {
      reasons.push(
        `spend of ${input.costCents}c blocked: sandbox budget is 0 ` +
          "(USD 5/day prepaid ceiling is not an allowance; no owner spend authorization)",
      );
    }
    const approvalRef = input.ownerApprovalRef?.trim() || workflow.ownerApprovalRef;
    if (stage === "publish") {
      reasons.push(
        approvalRef
          ? "publish blocked in sandbox: live publish is an owner gate even with approval on file"
          : "publish blocked: no owner approval on file",
      );
    }
    if (stage === "approval" && !approvalRef) {
      reasons.push("approval stage blocked: owner approval reference required");
    }
    const verdict = sentinelGate({
      killSwitchEngaged: input.killSwitchEngaged ?? false,
      budgetCapCents: 0,
      spentCents: input.costCents ?? 0,
      // Explicit null = unknown and must fail closed; only omission defaults.
      consentGranted: input.consentGranted === undefined ? true : input.consentGranted,
      licenseCleared: input.licenseCleared === undefined ? true : input.licenseCleared,
      outboundRequested: stage === "publish",
      outboundEnabled: false,
    });
    return { allowed: reasons.length === 0 && verdict.allowed, reasons: [...reasons, ...verdict.reasons] };
  }

  /**
   * Run one stage as a leased fabric mission. Stages must run in pipeline
   * order (also enforced by mission dependencies). A blocked gate parks the
   * mission on its owner gate instead of retry-looping.
   */
  public runStage(workflowId: string, stage: RevenueStage, input: RunStageInput): RevenueWorkflow {
    const workflow = this.workflow(workflowId);
    const checkpoint = this.checkpoint(workflow, stage);
    const now = input.now ?? new Date();
    if (checkpoint.state === "completed") {
      throw new ConflictError(`stage ${stage} already completed for ${workflowId}`);
    }
    if (checkpoint.state === "dead_lettered") {
      throw new PolicyBlockedError(
        `stage ${stage} is dead-lettered for ${workflowId}; owner review required`,
        "APPROVAL_REQUIRED",
      );
    }
    const nextPending = workflow.checkpoints.find((c) => c.state !== "completed");
    if (!nextPending || nextPending.stage !== stage) {
      throw new ConflictError(
        `stage order violation: next stage is ${nextPending?.stage ?? "none"}, got ${stage}`,
      );
    }

    const verdict = this.sentinelCheck(workflowId, stage, input);
    if (!verdict.allowed) {
      if (input.costCents === null || (input.costCents ?? 0) > 0) {
        workflow.blockedSpendAttempts += 1;
      }
      checkpoint.state = "blocked_owner_gate";
      checkpoint.blockedReason = verdict.reasons.join("; ");
      checkpoint.updatedAt = now.toISOString();
      const mission = this.queue.get(checkpoint.missionId);
      if (mission.status !== "blocked_owner_gate") {
        this.queue.parkBlocked(checkpoint.missionId, `revenue:${stage}:${verdict.reasons[0]}`, now);
      }
      if (input.costCents === null) {
        throw new BudgetPolicyError(checkpoint.blockedReason, "UNKNOWN_COST_BLOCKED");
      }
      if ((input.costCents ?? 0) > 0) {
        throw new BudgetPolicyError(checkpoint.blockedReason, "BUDGET_EXCEEDED");
      }
      throw new PolicyBlockedError(checkpoint.blockedReason, "APPROVAL_REQUIRED");
    }

    if (input.ownerApprovalRef?.trim()) {
      workflow.ownerApprovalRef = input.ownerApprovalRef.trim();
    }
    // Clear a previously parked gate (e.g. approval supplied after a block).
    if (this.queue.get(checkpoint.missionId).status === "blocked_owner_gate") {
      this.queue.unpark(
        checkpoint.missionId,
        workflow.ownerApprovalRef ?? "sandbox-gate-cleared",
        now,
      );
    }
    const lease = this.queue.acquireLease(checkpoint.missionId, assertNonEmpty(input.agentId, "agentId"), now);
    this.queue.heartbeat(lease.id, now);
    this.queue.complete(checkpoint.missionId, input.evidence, now);
    checkpoint.state = "completed";
    checkpoint.costCents = 0;
    checkpoint.evidenceRef = input.evidence.traceabilityRef;
    checkpoint.blockedReason = null;
    checkpoint.updatedAt = now.toISOString();
    return cloneRecord(workflow);
  }

  /**
   * Record a stage failure. The mission lease is released back to the
   * shared queue for bounded re-dispatch; after maxStageFailures the stage
   * dead-letters through the fabric outbox and parks for owner review.
   */
  public failStage(
    workflowId: string,
    stage: RevenueStage,
    input: { agentId: string; reason: string; now?: Date },
  ): RevenueWorkflow {
    const workflow = this.workflow(workflowId);
    const checkpoint = this.checkpoint(workflow, stage);
    const now = input.now ?? new Date();
    assertNonEmpty(input.reason, "reason");
    if (checkpoint.state === "completed" || checkpoint.state === "dead_lettered") {
      throw new ConflictError(`stage ${stage} is ${checkpoint.state}; cannot record failure`);
    }
    const mission = this.queue.get(checkpoint.missionId);
    if (mission.status === "queued") {
      const lease = this.queue.acquireLease(checkpoint.missionId, assertNonEmpty(input.agentId, "agentId"), now);
      this.queue.releaseLease(lease.id, now);
    } else if (mission.status === "blocked_owner_gate") {
      throw new PolicyBlockedError(`stage ${stage} is parked on an owner gate`, "APPROVAL_REQUIRED");
    }
    checkpoint.failureCount += 1;
    checkpoint.updatedAt = now.toISOString();
    const { item } = this.outbox.enqueue({
      idempotencyKey: `revenue-dlq:${workflowId}:${stage}`,
      kind: "mission",
      payloadRef: `revenue:${workflowId}:${stage}:${input.reason}`,
      maxAttempts: this.maxStageFailures,
      now,
    });
    const after = this.outbox.recordFailure(item.id);
    if (after.state === "dead_letter") {
      checkpoint.state = "dead_lettered";
      checkpoint.blockedReason = `dead-lettered after ${checkpoint.failureCount} failures: ${input.reason}`;
      this.queue.parkBlocked(checkpoint.missionId, `revenue-dlq:${stage}`, now);
    }
    return cloneRecord(workflow);
  }

  /** Per-mission cost accounting. Sandbox total is always exactly 0. */
  public costLedger(workflowId: string): {
    entries: Array<{ stage: RevenueStage; missionId: string; costCents: number; state: RevenueStageState }>;
    totalCostCents: 0;
    blockedSpendAttempts: number;
    verifiedRevenueMinor: 0;
  } {
    const workflow = this.workflow(workflowId);
    return {
      entries: workflow.checkpoints.map((c) => ({
        stage: c.stage,
        missionId: c.missionId,
        costCents: c.costCents,
        state: c.state,
      })),
      totalCostCents: 0,
      blockedSpendAttempts: workflow.blockedSpendAttempts,
      verifiedRevenueMinor: 0,
    };
  }

  /**
   * Checkpoint snapshot for restart recovery. MissionQueue/FabricOutbox do
   * not serialize themselves, so this snapshot carries the mission
   * contracts + evidence bundles needed to rebuild equivalent queue state.
   * Outbox DLQ state is represented by the dead_lettered checkpoints.
   */
  public snapshot(): RevenueOrchestrationSnapshot {
    const missions: MissionContract[] = [];
    const evidenceByMission: Record<string, EvidenceBundle> = {};
    for (const workflow of this.workflows.values()) {
      for (const checkpoint of workflow.checkpoints) {
        missions.push(this.queue.get(checkpoint.missionId));
        const evidence = this.queue.evidenceFor(checkpoint.missionId);
        if (evidence) evidenceByMission[checkpoint.missionId] = evidence;
      }
    }
    return cloneRecord({
      version: 1 as const,
      workflows: [...this.workflows.values()],
      missions,
      evidenceByMission,
    });
  }

  /**
   * Rebuild after restart onto a (fresh) shared queue/outbox. Completed
   * stages are re-completed with their stored evidence bundles in pipeline
   * order; blocked/dead-lettered stages re-park; in-flight leases are lost
   * and their missions return to queued (never silently completed).
   * Tampered snapshots claiming a completed publish, spend, or verified
   * revenue are rejected fail-closed.
   */
  public static restore(
    snapshot: RevenueOrchestrationSnapshot,
    options?: { queue?: MissionQueue; outbox?: FabricOutbox; maxStageFailures?: number; now?: Date },
  ): RevenueOrchestrator {
    if (snapshot.version !== 1) {
      throw new ValidationError(`unsupported revenue orchestration snapshot version: ${snapshot.version}`);
    }
    const orchestrator = new RevenueOrchestrator(options);
    const now = options?.now ?? new Date();
    for (const workflow of snapshot.workflows) {
      if (workflow.totalCostCents !== 0 || workflow.verifiedRevenueMinor !== 0) {
        throw new ValidationError("snapshot claims spend or verified revenue; rejected fail-closed");
      }
      const publish = workflow.checkpoints.find((c) => c.stage === "publish");
      if (publish?.state === "completed") {
        throw new ValidationError("snapshot claims a completed publish; rejected fail-closed");
      }
      const restored = orchestrator.startWorkflow({
        workflowId: workflow.workflowId,
        workspaceId: workflow.workspaceId,
        businessTypeId: workflow.businessTypeId,
        productRef: workflow.productRef,
        authorizationRef: workflow.authorizationRef,
        now,
      });
      void restored;
      const target = orchestrator.workflow(workflow.workflowId);
      target.ownerApprovalRef = workflow.ownerApprovalRef;
      target.blockedSpendAttempts = workflow.blockedSpendAttempts;
      target.createdAt = workflow.createdAt;
      for (const checkpoint of workflow.checkpoints) {
        const mine = orchestrator.checkpoint(target, checkpoint.stage);
        mine.failureCount = checkpoint.failureCount;
        mine.evidenceRef = checkpoint.evidenceRef;
        mine.blockedReason = checkpoint.blockedReason;
        mine.updatedAt = checkpoint.updatedAt;
        if (checkpoint.state === "completed") {
          const evidence = snapshot.evidenceByMission[checkpoint.missionId];
          if (!evidence) {
            throw new ValidationError(`snapshot missing evidence bundle for ${checkpoint.missionId}`);
          }
          const lease = orchestrator.queue.acquireLease(checkpoint.missionId, "restart-recovery", now);
          orchestrator.queue.heartbeat(lease.id, now);
          orchestrator.queue.complete(checkpoint.missionId, evidence, now);
          mine.state = "completed";
        } else if (checkpoint.state === "blocked_owner_gate" || checkpoint.state === "dead_lettered") {
          mine.state = checkpoint.state;
          orchestrator.queue.parkBlocked(
            checkpoint.missionId,
            checkpoint.blockedReason ?? `revenue:${checkpoint.stage}:restored-block`,
            now,
          );
          if (checkpoint.state === "dead_lettered") {
            const { item } = orchestrator.outbox.enqueue({
              idempotencyKey: `revenue-dlq:${workflow.workflowId}:${checkpoint.stage}`,
              kind: "mission",
              payloadRef: `revenue:${workflow.workflowId}:${checkpoint.stage}:restored`,
              maxAttempts: 1,
              now,
            });
            orchestrator.outbox.recordFailure(item.id);
          }
        }
        // pending stages stay queued: lost leases re-dispatch, never complete.
      }
    }
    return orchestrator;
  }
}
