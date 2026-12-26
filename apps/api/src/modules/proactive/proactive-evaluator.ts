import { createHash } from "node:crypto";
import { ValidationError } from "../../errors/app-error.js";
import type { DatabaseClient } from "../../db/types.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type ProactiveTriggerType =
  | "payment.verified"
  | "delivery.failed"
  | "mission.completed"
  | "budget.threshold"
  | "emergency_control.halted"
  | "opportunity.qualified"
  | "nexus.job.completed"
  | "nexus.job.dead_letter";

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

    return this.record(params);
  }

  /** Called only by the internal outbox consumer, never with arbitrary HTTP event claims. */
  public async observeTrustedEvent(event: {
    workspaceId: string; eventId: string; eventType: string;
  }, now = new Date()): Promise<ProactiveDecision | null> {
    const summaries = {
      "payment.verified": "A payment verification event was recorded.",
      "nexus.job.completed": "A NEXUS job completed. Review its execution evidence.",
      "nexus.job.dead_letter": "A NEXUS job exhausted recovery attempts. Review the failed job.",
    } as const;
    if (!Object.hasOwn(summaries, event.eventType)) return null;
    const triggerType = event.eventType as keyof typeof summaries;
    return this.record({ workspaceId: event.workspaceId, eventId: event.eventId,
      triggerType, summary: summaries[triggerType], now, trustedOutbox: true });
  }

  private async record(params: {
    workspaceId: string; eventId: string; triggerType: ProactiveTriggerType;
    summary: string; localHour?: number; now?: Date; trustedOutbox?: boolean;
  }): Promise<ProactiveDecision> {
    if (!params.eventId.trim() || !params.summary.trim()) {
      throw new ValidationError("Proactive event ID and summary are required");
    }
    const hour = params.localHour ?? (params.now ?? new Date()).getUTCHours();
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
      throw new ValidationError("Proactive local hour must be an integer from 0 to 23");
    }
    // Event IDs are global in the outbox; hash the workspace and source together.
    const outboxEventId = "proactive.briefing:" + createHash("sha256")
      .update(JSON.stringify([params.workspaceId, params.eventId, params.trustedOutbox === true])).digest("hex");
    const urgency = this.classifyUrgency(params.triggerType);

    const existing = await this.db.query<{ event_id: string }>(
      "SELECT event_id FROM event_outbox WHERE (event_id = $1 OR event_id = $3) AND workspace_id = $2",
      [outboxEventId, params.workspaceId, params.trustedOutbox ? outboxEventId : `proactive.briefing:${params.eventId}`],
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

    const inQuietHours = hour >= 20 || hour < 6;
    const action: ProactiveDecision["action"] =
      inQuietHours && urgency !== "critical" ? "defer_quiet_hours" : "notify_now";

    const queued = await this.outbox.enqueue({
      eventId: outboxEventId,
      workspaceId: params.workspaceId,
      eventType:
        action === "notify_now" ? "proactive.notification.queued" : "proactive.notification.deferred",
      payload: {
        sourceEventId: params.eventId,
        origin: params.trustedOutbox ? "trusted_outbox" : "operator_evaluation",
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
      action: queued.deduplicated ? "deduplicated" : action,
      summary: params.summary,
    };
  }

  private classifyUrgency(triggerType: ProactiveTriggerType): ProactiveUrgency {
    switch (triggerType) {
      case "emergency_control.halted":
      case "nexus.job.dead_letter":
      case "delivery.failed":
        return "critical";
      case "payment.verified":
      case "budget.threshold":
        return "high";
      case "nexus.job.completed":
      case "mission.completed":
        return "normal";
      case "opportunity.qualified":
        return "low";
    }
  }
}
