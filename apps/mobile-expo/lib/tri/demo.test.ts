import { describe, expect, test } from "bun:test";

import { actionMap } from "./actionMap";
import { createApi } from "./api";
import { approvalState, readBackDecision, shortHash } from "./approvals";
import { createDemoApi, DEMO_ANSWERED_WRITES } from "./demo/api";
import { fixtureChecks, WS } from "./demo/fixtures";
import { TriError } from "./errors";
import type { Http } from "./http";
import { tickets } from "./tickets";

const realCalls = Object.keys(createApi({ request: async () => { throw new Error("no network in tests"); } } as unknown as Http));

describe("demo mode", () => {
  const demo = createDemoApi(() => "es") as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;

  test("answers every call the real client has, and nothing else", () => {
    expect(Object.keys(demo).sort()).toEqual([...realCalls].sort());
  });

  test("every synthetic answer has the shape the server contract requires", () => {
    for (const [name, schema, value] of fixtureChecks) {
      const parsed = schema.safeParse(value);
      if (!parsed.success) throw new Error(`${name}: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
    }
  });

  test("refuses every action that would change something on a real server", async () => {
    const mustRefuse = actionMap.filter((a) => a.changesState && !(DEMO_ANSWERED_WRITES as readonly string[]).includes(a.call));
    expect(mustRefuse.length).toBeGreaterThan(8);
    for (const action of mustRefuse) {
      let refused: unknown = null;
      try { await demo[action.call]!(WS, "x", "y"); } catch (error) { refused = error; }
      expect(refused instanceof TriError && refused.kind === "demo").toBe(true);
    }
  });

  test("shows no verified revenue: synthetic money is zero, never an invented sale", async () => {
    const briefing = (await demo.briefing!(WS, "es")) as { briefing: { verifiedFinancials: { collectedRevenueCents: number } } };
    const overview = (await demo.revenueOverview!(WS)) as { verifiedRevenueCents: number };
    expect(briefing.briefing.verifiedFinancials.collectedRevenueCents).toBe(0);
    expect(overview.verifiedRevenueCents).toBe(0);
  });

  test("APEX says it is a demonstration and reports that nothing was executed", async () => {
    const answer = (await demo.command!(WS, "pausa todo")) as { result: { intent: string; executedDeterministically: boolean } };
    expect(answer.result.intent).toBe("DEMO_MODE");
    expect(answer.result.executedDeterministically).toBe(false);
  });
});

describe("action map", () => {
  test("lists every server call in the client, once", () => {
    expect(actionMap.map((a) => a.call).sort()).toEqual([...realCalls].sort());
  });
  test("every call that changes something states what guards it", () => {
    for (const action of actionMap.filter((a) => a.changesState)) expect(action.guard ?? `${action.call} has no guard`).toBe(action.guard as string);
  });
  test("every path is a versioned API path or a health check", () => {
    for (const action of actionMap) expect(/^\/(v1|health)\//.test(action.path)).toBe(true);
  });
  test("ticket ids are unique", () => {
    expect(new Set(tickets.map((t) => t.id)).size).toBe(tickets.length);
  });
});

describe("approvals", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  test("a pending request past its expiry can no longer be decided", () => {
    expect(approvalState({ status: "pending", expiresAt: "2026-12-22T11:59:59Z" }, now)).toBe("expired");
    expect(approvalState({ status: "pending", expiresAt: "2026-12-22T12:00:01Z" }, now)).toBe("open");
    expect(approvalState({ status: "pending", expiresAt: null }, now)).toBe("open");
    expect(approvalState({ status: "approved", expiresAt: "2026-12-23T00:00:00Z" }, now)).toBe("decided");
    expect(approvalState({ status: "expired" }, now)).toBe("expired");
  });
  test("a decision counts as done only when the server lists it with that status", () => {
    expect(readBackDecision([{ id: "a1", status: "approved" }], "a1", "approved")).toBe("confirmed");
    expect(readBackDecision([{ id: "a1", status: "pending" }], "a1", "approved")).toBe("mismatch");
    expect(readBackDecision([{ id: "a1", status: "rejected" }], "a1", "approved")).toBe("mismatch");
    expect(readBackDecision([], "a1", "approved")).toBe("not_listed");
    expect(readBackDecision(null, "a1", "rejected")).toBe("not_listed");
  });
  test("the version shown is the start of the content hash", () => {
    expect(shortHash("sha256:9f2c41d07ab35e6618c0d4f1a7735b20")).toBe("9f2c41d07ab3…");
    expect(shortHash(null)).toBeNull();
  });
});
