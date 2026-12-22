import { createHash } from "node:crypto";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { GovernanceService } from "../governance/governance-service.js";
import type { NexusOrchestrator } from "../nexus/nexus-orchestrator.js";
import {
  GATED_JOB_TYPES,
  JOB_GATES_BY_TYPE,
  SEPARATE_PATH_BY_TYPE,
} from "../nexus/job-gates.js";
import { EXECUTABLE_JOB_TYPES as HANDLER_EXECUTABLE_JOB_TYPES } from "../nexus/worker-runtime.js";
import { CANONICAL_AUTONOMOUS_SCHEDULES } from "./autonomous-scheduler.js";
import { NATIVE_WORKFLOW_CATALOG } from "./native-workflow-catalog.js";

/**
 * Executable = a directly executable handler is registered in the NEXUS
 * worker registry (single source of truth, B-015/B-016). Capability-gated
 * types have a real handler whose approval/transport/budget gates decide at
 * runtime; separate-path types run via a named scheduler/HTTP path and are
 * never enqueued as worker jobs. Unknown types are reported, never
 * fake-executed. There are zero static-blocked entries (2026-12-22).
 */
export const EXECUTABLE_JOB_TYPES: ReadonlySet<string> = HANDLER_EXECUTABLE_JOB_TYPES;
export { GATED_JOB_TYPES };

export type HandlerClass = "executable" | "capability_gated" | "separate_path" | "unregistered";

export function handlerClassFor(jobType: string): HandlerClass {
  if (EXECUTABLE_JOB_TYPES.has(jobType)) return "executable";
  if (GATED_JOB_TYPES.has(jobType)) return "capability_gated";
  if (SEPARATE_PATH_BY_TYPE.has(jobType)) return "separate_path";
  return "unregistered";
}

function gateReason(jobType: string): string | null {
  const gate = JOB_GATES_BY_TYPE.get(jobType);
  if (gate) {
    return `capability-gated (${gate.gateClass}); handler executes once gates pass; commissioning: ${gate.commissioningAction}`;
  }
  const separate = SEPARATE_PATH_BY_TYPE.get(jobType);
  if (separate) return `separate path via ${separate.executedBy}: ${separate.reason}`;
  return null;
}

export interface WorkflowExecutionStatus {
  workflowId: string;
  executable: boolean;
  handlerClass: HandlerClass;
  blockedReason: string | null;
  requiresOwnerApproval: boolean;
}

export function workflowCatalogStatus(): WorkflowExecutionStatus[] {
  return NATIVE_WORKFLOW_CATALOG.map((w) => ({
    workflowId: w.workflowId,
    executable: EXECUTABLE_JOB_TYPES.has(w.workflowId),
    handlerClass: handlerClassFor(w.workflowId),
    blockedReason: EXECUTABLE_JOB_TYPES.has(w.workflowId)
      ? null
      : (gateReason(w.workflowId) ?? `no registered handler for ${w.workflowId} (owning engine ${w.owningEngine}); explicit blocked, not fake-executed`),
    requiresOwnerApproval: w.requiresOwnerApproval,
  }));
}

export function scheduleCatalogStatus(): WorkflowExecutionStatus[] {
  return CANONICAL_AUTONOMOUS_SCHEDULES.map((s) => ({
    workflowId: s.scheduleKey,
    executable: EXECUTABLE_JOB_TYPES.has(s.scheduleKey),
    handlerClass: handlerClassFor(s.scheduleKey),
    blockedReason: EXECUTABLE_JOB_TYPES.has(s.scheduleKey)
      ? null
      : (gateReason(s.scheduleKey) ?? `no registered handler for schedule ${s.scheduleKey}`),
    requiresOwnerApproval: JOB_GATES_BY_TYPE.get(s.scheduleKey)?.requiresApproval ?? false,
  }));
}

function fieldMatches(field: string, value: number, min: number, max: number): boolean {
  return field.split(",").some((part) => {
    const [range, stepRaw] = part.split("/");
    const step = stepRaw ? Number(stepRaw) : 1;
    if (!Number.isInteger(step) || step < 1) return false;
    let lo = min, hi = max;
    if (range !== "*") {
      if (range?.includes("-")) {
        const [a, b] = range.split("-").map(Number);
        lo = a ?? min; hi = b ?? max;
      } else {
        lo = hi = Number(range);
      }
    }
    return value >= lo && value <= hi && (value - lo) % step === 0;
  });
}

