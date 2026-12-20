import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PostgresDatabaseClient } from "../../apps/api/src/db/postgres.js";
import { WorkspaceService } from "../../apps/api/src/modules/workspaces/workspace-service.js";
import { EventOutboxService } from "../../apps/api/src/modules/events/outbox-service.js";
import { FinancialGovernor } from "../../apps/api/src/modules/financial/financial-governor.js";
import { NexusOrchestrator } from "../../apps/api/src/modules/nexus/nexus-orchestrator.js";
import { PrivateAssetService } from "../../apps/api/src/modules/assets/asset-service.js";
import { MissionAndSentinelEngine } from "../../apps/api/src/modules/missions/mission-engine.js";
import { ConflictError } from "../../apps/api/src/errors/app-error.js";

const connectionString = process.env.DATABASE_URL;
assert(connectionString);
const target = new URL(connectionString);
assert.equal(target.hostname, "db");
assert.equal(target.pathname, "/triapp_sandbox");
const clients = [new PostgresDatabaseClient({ connectionString }), new PostgresDatabaseClient({ connectionString })] as const;
const [db, replica] = clients;
const owner = "mission-sandbox-owner";
const workspaces = new WorkspaceService(db);
const outbox = new EventOutboxService(db);
const nexus = new NexusOrchestrator(db, new FinancialGovernor(db, true, 1, true), outbox);
const assets = new PrivateAssetService(db, workspaces);
const primary = new MissionAndSentinelEngine(db, workspaces, outbox);
const secondary = new MissionAndSentinelEngine(replica, new WorkspaceService(replica), new EventOutboxService(replica));
let workspaceId: string | undefined;
try {
  workspaceId = (await workspaces.createWorkspace({
    slug: "mission-sandbox-" + randomUUID(), name: "Synthetic mission evidence", ownerUserId: owner,
  })).workspace.id;
  const project = await primary.createProject({ workspaceId, actorUserId: owner, name: "Evidence proof", objective: "Inspect persisted bytes" });
  const mission = await primary.createMission({
    workspaceId, actorUserId: owner, projectId: project.id, objective: "Check artifact integrity",
    priority: "high", autonomyLevel: 2, budgetCapCents: 0, stopConditions: ["invalid evidence"],
  });
  const args = { workspaceId, missionId: mission.id, actorUserId: owner };
  const job = await nexus.submitJob({
    workspaceId, jobType: "apex.plan.generate", idempotencyKey: mission.id,
    payload: { missionId: mission.id }, estimatedCostCents: 0,
  });
  const workerId = "sandbox-worker";
  assert.equal((await nexus.leaseNextJob(workspaceId, workerId, 60))?.id, job.id);
  const asset = await assets.registerAsset({
    workspaceId, actorUserId: owner, assetType: "agent_evidence",
    filename: "proof.md", mimeType: "text/markdown", content: "# Synthetic evidence document",
  });
  await assert.rejects(primary.inspectMissionOutput({ ...args, jobId: job.id }), ConflictError);
  await nexus.completeJob({
    workspaceId, jobId: job.id, workerId, actualCostCents: 0,
    result: { assetId: asset.id, checksum: asset.sha256Checksum },
  });
  await primary.recordSentinelInspection({
    workspaceId, targetType: "mission_output", targetId: mission.id,
    criticalDefects: [], evidenceSummary: "Unbound legacy inspection",
  });
  await assert.rejects(secondary.completeMissionWithSentinelEvidence(args), ConflictError);
  // Concurrent inspections serialize via the mission row and must both persist valid bindings.
  const inspections = await Promise.all([
    primary.inspectMissionOutput({ ...args, jobId: job.id }),
    secondary.inspectMissionOutput({ ...args, jobId: job.id }),
  ]);
  assert(inspections.every(i => i.inspection.passed && i.artifactHash === asset.sha256Checksum));
  assert.notEqual(inspections[0]!.inspection.inspectedAt, inspections[1]!.inspection.inspectedAt);
  await db.query("UPDATE private_asset_payloads SET payload = $1 WHERE asset_id = $2", [Buffer.from("Changed bytes"), asset.id]);
  await assert.rejects(secondary.completeMissionWithSentinelEvidence(args), ConflictError);
  await db.query("UPDATE private_asset_payloads SET payload = $1 WHERE asset_id = $2", [Buffer.from("# Synthetic evidence document"), asset.id]);
  assert.equal((await secondary.completeMissionWithSentinelEvidence(args)).status, "completed");
  console.log("PostgreSQL persisted mission evidence, concurrent inspections and tamper rejection: passed");
} finally {
  try {
    if (workspaceId) await db.query("DELETE FROM workspaces WHERE id = $1", [workspaceId]);
  } finally {
    await Promise.all(clients.map(client => client.close()));
  }
}
