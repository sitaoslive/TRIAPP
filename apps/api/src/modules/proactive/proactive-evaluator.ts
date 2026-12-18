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
 * triggers, deduplicates events, and queues notifications via the transactional outbox.
 */
export class ProactiveTriggerEvaluator {
  private readonly workspaces: WorkspaceService;
  private readonly outbox: EventOutboxService;
  private readonly seenKeys = new Set<string>();

  public constructor(workspaces: WorkspaceService, outbox: EventOutboxService) {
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

    const dedupeKey = `${params.workspaceId}:${params.eventId}`;
    const urgency = this.classifyUrgency(params.triggerType);
    if (this.seenKeys.has(dedupeKey)) {
      return {
        eventId: params.eventId,
        workspaceId: params.workspaceId,
        triggerType: params.triggerType,
        urgency,
        action: "deduplicated",
        summary: params.summary,
      };
    }
    this.seenKeys.add(dedupeKey);

    const hour = params.localHour ?? (params.now ?? new Date()).getUTCHours();
    const inQuietHours = hour >= 20 || hour < 6;
    const action: ProactiveDecision["action"] =
      inQuietHours && urgency !== "critical" ? "defer_quiet_hours" : "notify_now";

    await this.outbox.enqueue({
      eventId: `proactive.briefing:${params.eventId}`,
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