/** Cron due check in America/Bogota (supports *, lists, ranges, steps). */
export function isCronDue(cronExpression: string, now: Date, timeZone = "America/Bogota"): boolean {
  const fields = cronExpression.trim().split(/\s+/);
  if (fields.length !== 5) throw new ValidationError(`Invalid cron expression: ${cronExpression}`);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, minute: "numeric", hour: "numeric", day: "numeric",
    month: "numeric", weekday: "short", hour12: false,
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const values = [
    Number(get("minute")), Number(get("hour")) % 24, Number(get("day")),
    Number(get("month")), weekdayMap[get("weekday")] ?? -1,
  ];
  const ranges: Array<[number, number]> = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];
  return fields.every((field, i) => fieldMatches(field, values[i] ?? -1, ranges[i]?.[0] ?? 0, ranges[i]?.[1] ?? 59));
}

export function dueSchedules(now = new Date()): typeof CANONICAL_AUTONOMOUS_SCHEDULES[number][] {
  return CANONICAL_AUTONOMOUS_SCHEDULES.filter((s) => {
    try { return isCronDue(s.cronExpression, now, s.timezone); } catch { return false; }
  });
}

/**
 * Enqueue due executable schedules as idempotent NEXUS jobs (occurrence key =
 * schedule + minute). Blocked schedules are reported, never fake-executed.
 */
export async function enqueueDueSchedules(params: {
  nexus: NexusOrchestrator;
  workspaceId: string;
  now?: Date;
  /** C-008: consumable approval per schedule key; boolean is test-only. */
  approvalIds?: Readonly<Record<string, string>>;
  governance?: GovernanceService;
  actorUserId?: string;
  approvedByOwner?: boolean;
}): Promise<{ enqueued: string[]; blocked: Array<{ scheduleKey: string; reason: string }>; due: string[] }> {
  const now = params.now ?? new Date();
  const due = dueSchedules(now);
  // P0-10: scheduler path honours the same halt controls as direct API
  // submission and background worker execution (via NexusOrchestrator's
  // reused EmergencyControlsService). Halted due schedules are reported
  // blocked, never enqueued and never fake-executed.
  try {
    await params.nexus.assertExecutionNotHalted(params.workspaceId);
  } catch (error) {
    if ((error as { code?: string }).code === "EMERGENCY_HALT_ACTIVE") {
      return {
        enqueued: [],
        blocked: due.map((schedule) => ({
          scheduleKey: schedule.scheduleKey,
          reason: error instanceof Error ? error.message : "emergency halt active",
        })),
        due: due.map((schedule) => schedule.scheduleKey),
      };
    }
    throw error;
  }
  const occurrence = now.toISOString().slice(0, 16);
  const enqueued: string[] = [];
  const blocked: Array<{ scheduleKey: string; reason: string }> = [];
  for (const schedule of due.slice(0, 25)) {
    const handlerClass = handlerClassFor(schedule.scheduleKey);
    if (handlerClass === "separate_path" || handlerClass === "unregistered") {
      // Separate-path schedules execute via their named scheduler/HTTP path;
      // they are reported here, never enqueued as worker jobs.
      blocked.push({ scheduleKey: schedule.scheduleKey,
        reason: gateReason(schedule.scheduleKey) ?? "no registered handler" });
      continue;
    }
    // Capability-gated schedules are enqueued; the handler enforces its
    // approval/transport/budget gates fail-closed at runtime.
    if (schedule.costClass === "prepaid_budgeted") {
      const approvalId = params.approvalIds?.[schedule.scheduleKey];
      if (approvalId && params.governance) {
        try {
          await params.governance.consumeApprovalForExecution({
            workspaceId: params.workspaceId, approvalId,
            consumedBy: params.actorUserId ?? "workflow-executor",
            actionType: `schedule:${schedule.scheduleKey}`,
            targetId: `${schedule.scheduleKey}:${occurrence}`,
          });
        } catch (err) {
          blocked.push({ scheduleKey: schedule.scheduleKey,
            reason: err instanceof Error ? err.message : "approval rejected" });
          continue;
        }
      } else if (!(params.approvedByOwner && process.env.NODE_ENV === "test")) {
        blocked.push({ scheduleKey: schedule.scheduleKey, reason: "prepaid_budgeted requires a consumable owner approval (approvalId)" });
        continue;
      }
    }
    await params.nexus.submitJob({
      workspaceId: params.workspaceId,
      jobType: schedule.scheduleKey,
      idempotencyKey: `schedule:${schedule.scheduleKey}:${occurrence}`,
      payload: { scheduleKey: schedule.scheduleKey, occurrence, source: "workflow_executor" },
      estimatedCostCents: 0,
      now,
    });
    enqueued.push(schedule.scheduleKey);
  }
  return { enqueued, blocked, due: due.map((s) => s.scheduleKey) };
}

