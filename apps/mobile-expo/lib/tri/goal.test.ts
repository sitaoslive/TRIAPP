import { describe, expect, test } from "bun:test";

import { groupApprovals, overDailyCap } from "./approvals";
import { goalPath } from "./goal";
import { watch } from "./proactive";
import { dayOf, EMPTY_STORE, parseSnapshots, rollSnapshots, type Snapshot, whatMoved } from "./snapshot";

const m = (id: string, target: number, current: number, extra: Partial<{ achieved: boolean; aspirationalOnly: boolean; next: string }> = {}) => ({
  id, label: id, targetMonthlyProfitCents: target, currentVerifiedProfitCents: current, remainingGapCents: Math.max(0, target - current),
  achieved: extra.achieved ?? false, aspirationalOnly: extra.aspirationalOnly ?? false, nextRecommendedAction: extra.next ?? "",
});
const ladder = [m("m9", 50_000_000, 250_000, { aspirationalOnly: true }), m("m1", 1, 250_000, { achieved: true }), m("m2", 100_000, 250_000, { achieved: true }), m("m3", 500_000, 250_000, { next: "Sell more of the verified offer" })];

describe("path to the goal", () => {
  test("the next milestone is the lowest one not reached, and progress is measured on the server's own USD 500,000 milestone", () => {
    const path = goalPath({ milestones: ladder, readiness: {}, gate: { approvedForProduction: true, blockingReasons: [] } });
    expect(path.next?.id).toBe("m3");
    expect(path.next?.remainingGapCents).toBe(250_000);
    expect(path.reached).toBe(2);
    expect(path.goal).toEqual({ profitCents: 250_000, targetCents: 50_000_000, share: 0.005 });
    expect(path.missing).toEqual([]);
  });
  test("with no milestones from the server there is no progress figure, and the missing reading is named", () => {
    const path = goalPath({ milestones: null, readiness: null, gate: null });
    expect(path.goal).toBeNull();
    expect(path.next).toBeNull();
    expect(path.blocker).toBeNull();
    expect(path.missing).toEqual(["Milestones", "Readiness", "Release gate"]);
  });
  test("a ladder without a USD 500,000 milestone gives no goal progress rather than a guess", () => {
    expect(goalPath({ milestones: [m("m1", 1, 0)], readiness: {}, gate: null }).goal).toBeNull();
  });
  test("a loss never shows as negative progress", () => {
    expect(goalPath({ milestones: [m("m9", 50_000_000, -400)], readiness: {}, gate: null }).goal?.share).toBe(0);
  });
  test("one blocker is named: a blocked area, then the release gate's reason, then an unverified area, then the next action", () => {
    const gate = { approvedForProduction: false, blockingReasons: ["2 journeys failed", "other"] };
    expect(goalPath({ milestones: ladder, readiness: { productReadiness: "UNVERIFIED", paymentReadiness: "BLOCKED" }, gate }).blocker).toMatchObject({ params: { area: "payment" }, raw: false, route: "/wealth" });
    expect(goalPath({ milestones: ladder, readiness: { productReadiness: "UNVERIFIED" }, gate }).blocker).toMatchObject({ title: "2 journeys failed", raw: true, route: "/release" });
    expect(goalPath({ milestones: ladder, readiness: { customerSupportReadiness: "UNVERIFIED" }, gate: { approvedForProduction: true, blockingReasons: [] } }).blocker).toMatchObject({ params: { area: "customer support" } });
    expect(goalPath({ milestones: ladder, readiness: { productReadiness: "VERIFIED" }, gate: null }).blocker).toMatchObject({ title: "Sell more of the verified offer", raw: true });
  });
});

const snap = (day: string, over: Partial<Snapshot> = {}): Snapshot => ({
  day, takenAt: 1, collectedCents: 0, netProfitCents: 0, pendingApprovals: 0, milestones: { m1: { label: "First sale", achieved: false } },
  readiness: { paymentReadiness: "UNVERIFIED" }, releaseApproved: false, marketplaces: { etsy: { name: "Etsy", connected: true } },
  failingPackages: [], failedJourneys: 0, liveTrading: false, ...over,
});

