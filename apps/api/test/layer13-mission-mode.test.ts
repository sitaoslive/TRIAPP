import { describe, expect, it } from "vitest";
import { MissionMode, scenario500k } from "../src/modules/capability-brain/mission-mode.js";

/** Layer 13 mission-mode data layer. Sandbox only; verified USD 0. */

const NOW = new Date("2026-12-22T15:00:00.000Z");
const DEADLINE = "2026-12-29T15:00:00.000Z";

describe("mission mode", () => {
  it("creates outcome+budget+deadline mission within USD 5/day policy", () => {
    const mm = new MissionMode();
    const m = mm.createMission({ businessId: "biz-a", outcome: "validate offer", budgetCapCents: 500, deadline: DEADLINE, now: NOW });
    expect(m.state).toBe("active_sandbox");
    expect(() => mm.createMission({ businessId: "biz-a", outcome: "x", budgetCapCents: 501, deadline: DEADLINE, now: NOW }))
      .toThrow(/USD 5\/day/);
    expect(() => mm.createMission({ businessId: "biz-a", outcome: "x", budgetCapCents: 0, deadline: "2026-12-01T00:00:00.000Z", now: NOW }))
      .toThrow(/future/);
  });

  it("approval queue: one-tap context, owner-only decisions", () => {
    const mm = new MissionMode();
    const m = mm.createMission({ businessId: "biz-a", outcome: "launch prep", budgetCapCents: 100, deadline: DEADLINE, now: NOW });
    const item = mm.requestApproval({
      missionId: m.id, kind: "publish", summary: "publish draft",
      context: "draft ref + QA evidence", estimatedCostCents: 0, now: NOW,
    });
    expect(mm.pendingApprovals("biz-a")).toHaveLength(1);
    expect(() => mm.decideApproval(item.id, "approved", "agent", NOW)).toThrow(/only the owner/);
    const decided = mm.decideApproval(item.id, "approved", "owner", NOW);
    expect(decided.state).toBe("approved");
    expect(mm.pendingApprovals()).toHaveLength(0);
    expect(() => mm.decideApproval(item.id, "rejected", "owner", NOW)).toThrow(/already approved/);
  });

  it("emergency stop halts missions and refuses new ones", () => {
    const mm = new MissionMode();
    mm.createMission({ businessId: "biz-a", outcome: "a", budgetCapCents: 0, deadline: DEADLINE, now: NOW });
    mm.createMission({ businessId: "biz-b", outcome: "b", budgetCapCents: 0, deadline: DEADLINE, now: NOW });
    const out = mm.setEmergencyStop(true, NOW);
    expect(out.missionsStopped).toBe(2);
    expect(() => mm.createMission({ businessId: "biz-a", outcome: "c", budgetCapCents: 0, deadline: DEADLINE, now: NOW }))
      .toThrow(/emergency stop/);
  });

  it("per-business pause isolates businesses", () => {
    const mm = new MissionMode();
    mm.createMission({ businessId: "biz-a", outcome: "a", budgetCapCents: 0, deadline: DEADLINE, now: NOW });
    mm.setBusinessPaused("biz-a", true, NOW);
    expect(() => mm.createMission({ businessId: "biz-a", outcome: "a2", budgetCapCents: 0, deadline: DEADLINE, now: NOW }))
      .toThrow(/paused/);
    const other = mm.createMission({ businessId: "biz-b", outcome: "b", budgetCapCents: 0, deadline: DEADLINE, now: NOW });
    expect(other.state).toBe("active_sandbox");
    expect(mm.theatreFeed("biz-b").every((e) => e.businessId === "biz-b")).toBe(true);
  });

  it("theatre feed records events with evidence refs", () => {
    const mm = new MissionMode();
    const m = mm.createMission({ businessId: "biz-a", outcome: "a", budgetCapCents: 0, deadline: DEADLINE, now: NOW });
    mm.recordTheatreEvent(m.id, "step_verified", "research readback verified", "mock-readback:apify", NOW);
    const feed = mm.theatreFeed("biz-a");
    expect(feed.map((e) => e.kind)).toContain("step_verified");
    expect(feed.find((e) => e.kind === "step_verified")?.evidenceRef).toBe("mock-readback:apify");
  });

  it("cockpit: sandbox revenue never counted; verified USD 0", () => {
    const mm = new MissionMode();
    mm.recordSandboxRevenue(500_000_00);
    const cockpit = mm.revenueCockpit();
    expect(cockpit.verifiedRevenueMinor).toBe(0);
    expect(cockpit.verifiedRevenueUsd).toBe("USD 0");
    expect(cockpit.sandboxRevenueMinorExcluded).toBe(500_000_00);
  });

  it("daily briefing is honest: did/earned/learned, NO-GO", () => {
    const mm = new MissionMode();
    mm.createMission({ businessId: "biz-a", outcome: "validate", budgetCapCents: 0, deadline: DEADLINE, now: NOW });
    const briefing = mm.dailyBriefing(NOW);
    expect(briefing.earned).toContain("USD 0 verified");
    expect(briefing.productionState).toBe("NO-GO");
    expect(briefing.did.length).toBeGreaterThan(0);
    expect(briefing.learned.join(" ")).toMatch(/unverified live|no live evidence/);
  });

  it("USD 500k scenario math labeled planning scenario, never forecast", () => {
    const s = scenario500k();
    expect(s.label).toBe("planning_scenario_never_forecast_or_guarantee");
    const byLever = Object.fromEntries(s.levers.map((l) => [l.lever, l.unitsPerMonth]));
    expect(byLever["digital product net"]).toBe(10_000);
    expect(byLever["agency/automation package"]).toBe(500);
    expect(byLever["KDP coloring royalty"]).toBe(158_731);
    expect(s.constraints.join(" ")).toContain("USD 0");
  });
});
