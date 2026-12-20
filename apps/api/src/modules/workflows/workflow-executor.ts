import { createHash } from "node:crypto";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { NexusOrchestrator } from "../nexus/nexus-orchestrator.js";
import { CANONICAL_AUTONOMOUS_SCHEDULES } from "./autonomous-scheduler.js";
import { NATIVE_WORKFLOW_CATALOG } from "./native-workflow-catalog.js";

/** Job types with real deterministic handlers (TS NexusWorkerRuntime / Python). */
export const EXECUTABLE_JOB_TYPES = new Set([
  "system.diagnostic.ping", "wealth.weekly_review", "apex.weekly_review",
  "apex.morning_briefing", "apex.evening_review", "executive.morning-briefing",
  "executive.evening-review", "revenue.pipeline_health_check",
  "sales.pipeline_inspection", "system.health-check", "providers.health",
  "worker.heartbeat", "finance.daily_reconciliation", "finance.reconciliation",
  "finance.daily-reconciliation", "finance.budget-monitoring",
  "memory.hygiene_sweep", "nexus.failed_job_recovery", "sandbox.scenario",
  "commerce.fulfillment_recovery", "inbox.urgent_triage",
  "sentinel.integrity_audit", "youtube.production_pipeline_tick",
  "social.distribution_reconcile", "learning.experiment_evaluate",
  "hermes.session_checkpoint",
]);

const BLOCKED_REASONS: Record<string, string> = {
  "ghl.sync": "GHL transport not configured",
  "content.planning": "model gateway catalog not configured",
  "social.publishing": "owner approval + verified transport required",
  "youtube.analytics": "YouTube analytics transport not configured",
  "market.intelligence": "market data/model transport not configured",
  "backup.verification": "backup bundle path not configured",
  "skills.regression": "skill regression runner not configured",
  "webhooks.reconciliation": "provider webhook reconciliation not configured",
  "outbox.dispatch": "executed by scheduler outbox drain, not as a job",
  "nexus.due_missions": "mission dispatch owned by TS scheduler submit path",
};

export interface WorkflowExecutionStatus {
  workflowId: string;
  executable: boolean;
  blockedReason: string | null;
  requiresOwnerApproval: boolean;
}

export function workflowCatalogStatus(): WorkflowExecutionStatus[] {
  return NATIVE_WORKFLOW_CATALOG.map((w) => ({
    workflowId: w.workflowId,
    executable: EXECUTABLE_JOB_TYPES.has(w.workflowId),
    blockedReason: EXECUTABLE_JOB_TYPES.has(w.workflowId)
      ? null
      : (BLOCKED_REASONS[w.workflowId] ?? `no registered handler for ${w.workflowId} (owning engine ${w.owningEngine}); explicit blocked, not fake-executed`),
    requiresOwnerApproval: w.requiresOwnerApproval,
  }));
}

export function scheduleCatalogStatus(): WorkflowExecutionStatus[] {
  return CANONICAL_AUTONOMOUS_SCHEDULES.map((s) => ({
    workflowId: s.scheduleKey,
    executable: EXECUTABLE_JOB_TYPES.has(s.scheduleKey),
    blockedReason: EXECUTABLE_JOB_TYPES.has(s.scheduleKey)
      ? null
      : (BLOCKED_REASONS[s.scheduleKey] ?? `no registered handler for schedule ${s.scheduleKey}`),
    requiresOwnerApproval: false,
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
  approvedByOwner?: boolean;
}): Promise<{ enqueued: string[]; blocked: Array<{ scheduleKey: string; reason: string }>; due: string[] }> {
  const now = params.now ?? new Date();
  const due = dueSchedules(now);
  const occurrence = now.toISOString().slice(0, 16);
  const enqueued: string[] = [];
  const blocked: Array<{ scheduleKey: string; reason: string }> = [];
  for (const schedule of due.slice(0, 25)) {
    if (!EXECUTABLE_JOB_TYPES.has(schedule.scheduleKey)) {
      blocked.push({ scheduleKey: schedule.scheduleKey,
        reason: BLOCKED_REASONS[schedule.scheduleKey] ?? "no registered handler" });
      continue;
    }
    if (schedule.costClass === "prepaid_budgeted" && !params.approvedByOwner) {
      blocked.push({ scheduleKey: schedule.scheduleKey, reason: "prepaid_budgeted requires owner approval/budget" });
      continue;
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
  approvedByOwner?: boolean;
}): Promise<{ jobId: string; workflowId: string; status: "enqueued" }> {
  const definition = NATIVE_WORKFLOW_CATALOG.find((w) => w.workflowId === params.workflowId);
  const schedule = CANONICAL_AUTONOMOUS_SCHEDULES.find((s) => s.scheduleKey === params.workflowId);
  if (!definition && !schedule && !EXECUTABLE_JOB_TYPES.has(params.workflowId)) {
    throw new ValidationError(`Unknown workflow: ${params.workflowId}`);
  }
  if (!EXECUTABLE_JOB_TYPES.has(params.workflowId)) {
    throw new PolicyBlockedError(
      `Workflow ${params.workflowId} blocked: ${BLOCKED_REASONS[params.workflowId] ?? "no registered handler"}`,
      "TRANSPORT_UNCONFIGURED", 503);
  }
  if (definition?.requiresOwnerApproval && !params.approvedByOwner) {
    throw new PolicyBlockedError(`Workflow ${params.workflowId} requires owner approval`, "APPROVAL_REQUIRED", 403);
  }
  const job = await params.nexus.submitJob({
    workspaceId: params.workspaceId, jobType: params.workflowId,
    idempotencyKey: params.idempotencyKey, payload: params.payload ?? {},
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
