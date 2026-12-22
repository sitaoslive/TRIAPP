/**
 * Layer 13 — Tool-selection policy / planner (sandbox, fail-closed).
 *
 * APEX plans (selects capability cards by goal+evidence+cost), NEXUS
 * executes on the Layer 11 agent-fabric MissionQueue (leases/idempotency
 * via mission ids — no second fabric), SENTINEL verifies readback
 * evidence before any step may be marked success (sentinelGate reused).
 *
 * Spend discipline: USD 5/day prepaid test-policy cap. Unknown price
 * blocks. Money/publish/outbound steps require recorded owner approval.
 * Outbound unapproved is refused; consent + suppression checked first.
 * No live calls, no spend, no sends happen here: execution is a sandbox
 * step runner over injected mock executors.
 */
import { ValidationError } from "../../errors/app-error.js";
import {
  MissionQueue, sentinelGate,
  type EvidenceBundle,
} from "../agent-fabric/agent-fabric.js";
import type { CapabilityActionKind, CapabilityCard, CapabilityCardRegistry } from "./cards.js";

export const DAILY_SPEND_CAP_CENTS = 500; // USD 5/day prepaid test policy

export interface PlanStepRequest {
  capabilityId: string;
  actionKind: CapabilityActionKind;
  /** Contact reference for consent/suppression checks, when personal. */
  contactRef?: string;
  consentGranted?: boolean | null;
  suppressed?: boolean;
  /** Recorded owner approval reference for gated steps. */
  approvalRef?: string;
}

export interface PlannedStep {
  index: number;
  capabilityId: string;
  actionKind: CapabilityActionKind;
  estimatedCostCents: number;
  requiresApproval: boolean;
  approvalRef: string | null;
  evidenceRequired: readonly string[];
}

export interface CapabilityPlan {
  planId: string;
  goal: string;
  businessId: string;
  steps: PlannedStep[];
  totalEstimatedCostCents: number;
  dailyCapCents: number;
  state: "planned_sandbox";
}

export type PlanRefusalReason =
  | "unknown_price" | "daily_cap_exceeded" | "approval_required"
  | "outbound_unapproved" | "no_consent" | "suppressed_contact"
  | "action_not_on_card" | "not_use_trigger";

export class PlanRefusedError extends Error {
  public readonly reason: PlanRefusalReason;
  public constructor(reason: PlanRefusalReason, message: string) {
    super(message);
    this.name = "PlanRefusedError";
    this.reason = reason;
  }
}

const GATED_KINDS: ReadonlySet<CapabilityActionKind> = new Set(["spend", "publish", "outbound"]);

export class CapabilityPlanner {
  private readonly registry: CapabilityCardRegistry;
  private spentTodayCents = 0;

  public constructor(registry: CapabilityCardRegistry, opts?: { spentTodayCents?: number }) {
    this.registry = registry;
    const spent = opts?.spentTodayCents ?? 0;
    if (!Number.isInteger(spent) || spent < 0) throw new ValidationError("spentTodayCents must be non-negative integer");
    this.spentTodayCents = spent;
  }

  public spentToday(): number { return this.spentTodayCents; }

