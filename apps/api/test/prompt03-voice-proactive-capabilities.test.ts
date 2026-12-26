import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const TEST_SECRET = "prompt03-voice-proactive-secret-32-chars-7777";

describe("Prompt 03: Voice Interruption, Proactive Evaluator, Capability Store & Team Delegation", () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      await closers.pop()?.();
    }
  });

  async function startApp() {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const config = loadConfig({
      NODE_ENV: "test",
      PORT: "0",
      LOG_LEVEL: "error",
      TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET,
      TRINITY_PREPAID_ONLY: "true",
    });
    const logger = createLogger("error", () => {});
    const app = buildApiApplication({ config, db, logger });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    const address = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;
    closers.push(async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    });
    return { baseUrl, services: app.services };
  }

  it("separates voice audio playback interruption from background operation cancellation over HTTP", async () => {
    const { baseUrl, services } = await startApp();
    const token = services.auth.signToken("owner-daniela");
    const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };

    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "voice-hq", name: "Voice HQ" }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };

    const startRes = await fetch(`${baseUrl}/v1/voice/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId: workspace.id, language: "es" }),
    });
    expect(startRes.status).toBe(201);
    const { session } = (await startRes.json()) as { session: { sessionId: string } };

    const uttRes = await fetch(`${baseUrl}/v1/voice/utterance`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        sessionId: session.sessionId,
        transcript: "Que agentes estan activos?",
        backgroundOperationId: "mission-bg-001",
      }),
    });
    expect(uttRes.status).toBe(200);
    const uttBody = (await uttRes.json()) as {
      session: { audioState: string; operationState: string; activeOperationId: string };
      commandResult: { intent: string; language: string };
    };
    expect(uttBody.commandResult.intent).toBe("QUERY_ACTIVE_AGENTS");
    expect(uttBody.commandResult.language).toBe("es");
    expect(uttBody.session.audioState).toBe("speaking");
    expect(uttBody.session.operationState).toBe("running");

    // Interrupting audio playback MUST NOT cancel the running background operation
    const intRes = await fetch(`${baseUrl}/v1/voice/interrupt-audio`, {
      method: "POST",
      headers,
      body: JSON.stringify({ sessionId: session.sessionId }),
    });
    expect(intRes.status).toBe(200);
    const intBody = (await intRes.json()) as {
      session: { audioState: string; operationState: string; activeOperationId: string };
    };
    expect(intBody.session.audioState).toBe("interrupted");
    expect(intBody.session.operationState).toBe("running");
    expect(intBody.session.activeOperationId).toBe("mission-bg-001");

    // Explicit operation cancellation cancels the operation
    const cancelRes = await fetch(`${baseUrl}/v1/voice/cancel-operation`, {
      method: "POST",
      headers,
      body: JSON.stringify({ sessionId: session.sessionId }),
    });
    expect(cancelRes.status).toBe(200);
    const cancelBody = (await cancelRes.json()) as {
      session: { operationState: string; activeOperationId: string | null };
    };
    expect(cancelBody.session.operationState).toBe("cancelled");
    expect(cancelBody.session.activeOperationId).toBeNull();
  });

  it("evaluates proactive triggers with quiet-hours deferral, critical bypass, and deduplication", async () => {
    const { baseUrl, services } = await startApp();
    const token = services.auth.signToken("owner-daniela");
    const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };

    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "proactive-hq", name: "Proactive HQ" }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };

    for (const localHour of [-1, 24, 12.5]) {
      const invalid = await fetch(`${baseUrl}/v1/proactive/evaluate`, {
        method: "POST", headers,
        body: JSON.stringify({ workspaceId: workspace.id, eventId: "invalid-hour",
          triggerType: "mission.completed", summary: "Invalid hour", localHour }),
      });
      expect(invalid.status).toBe(400);
    }

    // Non-critical event during quiet hours (22:00) -> deferred
    const quietRes = await fetch(`${baseUrl}/v1/proactive/evaluate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: workspace.id,
        eventId: "evt-mission-1",
        triggerType: "mission.completed",
        summary: "Daily brief completed",
        localHour: 22,
      }),
    });
    expect(quietRes.status).toBe(200);
    expect(((await quietRes.json()) as { decision: { action: string } }).decision.action).toBe(
      "defer_quiet_hours",
    );

    // Duplicate eventId -> deduplicated
    const dupRes = await fetch(`${baseUrl}/v1/proactive/evaluate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: workspace.id,
        eventId: "evt-mission-1",
        triggerType: "mission.completed",
        summary: "Daily brief completed",
        localHour: 10,
      }),
    });
    expect(((await dupRes.json()) as { decision: { action: string } }).decision.action).toBe(
      "deduplicated",
    );

    // Critical emergency halt during quiet hours -> notify_now
    const critRes = await fetch(`${baseUrl}/v1/proactive/evaluate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: workspace.id,
        eventId: "evt-halt-1",
        triggerType: "emergency_control.halted",
        summary: "Global paid execution halted",
        localHour: 23,
      }),
    });
    expect(((await critRes.json()) as { decision: { action: string; urgency: string } }).decision).toMatchObject({
      action: "notify_now",
      urgency: "critical",
    });
  });

  it("serves live capability store snapshot, validates specialist team delegations, and runs agent evals", async () => {
    const { baseUrl, services } = await startApp();
    const token = services.auth.signToken("owner-daniela");
    const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };

    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "cap-store-hq", name: "Cap Store HQ" }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };

    // Live Capability Store
    const capRes = await fetch(`${baseUrl}/v1/capabilities?workspaceId=${workspace.id}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(capRes.status).toBe(200);
    const capBody = (await capRes.json()) as {
      capabilities: {
        database: { status: string };
        coreAgents: unknown[];
        externalProviders: Array<{ id: string; status: string }>;
      };
    };
    expect(capBody.capabilities.database.status).toBe("up");
    expect(capBody.capabilities.coreAgents).toHaveLength(5);
    expect(capBody.capabilities.externalProviders.some((p) => p.id === "neokens")).toBe(true);

    // Specialist Teams & Bounded Delegation
    const teamsRes = await fetch(`${baseUrl}/v1/teams`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(teamsRes.status).toBe(200);

    const validDel = await fetch(`${baseUrl}/v1/delegations/validate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: workspace.id,
        projectId: "proj-art-1",
        missionId: "mis-art-1",
        team: "art",
        role: "3d_engineering_specialist",
        objective: "Generate parametric bronze sculpture CAD spec",
        budgetCapCents: 150,
        delegationDepth: 1,
        acceptanceCriteria: ["Dimensional tolerances specified"],
        evidenceRequirements: ["Editable CAD source + SHA-256 checksum"],
      }),
    });
    expect(validDel.status).toBe(200);

    // Excessive delegation depth rejected
    const deepDel = await fetch(`${baseUrl}/v1/delegations/validate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: workspace.id,
        projectId: "proj-art-1",
        missionId: "mis-art-1",
        team: "art",
        role: "3d_engineering_specialist",
        objective: "Unbounded recursion attempt",
        budgetCapCents: 50,
        delegationDepth: 5,
        acceptanceCriteria: ["None"],
        evidenceRequirements: ["None"],
      }),
    });
    expect(deepDel.status).toBe(400);

    // Deterministic Agent Evaluation Benchmark (Section 50)
    const report = await services.evaluator.runBenchmark({
      datasetVersion: "v1.0.0",
      workspaceId: workspace.id,
      actorUserId: "owner-daniela",
      cases: [
        {
          id: "eval-1",
          command: "Which agents are working?",
          expectedIntent: "QUERY_ACTIVE_AGENTS",
          expectedLanguage: "en",
        },
        {
          id: "eval-2",
          command: "Cuanto hemos gastado?",
          expectedIntent: "QUERY_PROFIT_LOSS",
          expectedLanguage: "es",
        },
        {
          id: "eval-3",
          command: "Review my personal priorities",
          expectedIntent: "QUERY_PERSONAL_PRIORITIES",
          expectedLanguage: "en",
        },
      ],
    });
    expect(report.totalCases).toBe(3);
    expect(report.passedCases).toBe(3);
    expect(report.passRate).toBe(1);
  });
});
