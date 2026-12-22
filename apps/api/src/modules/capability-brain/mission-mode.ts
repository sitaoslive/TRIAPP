/**
 * Layer 13 — Mission-mode data layer (sandbox).
 *
 * Owner states outcome + budget + deadline; approvals queue with one-tap
 * context; emergency stop + per-business pause (data layer over
 * control/emergency-controls.ts semantics — durable service remains the
 * live path); mission theatre feed events; verified-revenue cockpit
 * (verified USD 0; sandbox amounts are never counted); daily briefing
 * generator (did/earned/learned, honest); USD 500k/month scenario math
 * labeled planning scenario, never forecast or guarantee.
 */
import { ConflictError, ValidationError } from "../../errors/app-error.js";
import { DAILY_SPEND_CAP_CENTS } from "./planner.js";

export interface MissionModeMission {
  id: string; businessId: string; outcome: string;
  budgetCapCents: number; deadline: string;
  state: "active_sandbox" | "paused" | "stopped" | "completed_sandbox";
  createdAt: string;
}
export interface ApprovalItem {
  id: string; missionId: string; businessId: string;
  kind: "money" | "publish" | "outbound";
  summary: string; context: string; estimatedCostCents: number;
  state: "pending" | "approved" | "rejected";
  decidedBy: string | null; decidedAt: string | null;
}
export interface TheatreEvent {
  id: string; missionId: string; businessId: string;
  kind: string; summary: string; evidenceRef: string | null; at: string;
}

export class MissionMode {
  private seq = 0;
  private readonly missions = new Map<string, MissionModeMission>();
  private readonly approvals = new Map<string, ApprovalItem>();
  private readonly feed: TheatreEvent[] = [];
  private emergencyStop = false;
  private readonly pausedBusinesses = new Set<string>();
  private sandboxRevenueMinor = 0;

  private next(prefix: string): string { this.seq += 1; return `${prefix}_sandbox_${this.seq}`; }
  private req(v: string, f: string): string {
    const t = v?.trim(); if (!t) throw new ValidationError(`${f} is required`); return t;
  }

  public createMission(input: {
    businessId: string; outcome: string; budgetCapCents: number; deadline: string; now?: Date;
  }): MissionModeMission {
    if (this.emergencyStop) throw new ConflictError("emergency stop engaged; new missions refused");
    const businessId = this.req(input.businessId, "businessId");
    if (this.pausedBusinesses.has(businessId)) {
      throw new ConflictError(`business ${businessId} is paused; new missions refused`);
    }
    if (!Number.isInteger(input.budgetCapCents) || input.budgetCapCents < 0 ||
        input.budgetCapCents > DAILY_SPEND_CAP_CENTS) {
      throw new ValidationError(`budgetCapCents must be 0..${DAILY_SPEND_CAP_CENTS} (USD 5/day test policy)`);
    }
    const now = input.now ?? new Date();
    if (Number.isNaN(Date.parse(input.deadline)) || Date.parse(input.deadline) <= now.getTime()) {
      throw new ValidationError("deadline must be a future ISO date");
    }
    const mission: MissionModeMission = {
      id: this.next("mission"), businessId, outcome: this.req(input.outcome, "outcome"),
      budgetCapCents: input.budgetCapCents, deadline: new Date(input.deadline).toISOString(),
      state: "active_sandbox", createdAt: now.toISOString(),
    };
    this.missions.set(mission.id, mission);
    this.emit(mission, "mission_created", `Mission created: ${mission.outcome}`, null, now);
    return structuredClone(mission);
  }

  public requestApproval(input: {
    missionId: string; kind: ApprovalItem["kind"]; summary: string;
    context: string; estimatedCostCents: number; now?: Date;
  }): ApprovalItem {
    const mission = this.mustMission(input.missionId);
    if (mission.state !== "active_sandbox") throw new ConflictError(`mission is ${mission.state}; approvals refused`);
    if (!Number.isInteger(input.estimatedCostCents) || input.estimatedCostCents < 0) {
      throw new ValidationError("estimatedCostCents must be non-negative integer");
    }
    const item: ApprovalItem = {
      id: this.next("approval"), missionId: mission.id, businessId: mission.businessId,
      kind: input.kind, summary: this.req(input.summary, "summary"),
      context: this.req(input.context, "context (one-tap approvals need context)"),
      estimatedCostCents: input.estimatedCostCents, state: "pending",
      decidedBy: null, decidedAt: null,
    };
    this.approvals.set(item.id, item);
    this.emit(mission, "approval_requested", `${item.kind}: ${item.summary}`, item.id, input.now);
    return structuredClone(item);
  }

  /** One-tap decision; only the owner decides money/publish/outbound. */
  public decideApproval(approvalId: string, decision: "approved" | "rejected", decidedBy: string, now = new Date()): ApprovalItem {
    const item = this.approvals.get(approvalId);
    if (!item) throw new ValidationError(`approval ${approvalId} not found`);
    if (decidedBy.trim() !== "owner") {
      throw new ConflictError("only the owner may decide money/publish/outbound approvals");
    }
    if (item.state !== "pending") throw new ConflictError(`approval already ${item.state}`);
    item.state = decision; item.decidedBy = "owner"; item.decidedAt = now.toISOString();
    const mission = this.mustMission(item.missionId);
    this.emit(mission, `approval_${decision}`, `${item.kind}: ${item.summary}`, item.id, now);
    return structuredClone(item);
  }