  /** APEX: build a plan or refuse with a named reason. Never guesses price. */
  public plan(input: {
    planId: string; goal: string; businessId: string;
    steps: readonly PlanStepRequest[];
  }): CapabilityPlan {
    if (!input.planId.trim() || !input.goal.trim() || !input.businessId.trim()) {
      throw new ValidationError("planId, goal and businessId are required");
    }
    if (input.steps.length === 0) throw new ValidationError("plan needs at least one step");
    const planned: PlannedStep[] = [];
    let total = 0;
    input.steps.forEach((req, index) => {
      const card: CapabilityCard = this.registry.get(req.capabilityId);
      if (!card.actionKinds.includes(req.actionKind)) {
        throw new PlanRefusedError("action_not_on_card",
          `${card.id} does not offer action ${req.actionKind}; planner will not improvise tool use`);
      }
      // Consent/suppression first for personal/outbound-shaped steps.
      if (req.suppressed === true) {
        throw new PlanRefusedError("suppressed_contact", `contact is suppressed; ${card.id} step refused before any outreach`);
      }
      if ((req.actionKind === "outbound" || req.contactRef !== undefined) && req.consentGranted !== true) {
        throw new PlanRefusedError("no_consent", `consent not granted (fail-closed) for ${card.id} step`);
      }
      if (card.costEstimateCentsPerUse === null) {
        throw new PlanRefusedError("unknown_price",
          `${card.id} price is unknown; unknown price blocks use until verified (budget source: ${card.budgetSource})`);
      }
      const requiresApproval = GATED_KINDS.has(req.actionKind) || card.approvalLevel !== "none";
      if (requiresApproval && !req.approvalRef?.trim()) {
        throw new PlanRefusedError(
          req.actionKind === "outbound" ? "outbound_unapproved" : "approval_required",
          `${card.id} ${req.actionKind} requires recorded owner approval (${card.approvalLevel}); none supplied`);
      }
      total += card.costEstimateCentsPerUse;
      if (this.spentTodayCents + total > DAILY_SPEND_CAP_CENTS) {
        throw new PlanRefusedError("daily_cap_exceeded",
          `plan would exceed USD 5/day cap: spent ${this.spentTodayCents} + planned ${total} > ${DAILY_SPEND_CAP_CENTS} cents`);
      }
      planned.push({
        index, capabilityId: card.id, actionKind: req.actionKind,
        estimatedCostCents: card.costEstimateCentsPerUse,
        requiresApproval, approvalRef: req.approvalRef?.trim() || null,
        evidenceRequired: card.successEvidence,
      });
    });
    return {
      planId: input.planId, goal: input.goal, businessId: input.businessId,
      steps: planned, totalEstimatedCostCents: total,
      dailyCapCents: DAILY_SPEND_CAP_CENTS, state: "planned_sandbox",
    };
  }

  /** Record sandbox spend against the daily cap (never real money here). */
  public recordSpend(cents: number): void {
    if (!Number.isInteger(cents) || cents < 0) throw new ValidationError("spend cents must be non-negative integer");
    if (this.spentTodayCents + cents > DAILY_SPEND_CAP_CENTS) {
      throw new PlanRefusedError("daily_cap_exceeded", "recording this spend would exceed the USD 5/day cap");
    }
    this.spentTodayCents += cents;
  }
}

/* ------------------------------------------------------------------ */
/* NEXUS execution on Layer 11 MissionQueue + SENTINEL verification    */
/* ------------------------------------------------------------------ */

export interface StepExecutionResult {
  stepIndex: number;
  capabilityId: string;
  /** Readback evidence refs returned by the (mock) executor. */
  evidenceRefs: readonly string[];
  costCents: number;
}

export type SandboxStepExecutor = (step: PlannedStep) => Promise<StepExecutionResult>;

export interface PlanExecutionReport {
  planId: string;
  missionId: string;
  state: "sandbox_verified" | "blocked_sentinel" | "failed";
  stepsCompleted: number;
  totalCostCents: number;
  sentinelReasons: string[];
  evidenceRefs: string[];
  liveCallsMade: false;
}

/**
 * Execute a plan in sandbox: enqueue on the fabric MissionQueue (lease =
 * idempotency/ownership), run steps via injected mock executor, then
 * SENTINEL-checks evidence before completion. A step without readback
 * evidence for every card-required item cannot succeed.
 */