describe("what moved since the last day", () => {
  test("identical days report nothing, and a missing day reports nothing", () => {
    expect(whatMoved(snap("2026-12-21"), snap("2026-12-22"))).toEqual([]);
    expect(whatMoved(null, snap("2026-12-22"))).toEqual([]);
  });
  test("each kind of change is reported with its direction", () => {
    const changes = whatMoved(snap("2026-12-21"), snap("2026-12-22", {
      collectedCents: 4900, milestones: { m1: { label: "First sale", achieved: true } }, readiness: { paymentReadiness: "BLOCKED" },
      marketplaces: { etsy: { name: "Etsy", connected: false } }, failingPackages: ["p1"], pendingApprovals: 2,
    }));
    const by = Object.fromEntries(changes.map((c) => [c.kind, c]));
    expect(by.revenue).toMatchObject({ tone: "good", params: { cents: 4900 } });
    expect(by.milestone_reached).toMatchObject({ tone: "good", params: { label: "First sale" } });
    expect(by.readiness).toMatchObject({ tone: "bad", params: { area: "payment", from: "unverified", to: "blocked" } });
    expect(by.marketplace_disconnected).toMatchObject({ tone: "bad", params: { name: "Etsy" } });
    expect(by.packages_failing).toMatchObject({ tone: "bad" });
    expect(by.decisions).toMatchObject({ tone: "neutral", params: { from: 0, to: 2 } });
    expect(changes).toHaveLength(6);
  });
  test("a reading that did not arrive on either day is never compared", () => {
    expect(whatMoved(snap("2026-12-21", { collectedCents: null, marketplaces: null }), snap("2026-12-22", { collectedCents: 900, readiness: null }))).toEqual([]);
  });
  test("a marketplace that was never connected is not reported as disconnected", () => {
    const off = { etsy: { name: "Etsy", connected: false } };
    expect(whatMoved(snap("2026-12-21", { marketplaces: off }), snap("2026-12-22", { marketplaces: off }))).toEqual([]);
  });
});

describe("keeping a day's readings", () => {
  test("the same day replaces today's copy but keeps a reading the fresh check did not get", () => {
    const first = rollSnapshots(EMPTY_STORE, snap("2026-12-22", { collectedCents: 500 }));
    const again = rollSnapshots(first, snap("2026-12-22", { collectedCents: null, pendingApprovals: 3 }));
    expect(again.previous).toBeNull();
    expect(again.today).toMatchObject({ collectedCents: 500, pendingApprovals: 3 });
  });
  test("a new day moves today's copy to the day compared against, and a clock set back changes nothing", () => {
    const one = rollSnapshots(EMPTY_STORE, snap("2026-12-21"));
    const two = rollSnapshots(one, snap("2026-12-22", { pendingApprovals: 1 }));
    expect(two.previous?.day).toBe("2026-12-21");
    expect(two.today?.day).toBe("2026-12-22");
    expect(rollSnapshots(two, snap("2026-12-20"))).toBe(two);
  });
  test("a damaged saved copy starts empty, and a good one survives a round trip", () => {
    expect(parseSnapshots("{not json")).toEqual(EMPTY_STORE);
    expect(parseSnapshots(JSON.stringify({ today: { day: "yesterday" } }))).toEqual(EMPTY_STORE);
    const store = { today: snap("2026-12-22"), previous: snap("2026-12-21") };
    expect(parseSnapshots(JSON.stringify(store))).toEqual(store);
  });
  test("the day is the phone's calendar day", () => {
    expect(dayOf(new Date(2026, 11, 22, 23, 59).getTime())).toBe("2026-12-22");
    expect(dayOf(new Date(2026, 0, 3, 0, 1).getTime())).toBe("2026-01-03");
  });
});

