import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";

export type DurableLifecycleState =
  | "CREATED"
  | "VALIDATED"
  | "QUEUED"
  | "RUNNING"
  | "WAITING_PROVIDER"
  | "WAITING_APPROVAL"
  | "WAITING_EVENT"
  | "RETRY_SCHEDULED"
  | "RECONCILING"
  | "COMPLETED"
  | "FAILED"
  | "BLOCKED"
  | "CANCELLED";

const LEGAL_TRANSITIONS: Record<DurableLifecycleState, readonly DurableLifecycleState[]> = {
  CREATED: ["VALIDATED", "BLOCKED", "CANCELLED"],
  VALIDATED: ["QUEUED", "WAITING_APPROVAL", "BLOCKED", "CANCELLED"],
  QUEUED: ["RUNNING", "BLOCKED", "CANCELLED"],
  RUNNING: [
    "WAITING_PROVIDER",
    "WAITING_APPROVAL",
    "WAITING_EVENT",
    "RETRY_SCHEDULED",
    "RECONCILING",
    "COMPLETED",
    "FAILED",
    "BLOCKED",
    "CANCELLED",
  ],
  WAITING_PROVIDER: ["RECONCILING", "RUNNING", "RETRY_SCHEDULED", "FAILED", "CANCELLED"],
  WAITING_APPROVAL: ["QUEUED", "RUNNING", "BLOCKED", "CANCELLED"],
  WAITING_EVENT: ["RUNNING", "RECONCILING", "FAILED", "CANCELLED"],
  RETRY_SCHEDULED: ["QUEUED", "RUNNING", "FAILED", "CANCELLED"],
  RECONCILING: ["COMPLETED", "FAILED", "RETRY_SCHEDULED", "BLOCKED"],
  COMPLETED: [],
  FAILED: ["RETRY_SCHEDULED", "RECONCILING"],
  BLOCKED: ["VALIDATED", "CANCELLED"],
  CANCELLED: [],
};

/**
 * Part VI Section 57: Durable State Transition Guard.
 * Enforces legal workflow lifecycle transitions and explicitly blocks illegal
 * business transitions (unpaid->fulfilled, draft->published without approval,
 * failed->completed without evidence, disqualified->contacted, revoked->active).
 */
export function assertLegalDurableTransition(params: {
  from: DurableLifecycleState;
  to: DurableLifecycleState;
  hasVerificationEvidence?: boolean;
}): { allowed: true; from: DurableLifecycleState; to: DurableLifecycleState } {
  const allowedTargets = LEGAL_TRANSITIONS[params.from];
  if (!allowedTargets || !allowedTargets.includes(params.to)) {
    throw new PolicyBlockedError(
      `Illegal durable state transition: ${params.from} -> ${params.to} is forbidden (Section 57)`,
      "APPROVAL_REQUIRED",
      409,
    );
  }
  if (params.to === "COMPLETED" && params.hasVerificationEvidence !== true) {
    throw new PolicyBlockedError(
      "Cannot transition to COMPLETED without independent verification evidence",
      "APPROVAL_REQUIRED",
      409,
    );
  }
  return { allowed: true, from: params.from, to: params.to };
}

export type CommercialGuardRule =
  | "unpaid_to_fulfilled"
  | "draft_to_published"
  | "disqualified_to_contacted"
  | "revoked_to_active";

export function assertCommercialInvariantTransition(params: {
  rule: CommercialGuardRule;
  authorized: boolean;
}): { allowed: true; rule: CommercialGuardRule } {
  if (!params.rule) {
    throw new ValidationError("rule is required");
  }
  if (!params.authorized) {
    throw new PolicyBlockedError(
      `Illegal commercial transition blocked by invariant "${params.rule}" (Section 57)`,
      "APPROVAL_REQUIRED",
      403,
    );
  }
  return { allowed: true, rule: params.rule };
}
