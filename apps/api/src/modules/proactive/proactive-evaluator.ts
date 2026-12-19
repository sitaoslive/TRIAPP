import type { DatabaseClient } from "../../db/types.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type ProactiveTriggerType =
  | "payment.verified"
  | "delivery.failed"
  | "mission.completed"
  | "budget.threshold"
  | "emergency_control.halted"
  | "opportunity.qualified";

export type ProactiveUrgency = "critical" | "high" | "normal" | "low";

export interface ProactiveDecision {
  eventId: string;
  workspaceId: string;
  triggerType: ProactiveTriggerType;
  urgency: ProactiveUrgency;
  action: "notify_now" | "defer_quiet_hours" | "deduplicated";
  summary: string;
}

/**
 * Prompt 03 Section 38: Event-Driven Proactive Intelligence Evaluator.
 * Evaluates urgency, enforces quiet hours (20:00–06:00 local hour) for non-critical
 * triggers, and deduplicates durably against `event_outbox` so restarts never duplicate alerts.
 */
export class ProactiveTriggerEvaluator {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly outbox: EventOutboxService;

  public constructor(
    db: DatabaseClient,
    workspaces: WorkspaceService,
    outbox: EventOutboxService,
  ) {
    this.db = db;
    this.workspaces = workspaces;
    this.outbox = outbox;
  }

  public async evaluate(params: {
    workspaceId: string;
    actorUserId: string;
    eventId: string;
    triggerType: ProactiveTriggerType;
    summary: string;
    localHour?: number;
    now?: Date;
  }): Promise<ProactiveDecision> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");

    const outboxEventId = `proactive.briefing:${params.eventId}`;
    const urgency = this.classifyUrgency(params.triggerType);

    const existing = await this.db.query<{ event_id: string }>(
      "SELECT event_id FROM event_outbox WHERE event_id = $1 AND workspace_id = $2",
      [outboxEventId, params.workspaceId],
    );
    if (existing.rows.length > 0) {
      return {
        eventId: params.eventId,
        workspaceId: params.workspaceId,
        triggerType: params.triggerType,
        urgency,
        action: "deduplicated",
        summary: params.summary,
      };
    }

    const hour = params.localHour ?? (params.now ?? new Date()).getUTCHours();
    const inQuietHours = hour >= 20 || hour < 6;
    const action: ProactiveDecision["action"] =
      inQuietHours && urgency !== "critical" ? "defer_quiet_hours" : "notify_now";

    await this.outbox.enqueue({
      eventId: outboxEventId,
      workspaceId: params.workspaceId,
      eventType:
        action === "notify_now" ? "proactive.notification.queued" : "proactive.notification.deferred",
      payload: {
        sourceEventId: params.eventId,
        triggerType: params.triggerType,
        urgency,
        action,
        summary: params.summary,
      },
      ...(params.now !== undefined ? { now: params.now } : {}),
    });

    return {
      eventId: params.eventId,
      workspaceId: params.workspaceId,
      triggerType: params.triggerType,
      urgency,
      action,
      summary: params.summary,
    };
  }

  private classifyUrgency(triggerType: ProactiveTriggerType): ProactiveUrgency {
    switch (triggerType) {
      case "emergency_control.halted":
      case "delivery.failed":
        return "critical";
      case "payment.verified":
      case "budget.threshold":
        return "high";
      case "mission.completed":
        return "normal";
      case "opportunity.qualified":
        return "low";
    }
  }
}
