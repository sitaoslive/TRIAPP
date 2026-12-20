import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApiApplication } from "../app.js";
import { loadConfig } from "../config/env.js";
import { PostgresDatabaseClient, UnconfiguredDatabaseClient } from "../db/postgres.js";
import type { DatabaseClient } from "../db/types.js";
import { createLogger, type Logger } from "../logging/logger.js";
import type { EmergencyControlsService } from "../modules/control/emergency-controls.js";
import type { EventOutboxService } from "../modules/events/outbox-service.js";
import type { FinancialGovernor } from "../modules/financial/financial-governor.js";
import type { NexusOrchestrator } from "../modules/nexus/nexus-orchestrator.js";
import type { UniversalPlatformOpsService } from "../modules/platform/universal-platform-ops.js";
import type { SkillFactoryEngine } from "../modules/skills/skill-factory.js";
import type { WealthAndExpansionService } from "../modules/wealth/wealth-expansion-service.js";
import { NexusWorkerRuntime, buildNexusHandlers } from "../modules/nexus/worker-runtime.js";
import { enqueueDueSchedules } from "../modules/workflows/workflow-executor.js";
import { randomUUID } from "node:crypto";

export interface CronDispatchSummary {
  workspacesScanned: number;
  totalDueFound: number;
  totalExecuted: number;
  recoveredReservations: number;
  releasedReservationCents: number;
  recoveredStaleLeases: number;
  autopilotFulfillmentRecoveriesQueued: number;
  autopilotInboxTriagesQueued: number;
  autopilotIncidentsEscalated: number;
  autopilotSkillCandidatesDetected: number;
  autopilotHalted: boolean;
  outboxDrained: { processed: number; published: number; failed: number; deadLettered: number } | { blocked: string };
  nexusJobsProcessed: number;
  schedulesEnqueued: number;
  schedulesBlocked: number;
  workerInvoker: { status: string; detail?: string };
  correlationId: string;
  wealthSnapshots: Array<{
    workspaceId: string;
    operatingStage: string;
    verifiedNetProfitCents: number;
    nextMilestone: string;
  }>;
  errors: Array<{ workspaceId: string; message: string }>;
  dispatchedAtUtc: string;
}

/**
 * Render Native Cloud OS (Section 16) + Part III Autonomous Revenue Autopilot (Sections 44, 46, 63, 64):
 * Single canonical Render Cron Job that:
 * 1. Recovers expired prepaid budget reservations & stale crashed NEXUS worker leases.
 * 2. Executes due workspace skill schedules once per occurrence.
 * 3. Runs idempotent autonomous sales/fulfillment recovery (paid orders missing delivery
 *    manifests & urgent unread inbox conversations) respecting EmergencyControlsService.
 * 4. Emits live verified Wealth Center pulse per workspace with $0 LLM spend.
 */