const quiet = { nowMs: 0, reachable: true, approvals: [], alerts: [], control: null, held: 0, uncertain: 0 };

describe("what the wider watch raises", () => {
  test("a marketplace disconnecting and a milestone reached are raised; revenue and decision counts are left to the summary", () => {
    const changes = whatMoved(snap("2026-12-21"), snap("2026-12-22", { collectedCents: 100, pendingApprovals: 4, marketplaces: { etsy: { name: "Etsy", connected: false } }, milestones: { m1: { label: "First sale", achieved: true } } }));
    const signals = watch({ ...quiet, moved: { since: "2026-12-21", changes } });
    expect(signals.map((s) => s.level)).toEqual(["high", "high"]);
    expect(signals.map((s) => s.route).sort()).toEqual(["/catalogue", "/wealth"]);
    expect(signals.every((s) => s.id.startsWith("moved:2026-12-21:"))).toBe(true);
  });
  test("a readiness area getting worse is raised higher than one getting better", () => {
    const worse = whatMoved(snap("2026-12-21"), snap("2026-12-22", { readiness: { paymentReadiness: "BLOCKED" } }));
    const better = whatMoved(snap("2026-12-21"), snap("2026-12-22", { readiness: { paymentReadiness: "VERIFIED" } }));
    expect(watch({ ...quiet, moved: { since: "d", changes: worse } })[0]?.level).toBe("high");
    expect(watch({ ...quiet, moved: { since: "d", changes: better } })[0]?.level).toBe("normal");
  });
  test("print packages failing their checks are raised once as a group", () => {
    const signals = watch({ ...quiet, failingPackages: [{ id: "b", title: "Book B" }, { id: "a", title: "Book A" }] });
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ id: "packages:failing:a,b", level: "normal", params: { n: 2 }, route: "/products" });
    expect(watch({ ...quiet, failingPackages: [] })).toEqual([]);
  });
});

describe("approvals gathered for one sitting", () => {
  const a = (id: string, actionType: string, targetId: string, cents: number, expiresAt: string | null) => ({ id, actionType, targetId, estimatedCostCents: cents, expiresAt });
  const businesses = [{ id: "biz-1", name: "Press" }];
  test("a request joins a business only when its target is that business; the rest are gathered by kind of action", () => {
    const groups = groupApprovals([
      a("1", "revenue.business.activate", "biz-1", 500, "2026-12-23T10:00:00Z"), a("2", "revenue.budget.raise", "biz-1", 700, "2026-12-22T10:00:00Z"),
      a("3", "acquisition.portfolio.register", "Some title", 0, null), a("4", "acquisition.outreach.send", "prospect-9", 100, "2026-12-24T10:00:00Z"),
    ], businesses);
    expect(groups.map((g) => [g.name, g.items.map((i) => i.id), g.totalCents])).toEqual([["Press", ["2", "1"], 1200], ["acquisition", ["4", "3"], 100]]);
    expect(groups[0]!.business).toEqual({ id: "biz-1", name: "Press" });
    expect(groups[1]!.business).toBeNull();
  });
  test("without the business list nothing is attributed to a business", () => {
    expect(groupApprovals([a("1", "revenue.business.activate", "biz-1", 500, null)], null)[0]).toMatchObject({ name: "revenue", business: null });
  });
});

describe("a request against its business's daily cap", () => {
  test("is over only when it costs more than the cap, and unknown when the cap is in another currency or missing", () => {
    expect(overDailyCap(501, { dailySpendCapMinor: 500, currency: "USD" })).toBe(true);
    expect(overDailyCap(500, { dailySpendCapMinor: 500, currency: "USD" })).toBe(false);
    expect(overDailyCap(1, { dailySpendCapMinor: 0, currency: "USD" })).toBe(true);
    expect(overDailyCap(1, { dailySpendCapMinor: 0, currency: "COP" })).toBeNull();
    expect(overDailyCap(1, null)).toBeNull();
  });
});
