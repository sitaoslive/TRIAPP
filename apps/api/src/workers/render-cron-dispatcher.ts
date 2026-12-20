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
import type { ProductRevenueIntelligence } from "../modules/revenue/product-revenue-intelligence.js";
import type { WealthAndExpansionService } from "../modules/wealth/wealth-expansion-service.js";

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
  productRevenueReviewsRecorded: number;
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
  productRevenue?: ProductRevenueIntelligence;
  platformOps?: UniversalPlatformOpsService;
  outbox?: EventOutboxService;
  logger: Logger;
  now?: Date;
}): Promise<CronDispatchSummary> {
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
       ON wm.workspace_id = w.id AND wm.role = 'owner'`,
  );

  let totalDueFound = 0;
  let productRevenueReviewsRecorded = 0;
  let totalExecuted = 0;
  let autopilotFulfillmentRecoveriesQueued = 0;
  let autopilotInboxTriagesQueued = 0;
  let autopilotIncidentsEscalated = 0;
  let autopilotSkillCandidatesDetected = 0;
  const wealthSnapshots: CronDispatchSummary["wealthSnapshots"] = [];
  const errors: Array<{ workspaceId: string; message: string }> = [];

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

      if (deps.productRevenue && !autopilotHalted) {
        const review = await deps.productRevenue.captureOptimizationReview(row.id, row.owner_user_id);
        productRevenueReviewsRecorded += review.newEvidenceRecords;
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
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ workspaceId: row.id, message });
      deps.logger.error("Schedule dispatch failed for workspace", {
        workspaceId: row.id,
        message,
      });
    }
  }

  return {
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
    productRevenueReviewsRecorded,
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
      productRevenue: app.services.productRevenue,
      platformOps: app.services.platformOps,
      outbox: app.services.outbox,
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
