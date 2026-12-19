import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApiApplication } from "../app.js";
import { loadConfig } from "../config/env.js";
import { PostgresDatabaseClient, UnconfiguredDatabaseClient } from "../db/postgres.js";
import type { DatabaseClient } from "../db/types.js";
import { createLogger, type Logger } from "../logging/logger.js";
import type { FinancialGovernor } from "../modules/financial/financial-governor.js";
import type { NexusOrchestrator } from "../modules/nexus/nexus-orchestrator.js";
import type { SkillFactoryEngine } from "../modules/skills/skill-factory.js";

export interface CronDispatchSummary {
  workspacesScanned: number;
  totalDueFound: number;
  totalExecuted: number;
  recoveredReservations: number;
  releasedReservationCents: number;
  recoveredStaleLeases: number;
  errors: Array<{ workspaceId: string; message: string }>;
  dispatchedAtUtc: string;
}

/**
 * Render Native Cloud OS (Section 16): Central Scheduler Dispatcher.
 * Replaces all legacy external cron bridges. Runs as a single Render Cron Job,
 * recovers expired budget reservations and stale NEXUS worker leases, scans
 * active workspaces, invokes SkillFactoryEngine.runDueSchedules once per
 * due occurrence, respects emergency pauses and maxExecutions, and exits cleanly.
 */
export async function runCentralScheduleDispatcher(deps: {
  db: DatabaseClient;
  skillFactory: SkillFactoryEngine;
  financial?: FinancialGovernor;
  nexus?: NexusOrchestrator;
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
  const wsRes = await deps.db.query<{ id: string; owner_user_id: string }>(
    `SELECT w.id, COALESCE(wm.user_id, 'system-scheduler') AS owner_user_id
     FROM workspaces w
     LEFT JOIN workspace_memberships wm
       ON wm.workspace_id = w.id AND wm.role = 'owner'`,
  );

  let totalDueFound = 0;
  let totalExecuted = 0;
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
