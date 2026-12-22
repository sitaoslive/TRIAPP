import { describe, expect, test } from "bun:test";

import { watch } from "./proactive";
import { releaseSummary } from "./release";

const quiet = { nowMs: 0, reachable: true, approvals: [], alerts: [], control: null, held: 0, uncertain: 0 };
const j = (journeyId: string, status: string) => ({ journeyId, title: journeyId, status, verificationMethod: "m", blockerReason: null });

describe("what APEX raises from trading and release readings", () => {
  test("live trading switched on is raised as critical and comes first", () => {
    const signals = watch({ ...quiet, held: 1, trading: { liveEnabled: true, halts: [] } });
    expect(signals[0]).toMatchObject({ id: "trading:live", level: "critical", route: "/quant-desk" });
  });
  test("paper trading with no halt raises nothing", () => {
    expect(watch({ ...quiet, trading: { liveEnabled: false, halts: [] }, journeys: [j("J01", "sandbox_verified"), j("J02", "externally_blocked")] })).toEqual([]);
  });
  test("a failed release check is raised once, naming how many failed", () => {
    const signals = watch({ ...quiet, journeys: [j("J02", "failed"), j("J01", "failed"), j("J03", "live_verified")] });
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ id: "journeys:failed:J01,J02", level: "high", params: { n: 2 }, route: "/release" });
  });
  test("a trading halt is noted, not urgent", () => {
    const signals = watch({ ...quiet, trading: { liveEnabled: false, halts: [{ scope: "global", scopeId: "*", reason: "owner pause", setAt: "t" }] } });
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ level: "normal", detail: "owner pause" });
  });
  test("readings that have not arrived raise nothing", () => {
    expect(watch({ ...quiet, trading: null, journeys: null })).toEqual([]);
  });
});

describe("release journeys", () => {
  test("a sandbox pass is counted as rehearsed, never as proven", () => {
    const s = releaseSummary([j("a", "sandbox_verified"), j("b", "static_verified"), j("c", "live_verified"), j("d", "physical_device_verified")]);
    expect(s.proven).toBe(2);
    expect(s.rehearsed).toBe(2);
  });
  test("failed comes first, then blocked, then unchecked, and an unknown status is not treated as proven", () => {
    const s = releaseSummary([j("ok", "live_verified"), j("new", "something_new"), j("blocked", "externally_blocked"), j("bad", "failed")]);
    expect(s.ordered.map((x) => x.journeyId)).toEqual(["bad", "blocked", "new", "ok"]);
    expect(s.proven).toBe(1);
    expect(s.failed + s.blocked + s.unverified + s.proven + s.rehearsed).toBe(3);
  });
});
