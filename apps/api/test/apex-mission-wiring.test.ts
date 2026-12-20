import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { fetchApexPlan } from "../../web/src/lib/api-client.js";

it("queues a mission advisory plan, persists independently scanned bytes and exposes only verified owner review", async () => {
  const db = new SqliteDatabaseClient(":memory:");
  await applyCoreSchema(db);
  const workerSecret = "fixture-internal-worker-authentication-only";
  const app = buildApiApplication({
    config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: "fixture-owner-authentication-only-32-chars",
      INTERNAL_WORKER_SECRET: workerSecret, APEX_EXTERNAL_PLANNING_WORKSPACE_SLUG: "permitted-planning" }),
    db, logger: createLogger("error", () => {}),
  });
  await new Promise<void>(resolve => app.server.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    const actorUserId = "synthetic-owner";
    const workspaceId = (await app.services.workspaces.createWorkspace({
      slug: "permitted-planning", name: "Synthetic planning", ownerUserId: actorUserId,
    })).workspace.id;
    const other = (await app.services.workspaces.createWorkspace({
      slug: "not-commissioned", name: "Other workspace", ownerUserId: actorUserId,
    })).workspace.id;
    const project = await app.services.missions.createProject({ workspaceId, actorUserId, name: "Product", objective: "Prepare an original product" });
    const mission = await app.services.missions.createMission({
      workspaceId, actorUserId, projectId: project.id, objective: "Prepare a launch checklist",
      priority: "high", autonomyLevel: 2, budgetCapCents: 0, stopConditions: ["owner review"],
    });
    const headers = { Authorization: `Bearer ${app.services.auth.signToken(actorUserId)}`, "Content-Type": "application/json" };
    const request = (path: string, body: unknown, auth = headers) => fetch(url + path, { method: "POST", headers: auth, body: JSON.stringify(body) });
    const body = { workspaceId, missionId: mission.id, language: "en", requestId: randomUUID() };
    const outsider = { ...headers, Authorization: `Bearer ${app.services.auth.signToken("outsider")}` };
    expect((await request("/v1/missions/plan", body, outsider)).status).toBe(403);
    expect((await request("/v1/missions/plan", { ...body, workspaceId: other })).status).toBe(404);
    expect((await request("/v1/nexus/jobs", { workspaceId, jobType: " apex.reasoning_plan ", idempotencyKey: "forged", payload: {}, estimatedCostCents: 0 })).status).toBe(403);
    const [first, replay] = await Promise.all([request("/v1/missions/plan", body), request("/v1/missions/plan", body)]);
    expect(first.status).toBe(202);
    expect(replay.status).toBe(202);
    const { job } = await first.json() as { job: { id: string; estimatedCostCents: number } };
    expect(job.estimatedCostCents).toBe(0);
    expect(await replay.json()).toMatchObject({ job: { id: job.id }, advisoryOnly: true });
    const status = (id = job.id, ws = workspaceId, auth = headers) =>
      fetch(`${url}/v1/apex/plans?workspaceId=${ws}&jobId=${id}`, { headers: auth });
    expect(await (await status()).json()).toMatchObject({ status: "pending", externalActionsExecuted: false });
    expect((await status(job.id, other)).status).toBe(404);
    expect((await status(job.id, workspaceId, outsider)).status).toBe(403);
    let calls = 0;
    app.services.modelGateway.registerAdapter({
      provider: "omniroute", healthCheck: async () => ({ healthy: true }),
      listVerifiedModels: () => [{ provider: "omniroute", modelId: "fixture-reasoning", tier: "reasoning", supportsTools: false,
        supportsStructuredOutput: false, maxCostCentsPerCall: 0, catalogueVerified: true, freeOnly: true }],
      invoke: async () => { throw Error("No paid invocation"); },
      invokeFree: async req => {
        calls++;
        expect(req.prompt).toContain("Prepare a launch checklist");
        expect(req.prompt).toContain("owner review");
        return { text: "Review the product requirements and draft a checklist for owner approval.", actualCostCents: 0 };
      },
    });
    const workerId = "fixture-worker";
    const workerHeaders = { "Content-Type": "application/json", Authorization: `Bearer ${workerSecret}` };
    const internal = () => request("/v1/internal/apex/plan", { workspaceId, jobId: job.id, workerId }, workerHeaders);
    expect((await internal()).status).toBe(409);
    expect((await app.services.nexus.leaseSpecificJob(workspaceId, job.id, workerId))?.id).toBe(job.id);
    const generated = await internal();
    expect(generated.status).toBe(200);
    const receipt = await generated.json() as { assetId: string; checksum: string; artifactHash: string; missionId: string; inspectionId: string };
    expect(receipt.missionId).toBe(mission.id);
    expect(receipt.checksum).toBe(receipt.artifactHash);
    expect((await internal()).status).toBe(409);
    expect(calls).toBe(1);
    await app.services.nexus.completeJob({ workspaceId, jobId: job.id, workerId, result: receipt, actualCostCents: 0 });
    const verified = await status();
    expect(verified.status).toBe(200);
    expect(await verified.json()).toMatchObject({ status: "completed", assetId: receipt.assetId,
      plan: "Review the product requirements and draft a checklist for owner approval.", actualCostCents: 0, externalActionsExecuted: false });
    expect(await fetchApexPlan(url, workspaceId, job.id, app.services.auth.signToken(actorUserId)))
      .toMatchObject({ status: "completed", checksum: receipt.checksum, externalActionsExecuted: false });
    // A plan is not execution evidence and cannot mark a business mission complete.
    expect((await request("/v1/sentinel/inspect", { workspaceId, targetType: "mission_output", targetId: mission.id, jobId: job.id })).status).toBe(409);
    expect((await request("/v1/missions/complete", { workspaceId, missionId: mission.id })).status).toBe(409);
    await db.query("UPDATE private_asset_payloads SET payload = $1 WHERE asset_id = $2", [Buffer.from("tampered"), receipt.assetId]);
    expect((await status()).status).toBe(409);
    await expect(fetchApexPlan(url, workspaceId, job.id, app.services.auth.signToken(actorUserId))).rejects.toThrow(/verification failed/);
  } finally {
    await new Promise<void>(resolve => app.server.close(() => resolve()));
    await db.close();
  }
});