export async function runCentralScheduleDispatcher(deps: {
  db: DatabaseClient;
  skillFactory: SkillFactoryEngine;
  financial?: FinancialGovernor;
  nexus?: NexusOrchestrator;
  emergency?: EmergencyControlsService;
  wealthExpansion?: WealthAndExpansionService;
  platformOps?: UniversalPlatformOpsService;
  outbox?: EventOutboxService;
  outboxSink?: (event: never) => Promise<void>;
  workerUrl?: string;
  workerSecret?: string;
  fetchImpl?: typeof fetch;
  maxWorkspaces?: number;
  logger: Logger;
  now?: Date;
}): Promise<CronDispatchSummary> {
  const correlationId = randomUUID();
  const nowDate = deps.now ?? new Date();
  const recovered = deps.financial
    ? await deps.financial.recoverExpiredReservations(900, nowDate)
    : { recoveredCount: 0, releasedCents: 0 };
  const recoveredLeases = deps.nexus
    ? await deps.nexus.recoverStaleLeases(nowDate)
    : { recoveredCount: 0, jobIds: [] };

  const autopilotHalted = deps.emergency
    ? await deps.emergency.isHalted("global_autonomous_missions", "global")
    : false;

  const wsRes = await deps.db.query<{ id: string; owner_user_id: string }>(
    `SELECT w.id, COALESCE(wm.user_id, 'system-scheduler') AS owner_user_id
     FROM workspaces w
     LEFT JOIN workspace_memberships wm
       ON wm.workspace_id = w.id AND wm.role = 'owner'
     ORDER BY w.created_at ASC
     LIMIT $1`,
    [Math.max(1, Math.min(100, Math.floor(deps.maxWorkspaces ?? 25)))],
  );

  let totalDueFound = 0;
  let totalExecuted = 0;
  let autopilotFulfillmentRecoveriesQueued = 0;
  let autopilotInboxTriagesQueued = 0;
  let autopilotIncidentsEscalated = 0;
  let autopilotSkillCandidatesDetected = 0;
  const wealthSnapshots: CronDispatchSummary["wealthSnapshots"] = [];
  const errors: Array<{ workspaceId: string; message: string }> = [];
  let nexusJobsProcessed = 0;
  let schedulesEnqueued = 0;
  let schedulesBlocked = 0;
  const outboxTotals = { processed: 0, published: 0, failed: 0, deadLettered: 0 };
  let outboxBlocked: string | null = deps.outbox && deps.outboxSink ? null : "outbox sink not configured; drain fail-closed";
  const nexusRuntime = deps.nexus
    ? new NexusWorkerRuntime({ nexus: deps.nexus, handlers: buildNexusHandlers(deps.db), logger: deps.logger })
    : null;

  for (const row of wsRes.rows) {
    try {
      const outcome = await deps.skillFactory.runDueSchedules({
        workspaceId: row.id,
        actorUserId: row.owner_user_id,
        now: nowDate,
      });
      totalDueFound += outcome.dueFound;
      totalExecuted += outcome.executed;

      // Autonomous Sales & Fulfillment Recovery (Part III Section 46) — idempotent, $0 cost, halt-safe
      if (deps.nexus && !autopilotHalted) {
        const undeliveredOrders = await deps.db.query<{ id: string; customer_ref: string }>(
          `SELECT o.id, o.customer_ref
           FROM orders o
           LEFT JOIN delivery_records d ON d.order_id = o.id AND d.workspace_id = o.workspace_id
           WHERE o.workspace_id = $1 AND o.status IN ('payment_verified', 'paid') AND d.id IS NULL
           LIMIT 25`,
          [row.id],
        );
        for (const ord of undeliveredOrders.rows) {
          const idempKey = `autopilot:fulfillment:${ord.id}`;
          const existingJob = await deps.db.query<{ id: string }>(
            `SELECT id FROM nexus_jobs WHERE workspace_id = $1 AND idempotency_key = $2`,
            [row.id, idempKey],
          );
          if (existingJob.rows.length === 0) {
            await deps.nexus.submitJob({
              workspaceId: row.id,
              jobType: "commerce.fulfillment_recovery",
              idempotencyKey: idempKey,
              payload: { orderId: ord.id, customerRef: ord.customer_ref, source: "render_autopilot" },
              estimatedCostCents: 0,
            });
            autopilotFulfillmentRecoveriesQueued += 1;
          }
        }

        const urgentInbox = await deps.db.query<{ id: string; intent: string; urgency: string }>(
          `SELECT id, intent, urgency
           FROM customer_conversations
           WHERE workspace_id = $1 AND unread = TRUE AND urgency IN ('high', 'critical')
           LIMIT 25`,
          [row.id],
        );
        for (const conv of urgentInbox.rows) {
          const idempKey = `autopilot:inbox:${conv.id}`;
          const existingJob = await deps.db.query<{ id: string }>(
            `SELECT id FROM nexus_jobs WHERE workspace_id = $1 AND idempotency_key = $2`,
            [row.id, idempKey],
          );
          if (existingJob.rows.length === 0) {
            await deps.nexus.submitJob({
              workspaceId: row.id,
              jobType: "inbox.urgent_triage",
              idempotencyKey: idempKey,
              payload: {
                conversationId: conv.id,
                intent: conv.intent,
                urgency: conv.urgency,
                source: "render_autopilot",
              },
              estimatedCostCents: 0,
            });
            autopilotInboxTriagesQueued += 1;
          }
        }
      }

      if (deps.platformOps && deps.nexus && !autopilotHalted) {
        // Closed-Loop Self-Healing: correlate recurring incidents -> Software Factory 2.0 + SENTINEL audit
        const incReport = await deps.platformOps.correlateIncidents({
          workspaceId: row.id,
          actorUserId: row.owner_user_id,
        });
        for (const inc of incReport.confirmedIncidents) {
          if (!inc.escalateToSoftwareFactory) continue;
          const idempKey = `autopilot:incident:${inc.fingerprint}`;
          const existingJob = await deps.db.query<{ id: string }>(
            `SELECT id FROM nexus_jobs WHERE workspace_id = $1 AND idempotency_key = $2`,
            [row.id, idempKey],
          );
          if (existingJob.rows.length === 0) {
            await deps.platformOps.ingestUntrustedSoftwareSignal({
              workspaceId: row.id,
              actorUserId: row.owner_user_id,
              source: "trace_anomaly",
              affectedService: inc.capabilityId,
              summary: inc.confirmedCause,
              severity: inc.occurrences >= 5 ? "critical" : "high",
            });
            await deps.nexus.submitJob({
              workspaceId: row.id,
              jobType: "sentinel.integrity_audit",
              idempotencyKey: idempKey,
              payload: {
                targetRef: `incident:${inc.fingerprint}:${inc.capabilityId}`,
                occurrences: inc.occurrences,
                source: "render_autopilot",
              },
              estimatedCostCents: 0,
            });
            autopilotIncidentsEscalated += 1;
          }
        }

        // Closed-Loop Skill Discovery: surface repeated successful execution patterns (>= 3 runs)
        const traceIntel = await deps.platformOps.analyzeExecutionTraces({
          workspaceId: row.id,
          actorUserId: row.owner_user_id,
        });
        for (const cand of traceIntel.skillFoundryCandidates) {
          autopilotSkillCandidatesDetected += 1;
          if (deps.outbox) {
            await deps.outbox.enqueue({
              workspaceId: row.id,
              eventType: "skill.discovery.candidate_detected",
              payload: {
                capabilityId: cand.capabilityId,
                completedCount: cand.completedCount,
                recommendedAction: cand.recommendedAction,
              },
            });
          }
        }
      }

      if (deps.wealthExpansion) {
        const review = await deps.wealthExpansion.generateWeeklyExecutiveReview({
          workspaceId: row.id,
          actorUserId: row.owner_user_id,
        });
        wealthSnapshots.push({
          workspaceId: row.id,
          operatingStage: review.operatingStage,
          verifiedNetProfitCents: review.verifiedNetProfitCents,
          nextMilestone: review.nextMilestone,
        });
      }
      if (deps.nexus && !autopilotHalted) {
        const schedules = await enqueueDueSchedules({ nexus: deps.nexus, workspaceId: row.id, now: nowDate });
        schedulesEnqueued += schedules.enqueued.length;
        schedulesBlocked += schedules.blocked.length;
      }
      if (nexusRuntime && !autopilotHalted) {
        const outcomes = await nexusRuntime.processBatch({
          workspaceId: row.id, workerId: "render-cron-dispatcher", maxJobs: 10,
          now: nowDate, correlationId,
        });
        nexusJobsProcessed += outcomes.filter((o) => o.outcome !== "idle").length;
      }
      if (deps.outbox && deps.outboxSink) {
        const drained = await deps.outbox.drain({
          sink: deps.outboxSink as never, limit: 25, workspaceId: row.id,
          now: nowDate, correlationId,
        });
        outboxTotals.processed += drained.processed;
        outboxTotals.published += drained.published;
        outboxTotals.failed += drained.failed;
        outboxTotals.deadLettered += drained.deadLettered;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ workspaceId: row.id, message });
      deps.logger.error("Schedule dispatch failed for workspace", {
        workspaceId: row.id,
        message,
      });
    }
  }

  let workerInvoker: CronDispatchSummary["workerInvoker"] = { status: "blocked_not_configured" };
  if (deps.workerUrl && deps.workerSecret) {
    try {
      const fetchImpl = deps.fetchImpl ?? fetch;
      const base = deps.workerUrl.replace(/\/+$/, "");
      const headers = { "Content-Type": "application/json",
        "X-Internal-Worker-Secret": deps.workerSecret, "X-Correlation-Id": correlationId };
      let invoked = 0;
      for (const row of wsRes.rows.slice(0, 25)) {
        const tick = await fetchImpl(`${base}/v1/nexus/tick`, {
          method: "POST", headers, body: JSON.stringify({ workspace_id: row.id }),
          signal: AbortSignal.timeout(15000),
        });
        if (!tick.ok) throw new Error(`worker tick HTTP ${tick.status}`);
        const drain = await fetchImpl(`${base}/v1/outbox/drain`, {
          method: "POST", headers, body: JSON.stringify({ workspace_id: row.id, limit: 25 }),
          signal: AbortSignal.timeout(15000),
        });
        if (!drain.ok && drain.status !== 503) throw new Error(`worker drain HTTP ${drain.status}`);
        invoked += 1;
      }
      workerInvoker = { status: "invoked", detail: `${invoked} workspace(s)` };
    } catch (error) {
      workerInvoker = { status: "failed", detail: error instanceof Error ? error.message : String(error) };
      deps.logger.error("Python worker invoker failed", { correlationId, workerInvoker });
    }
  }
  deps.logger.info("cron_dispatch_completed", { correlationId,
    workspacesScanned: wsRes.rows.length, nexusJobsProcessed, schedulesEnqueued,
    schedulesBlocked, outboxTotals, outboxBlocked, workerInvoker });

  return {
    outboxDrained: outboxBlocked ? { blocked: outboxBlocked } : outboxTotals,
    nexusJobsProcessed, schedulesEnqueued, schedulesBlocked, workerInvoker, correlationId,
    workspacesScanned: wsRes.rows.length,
    totalDueFound,
    totalExecuted,
    recoveredReservations: recovered.recoveredCount,
    releasedReservationCents: recovered.releasedCents,
    recoveredStaleLeases: recoveredLeases.recoveredCount,
    autopilotFulfillmentRecoveriesQueued,
    autopilotInboxTriagesQueued,
    autopilotIncidentsEscalated,
    autopilotSkillCandidatesDetected,
    autopilotHalted,
    wealthSnapshots,
    errors,
    dispatchedAtUtc: nowDate.toISOString(),
  };
}