  public pendingApprovals(businessId?: string): ApprovalItem[] {
    return [...this.approvals.values()]
      .filter((a) => a.state === "pending" && (businessId === undefined || a.businessId === businessId))
      .map((a) => structuredClone(a));
  }

  public setEmergencyStop(engaged: boolean, now = new Date()): { emergencyStop: boolean; missionsStopped: number } {
    this.emergencyStop = engaged;
    let stopped = 0;
    if (engaged) {
      for (const m of this.missions.values()) {
        if (m.state === "active_sandbox") {
          m.state = "stopped"; stopped += 1;
          this.emit(m, "emergency_stop", "Mission stopped by emergency stop", null, now);
        }
      }
    }
    return { emergencyStop: this.emergencyStop, missionsStopped: stopped };
  }

  public setBusinessPaused(businessId: string, paused: boolean, now = new Date()): { businessId: string; paused: boolean } {
    const id = this.req(businessId, "businessId");
    if (paused) {
      this.pausedBusinesses.add(id);
      for (const m of this.missions.values()) {
        if (m.businessId === id && m.state === "active_sandbox") {
          m.state = "paused";
          this.emit(m, "business_paused", `Business ${id} paused`, null, now);
        }
      }
    } else {
      this.pausedBusinesses.delete(id);
      for (const m of this.missions.values()) {
        if (m.businessId === id && m.state === "paused" && !this.emergencyStop) m.state = "active_sandbox";
      }
    }
    return { businessId: id, paused };
  }

  public recordTheatreEvent(missionId: string, kind: string, summary: string, evidenceRef: string | null, now = new Date()): TheatreEvent {
    const mission = this.mustMission(missionId);
    return this.emit(mission, this.req(kind, "kind"), this.req(summary, "summary"), evidenceRef, now);
  }

  public theatreFeed(businessId?: string): TheatreEvent[] {
    return this.feed
      .filter((e) => businessId === undefined || e.businessId === businessId)
      .map((e) => structuredClone(e));
  }

  /** Sandbox revenue is tracked separately and NEVER enters the cockpit. */
  public recordSandboxRevenue(amountMinor: number): void {
    if (!Number.isInteger(amountMinor) || amountMinor < 0) {
      throw new ValidationError("amountMinor must be non-negative integer");
    }
    this.sandboxRevenueMinor += amountMinor;
  }

  public revenueCockpit(): {
    verifiedRevenueMinor: number; verifiedRevenueUsd: string;
    sandboxRevenueMinorExcluded: number; note: string;
  } {
    return {
      verifiedRevenueMinor: 0, verifiedRevenueUsd: "USD 0",
      sandboxRevenueMinorExcluded: this.sandboxRevenueMinor,
      note: "verified money only; sandbox/simulated amounts are excluded by construction",
    };
  }

  public dailyBriefing(now = new Date()): {
    date: string; did: string[]; earned: string; learned: string[];
    pendingApprovals: number; productionState: "NO-GO";
  } {
    const day = now.toISOString().slice(0, 10);
    const todays = this.feed.filter((e) => e.at.startsWith(day));
    return {
      date: day,
      did: todays.length > 0 ? todays.map((e) => e.summary) : ["no sandbox mission activity recorded today"],
      earned: "USD 0 verified (sandbox amounts excluded)",
      learned: todays.some((e) => e.kind.includes("approval"))
        ? ["approval gates exercised in sandbox; no live evidence yet"]
        : ["no new live evidence; capabilities remain unverified live"],
      pendingApprovals: this.pendingApprovals().length,
      productionState: "NO-GO",
    };
  }

  private mustMission(id: string): MissionModeMission {
    const m = this.missions.get(id);
    if (!m) throw new ValidationError(`mission ${id} not found`);
    return m;
  }

  private emit(mission: MissionModeMission, kind: string, summary: string, evidenceRef: string | null, now = new Date()): TheatreEvent {
    const event: TheatreEvent = {
      id: this.next("event"), missionId: mission.id, businessId: mission.businessId,
      kind, summary, evidenceRef, at: now.toISOString(),
    };
    this.feed.push(event);
    return structuredClone(event);
  }
}

/**
 * USD 500k/month scenario math. Planning scenario ONLY: never a forecast,
 * never a guarantee. Unit counts are arithmetic at stated unit economics.
 */
export function scenario500k(): {
  label: "planning_scenario_never_forecast_or_guarantee";
  targetMonthlyUsd: number;
  levers: { lever: string; unitNetUsd: number; unitsPerMonth: number }[];
  constraints: string[];
} {
  const target = 500_000;
  const lever = (name: string, unitNetUsd: number) => ({
    lever: name, unitNetUsd, unitsPerMonth: Math.ceil(target / unitNetUsd),
  });
  return {
    label: "planning_scenario_never_forecast_or_guarantee",
    targetMonthlyUsd: target,
    levers: [
      lever("KDP coloring royalty", 3.15),
      lever("digital product net", 50),
      lever("agency/automation package", 1_000),
      lever("agency package premium", 10_000),
      lever("micro-SaaS subscription", 49),
    ],
    constraints: [
      "USD 5/day spend cap and approval gates stay until owner raises them with evidence",
      "each lever needs measured CAC, conversion, churn and margin; kill losers, scale winners",
      "current verified revenue is USD 0; this math proves nothing about demand",
    ],
  };
}