export async function executeWorkflow(params: {
  nexus: NexusOrchestrator;
  workspaceId: string;
  workflowId: string;
  payload?: Record<string, unknown>;
  idempotencyKey: string;
  approvalId?: string;
  governance?: GovernanceService;
  actorUserId?: string;
  approvedByOwner?: boolean;
}): Promise<{ jobId: string; workflowId: string; status: "enqueued" }> {
  const definition = NATIVE_WORKFLOW_CATALOG.find((w) => w.workflowId === params.workflowId);
  const schedule = CANONICAL_AUTONOMOUS_SCHEDULES.find((s) => s.scheduleKey === params.workflowId);
  const handlerClass = handlerClassFor(params.workflowId);
  if (!definition && !schedule && handlerClass === "unregistered") {
    throw new ValidationError(`Unknown workflow: ${params.workflowId}`);
  }
  if (handlerClass === "separate_path" || handlerClass === "unregistered") {
    throw new PolicyBlockedError(
      `Workflow ${params.workflowId} not enqueueable as a worker job: ${gateReason(params.workflowId) ?? "no registered handler"}`,
      "TRANSPORT_UNCONFIGURED", 503);
  }
  // Capability-gated workflows enqueue; the handler enforces approval /
  // transport / budget gates fail-closed and names the exact missing gate.
  // P0-10 halt gate before any approval is consumed or job is enqueued.
  await params.nexus.assertExecutionNotHalted(params.workspaceId);
  if (definition?.requiresOwnerApproval) {
    if (params.approvalId && params.governance) {
      await params.governance.consumeApprovalForExecution({
        workspaceId: params.workspaceId, approvalId: params.approvalId,
        consumedBy: params.actorUserId ?? "workflow-executor",
        actionType: `workflow:${params.workflowId}`, targetId: params.idempotencyKey,
        payload: params.payload ?? {},
      });
    } else if (!(params.approvedByOwner && process.env.NODE_ENV === "test")) {
      throw new PolicyBlockedError(
        `Workflow ${params.workflowId} requires a consumable owner approval (approvalId)`,
        "APPROVAL_REQUIRED", 403);
    }
  }
  const job = await params.nexus.submitJob({
    workspaceId: params.workspaceId, jobType: params.workflowId,
    idempotencyKey: params.idempotencyKey,
    payload: {
      ...(params.payload ?? {}),
      ...(params.approvalId ? { approvalId: params.approvalId } : {}),
    },
    estimatedCostCents: 0,
  });
  return { jobId: job.id, workflowId: params.workflowId, status: "enqueued" };
}

/** Real synthetic sandbox scenarios (D-020): labeled, revenue USD 0. */
export function runSandboxScenario(params: {
  scenarioId: string; visitors: number; conversionBps?: number;
}): {
  scenarioId: string; synthetic: true; label: string; visitors: number;
  syntheticLeads: number; syntheticCustomers: number;
  revenueCents: 0; revenueUsd: 0; evidenceSha256: string;
} {
  if (!Number.isInteger(params.visitors) || params.visitors < 0 || params.visitors > 100000) {
    throw new ValidationError("visitors must be integer 0..100000");
  }
  const conversionBps = Math.max(0, Math.min(params.conversionBps ?? 1000, 10000));
  const syntheticLeads = Math.floor((params.visitors * conversionBps) / 10000);
  const syntheticCustomers = Math.floor(syntheticLeads / 10);
  const evidenceSha256 = createHash("sha256")
    .update(JSON.stringify({ ...params, syntheticLeads, syntheticCustomers, revenueUsd: 0 }))
    .digest("hex");
  return {
    scenarioId: params.scenarioId, synthetic: true,
    label: "SANDBOX_SYNTHETIC_NOT_REVENUE", visitors: params.visitors,
    syntheticLeads, syntheticCustomers, revenueCents: 0, revenueUsd: 0, evidenceSha256,
  };
}