async function runCli(): Promise<void> {
  const config = loadConfig(process.env);
  const logger = createLogger(config.LOG_LEVEL);
  const db =
    config.DATABASE_URL !== undefined
      ? new PostgresDatabaseClient({
          connectionString: config.DATABASE_URL,
          schema: config.DATABASE_SCHEMA,
          maxConnections: 2,
          connectionTimeoutMs: config.DATABASE_CONNECT_TIMEOUT_MS,
          healthTimeoutMs: config.DATABASE_HEALTH_TIMEOUT_MS,
        })
      : new UnconfiguredDatabaseClient();

  try {
    const app = buildApiApplication({ config, db, logger });
    const summary = await runCentralScheduleDispatcher({
      db,
      skillFactory: app.services.skillFactory,
      financial: app.services.financial,
      nexus: app.services.nexus,
      emergency: app.services.emergency,
      wealthExpansion: app.services.wealthExpansion,
      platformOps: app.services.platformOps,
      outbox: app.services.outbox,
      outboxSink: app.services.outboxSink as never,
      ...(app.services.workerInvokerConfig.workerUrl
        ? { workerUrl: app.services.workerInvokerConfig.workerUrl } : {}),
      ...(config.INTERNAL_WORKER_SECRET ? { workerSecret: config.INTERNAL_WORKER_SECRET } : {}),
      logger,
    });
    logger.info("Render central schedule dispatcher completed", { summary });
  } finally {
    await db.close();
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  void runCli()
    .then(() => process.exit(0))
    .catch((error: unknown) => {
      const logger = createLogger("error");
      logger.error("Render central schedule dispatcher failed", { error });
      process.exit(1);
    });
}
