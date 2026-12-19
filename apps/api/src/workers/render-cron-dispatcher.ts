import type { DatabaseClient } from "../db/types.js";
import type { Logger } from "../logging/logger.js";
import type { SkillFactoryEngine } from "../modules/skills/skill-factory.js";

export interface CronDispatchSummary {
  workspacesScanned: number;
  totalDueFound: number;
  totalExecuted: number;
  errors: Array<{ workspaceId: string; message: string }>;
  dispatchedAtUtc: string;
}

/**
 * Render Native Cloud OS (Section 16): Central Scheduler Dispatcher.
 * Replaces all legacy external cron bridges. Runs as a single Render Cron Job,
 * scans active workspaces, invokes SkillFactoryEngine.runDueSchedules once per
 * due occurrence, respects emergency pauses and maxExecutions, and exits cleanly.
 */
export async function runCentralScheduleDispatcher(deps: {
  db: DatabaseClient;
  skillFactory: SkillFactoryEngine;
  logger: Logger;
  now?: Date;
}): Promise<CronDispatchSummary> {
  const nowDate = deps.now ?? new Date();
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
    errors,
    dispatchedAtUtc: nowDate.toISOString(),
  };
}