export async function executePlanSandbox(input: {
  plan: CapabilityPlan;
  queue: MissionQueue;
  executor: SandboxStepExecutor;
  authorizationRef: string;
  killSwitchEngaged?: boolean;
  consentGranted?: boolean | null;
  licenseCleared?: boolean | null;
}): Promise<PlanExecutionReport> {
  const { plan, queue } = input;
  const missionId = `layer13-${plan.planId}`;
  queue.enqueue({
    id: missionId, workspaceId: plan.businessId, intent: plan.goal,
    authorizationRef: input.authorizationRef,
    constraints: {
      permissions: ["sandbox_execute"], budgetCapCents: plan.totalEstimatedCostCents,
      outboundAllowed: false, deploymentAllowed: false,
      liveTradingAllowed: false, paidInferenceAllowed: false,
    },
    evidenceRequired: ["readback_refs", "cost_record"],
    stopConditions: ["kill_switch", "budget_cap", "missing_evidence"],
    dependencies: [], leaseTargets: [`capability-brain/${plan.businessId}/${plan.planId}`],
  });
  const lease = queue.acquireLease(missionId, "nexus-sandbox");
  queue.heartbeat(lease.id);

  const evidenceRefs: string[] = [];
  let totalCost = 0;
  let stepsCompleted = 0;
  try {
    for (const step of plan.steps) {
      const result = await input.executor(step);
      if (result.stepIndex !== step.index || result.capabilityId !== step.capabilityId) {
        throw new ValidationError("executor result does not match planned step (sequencing violated)");
      }
      if (result.evidenceRefs.length < step.evidenceRequired.length ||
          result.evidenceRefs.some((r) => !r.trim())) {
        return blocked(queue, missionId, plan,
          [`step ${step.index} (${step.capabilityId}) missing readback evidence: need ${step.evidenceRequired.join(", ")}`],
          stepsCompleted, totalCost, evidenceRefs);
      }
      if (!Number.isInteger(result.costCents) || result.costCents < 0 ||
          result.costCents > step.estimatedCostCents) {
        return blocked(queue, missionId, plan,
          [`step ${step.index} cost ${result.costCents} exceeds estimate ${step.estimatedCostCents} or invalid`],
          stepsCompleted, totalCost, evidenceRefs);
      }
      evidenceRefs.push(...result.evidenceRefs);
      totalCost += result.costCents;
      stepsCompleted += 1;
    }
  } catch (err) {
    queue.releaseLease(lease.id);
    return {
      planId: plan.planId, missionId, state: "failed", stepsCompleted,
      totalCostCents: totalCost,
      sentinelReasons: [err instanceof Error ? err.message : String(err)],
      evidenceRefs, liveCallsMade: false,
    };
  }

  const verdict = sentinelGate({
    killSwitchEngaged: input.killSwitchEngaged === true,
    budgetCapCents: DAILY_SPEND_CAP_CENTS, spentCents: totalCost,
    consentGranted: input.consentGranted ?? true,
    licenseCleared: input.licenseCleared ?? true,
    outboundRequested: plan.steps.some((s) => s.actionKind === "outbound"),
    outboundEnabled: false,
  });
  if (!verdict.allowed) {
    return blocked(queue, missionId, plan, verdict.reasons, stepsCompleted, totalCost, evidenceRefs);
  }

  const bundle: EvidenceBundle = {
    diffRef: `sandbox-plan:${plan.planId}`,
    testReportRef: `sandbox-evidence:${evidenceRefs.join(",")}`,
    ciRef: "sandbox-only-no-ci-claim",
    traceabilityRef: "layer13-capability-brain",
    testCounts: { passed: stepsCompleted, skipped: 0, failed: 0 },
  };
  queue.complete(missionId, bundle);
  return {
    planId: plan.planId, missionId, state: "sandbox_verified",
    stepsCompleted, totalCostCents: totalCost, sentinelReasons: [],
    evidenceRefs, liveCallsMade: false,
  };
}

function blocked(
  queue: MissionQueue, missionId: string, plan: CapabilityPlan,
  reasons: string[], stepsCompleted: number, totalCost: number, evidenceRefs: string[],
): PlanExecutionReport {
  queue.parkBlocked(missionId, `sentinel: ${reasons.join("; ")}`);
  return {
    planId: plan.planId, missionId, state: "blocked_sentinel",
    stepsCompleted, totalCostCents: totalCost, sentinelReasons: reasons,
    evidenceRefs, liveCallsMade: false,
  };
}
