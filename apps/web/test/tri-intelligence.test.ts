import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApiApplication } from "../../api/src/app.js";
import { loadConfig } from "../../api/src/config/env.js";
import { applyCoreSchema } from "../../api/src/db/schema.js";
import { SqliteDatabaseClient } from "../../api/src/db/sqlite.js";
import { createLogger } from "../../api/src/logging/logger.js";
import { getActivity, getGoals, getMemories, getLearningObservations, parseActivity, sendTriTurn, triRequest } from "../src/lib/tri-intelligence";

describe("TRI executive intelligence", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    vi.restoreAllMocks();
    while (cleanups.length) await cleanups.pop()?.();
  });
  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const app = buildApiApplication({ db, config: loadConfig({
      NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: "test-tri-intelligence-session-secret-32",
    }), logger: createLogger("error", () => {}) });
    await new Promise<void>(resolve => app.server.listen(0, "127.0.0.1", resolve));
    cleanups.push(async () => { await new Promise<void>(resolve => app.server.close(() => resolve())); await db.close(); });
    const { workspace } = await app.services.workspaces.createWorkspace({ slug: "tri-intelligence", name: "TRI", ownerUserId: "owner" });
    const scope = { base: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`, workspaceId: workspace.id, token: app.services.auth.signToken("owner") };
    return { app, scope, db };
  }
  it("preserves deterministic dispatch and requires an explicit owner opt-in for free advisory inference", async () => {
    const { app, scope } = await setup();
    expect((await sendTriTurn(scope, "Which agents are working?")).result.intent).toBe("QUERY_ACTIVE_AGENTS");
    const safe = { language: "en" as const, history: [] };
    await expect(sendTriTurn(scope, "Hello", safe)).rejects.toThrow(/503/);
    const execute = vi.spyOn(app.services.modelGateway, "execute").mockResolvedValue({
      provider: "mock", modelId: "mock-model", reservationId: null, text: "An advisory reply",
      actualCostCents: 0, costSource: "verified_free", correlationId: "correlation", attempts: [],
    });
    await expect(sendTriTurn({ ...scope, token: app.services.auth.signToken("outsider") }, "Hello", safe)).rejects.toThrow(/403/);
    await expect(triRequest(scope, "/v1/jarvis/command", { workspaceId: scope.workspaceId, command: "Hello",
      conversation: { externalConsent: false, language: "en" } })).rejects.toThrow(/400/);
    expect(execute).not.toHaveBeenCalled();
    const result = await sendTriTurn(scope, "pause all paid", { ...safe, history: [{role: "user", text: "Previous advisory question"}] });
    expect(result.result.intent).toBe("ADVISORY_CONVERSATION");
    expect(result.result.executedDeterministically).toBe(false);
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ maxCostCents: 0, prepaidWalletVerified: false, maxOutputTokens: 768 }));
    expect(await app.services.emergency.isHalted("global_paid_execution", "global")).toBe(false);
  });
  it("displays scoped durable activity and goal and memory records with no external calls", async () => {
    const { app, scope } = await setup();
    await app.services.outbox.enqueue({ workspaceId: scope.workspaceId, eventId: "actual-job", eventType: "nexus.job.completed", payload: {} });
    const event = { workspaceId: scope.workspaceId, eventId: "actual-job", eventType: "nexus.job.completed", payload: {} };
    const first = await app.services.proactive.observeTrustedEvent(event, new Date("2026-12-22T12:00:00Z"));
    const second = await app.services.proactive.observeTrustedEvent(event, new Date("2026-12-22T12:00:00Z"));
    expect(first?.action).toBe("notify_now"); expect(second?.action).toBe("deduplicated");
    expect(await app.services.proactive.observeTrustedEvent({ ...event, eventType: "unknown" })).toBeNull();
    const activity = await getActivity(scope);
    expect(activity.some(e => e.summary.includes("NEXUS job completed"))).toBe(true);
    const other = await app.services.workspaces.createWorkspace({ slug: "other-tri", name: "Other", ownerUserId: "other" });
    expect((await app.services.proactive.observeTrustedEvent({ ...event, workspaceId: other.workspace.id }, new Date("2026-12-22T12:00:00Z")))?.action).toBe("notify_now");
    await expect(getActivity({ ...scope, workspaceId: other.workspace.id })).rejects.toThrow();
    expect((await getGoals(scope)).goals).toEqual([]);
    await triRequest(scope, "/v1/intelligence/goals", { workspaceId: scope.workspaceId,
      businessObjective: "Improve release reliability", targetOutcome: "Verified release",
      currentBaseline: "Unverified", successMetric: "All checks pass", priority: "medium",
      autonomyLevel: "L1_PREPARE", dependencies: [], nextAction: "Review CI" });
    const goals = await getGoals(scope);
    expect(goals.goals[0]?.businessObjective).toBe("Improve release reliability");
    expect(goals.goals[0]?.progressPct).toBe(0);
    await app.services.outboxSink({ workspaceId: scope.workspaceId, eventId: "failed-job", eventType: "nexus.job.dead_letter", payload: {} });
    expect((await getActivity(scope)).some(e => e.summary.includes("exhausted recovery attempts"))).toBe(true);
    await triRequest(scope, "/v1/memory", { workspaceId: scope.workspaceId, category: "procedural", epistemicType: "decision",
      provenance: "Test owner entry", confidence: 1, sensitivity: "owner_private", content: "Review before posting" });
    const saved = await getMemories(scope);
    expect(saved.records[0]?.content).toBe("Review before posting");
    await triRequest(scope, "/v1/memory/forget", { workspaceId: scope.workspaceId, memoryId: saved.records[0]!.id });
    expect((await getMemories(scope)).records).toEqual([]);
  });
  it("learns only from durable internal outcome evidence, deduplicates replay and never applies observations", async () => {
    const { app, scope } = await setup();
    const event = { workspaceId: scope.workspaceId, eventId: "trusted-failure", eventType: "nexus.job.dead_letter", payload: { error: "private untrusted payload" } };
    expect(await app.services.learning.observeTrustedOutcome(event)).toBeNull();
    await app.services.outbox.enqueue(event);
    await app.services.outboxSink(event);
    await app.services.outboxSink(event);
    const records = (await getLearningObservations(scope)).records;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ outcome: "failure", status: "recorded", evidenceRef: "outbox:trusted-failure" });
    expect(JSON.stringify(records)).not.toContain("private untrusted payload");
    const other = await app.services.workspaces.createWorkspace({ slug: "isolated-learning", name: "Other", ownerUserId: "other" });
    expect(await app.services.learning.observeTrustedOutcome({ ...event, workspaceId: other.workspace.id })).toBeNull();
    await expect(getLearningObservations({ ...scope, workspaceId: other.workspace.id })).rejects.toThrow(/403/);
    await expect(app.services.learning.applyLearning({ workspaceId: scope.workspaceId, actorUserId: "owner", learningId: records[0]!.id, approvedByOwner: true })).rejects.toThrow(/evidence only/);
    expect(await app.services.learning.getActiveAdjustments({ workspaceId: scope.workspaceId, actorUserId: "owner" })).toEqual([]);
    const success = { ...event, eventId: "trusted-success", eventType: "quality.inspection.passed" };
    await app.services.outbox.enqueue(success);
    await app.services.outboxSink(success);
    expect((await getLearningObservations(scope)).records.map(record => record.outcome).sort()).toEqual(["failure", "success"]);
  });
  it("filters malformed, foreign, quiet-hours and duplicate activity frames", () => {
    const frame = (workspaceId: string, type: string, eventId = "x") => "data: " + JSON.stringify({
      workspaceId, eventId, eventType: type, occurredAt: "2026-12-22T12:00:00Z", payload: { summary: "private raw payload" },
    }) + "\n\n";
    expect(parseActivity("data: garbage\n\n" + frame("foreign","anything") + frame("mine","proactive.notification.deferred") + frame("mine","nexus.job.completed") + frame("mine","nexus.job.completed"), "mine"))
      .toEqual([{ id: "x", type: "nexus.job.completed", summary: "nexus job completed", timestamp: "2026-12-22T12:00:00Z" }]);
  });
});
