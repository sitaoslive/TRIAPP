import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PrivateAssetService } from "../src/modules/assets/asset-service.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { AuthorizationError, ConflictError } from "../src/errors/app-error.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import { ScopedMemoryService } from "../src/modules/memory/memory-service.js";
import { MissionAndSentinelEngine } from "../src/modules/missions/mission-engine.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

describe("WP-4A: Scoped Memory, APEX Missions & SENTINEL Verification", () => {
  const clients: SqliteDatabaseClient[] = [];

  afterEach(async () => {
    while (clients.length > 0) {
      await clients.pop()?.close();
    }
  });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const outbox = new EventOutboxService(db);
    const memory = new ScopedMemoryService(db, workspaces);
    const engine = new MissionAndSentinelEngine(db, workspaces, outbox);
    return { db, workspaces, outbox, memory, engine, assets: new PrivateAssetService(db, workspaces) };
  }

  it("isolates Personal HQ owner_private memories from non-owners and unrelated workspaces (Atomé / LEX)", async () => {
    const { workspaces, memory } = await setup();

    const personal = await workspaces.createWorkspace({
      slug: "personal-hq",
      name: "Personal HQ",
      ownerUserId: "daniela",
    });
    const atome = await workspaces.createWorkspace({
      slug: "atome-design",
      name: "Atomé Design",
      ownerUserId: "daniela",
    });
    await workspaces.addMember({
      workspaceId: personal.workspace.id,
      actorUserId: "daniela",
      targetUserId: "assistant-1",
      role: "member",
    });

    await memory.store({
      workspaceId: personal.workspace.id,
      actorUserId: "daniela",
      category: "personal",
      epistemicType: "verified_fact",
      provenance: "owner:direct",
      confidence: 1,
      sensitivity: "owner_private",
      content: "Private personal objective",
    });

    await memory.store({
      workspaceId: atome.workspace.id,
      actorUserId: "daniela",
      category: "creative",
      epistemicType: "decision",
      provenance: "atome:brief-01",
      confidence: 0.95,
      sensitivity: "internal",
      content: "Bronze finish for modular sculpture",
    });

    // Non-owner member cannot see owner_private memories in Personal HQ
    const assistantView = await memory.queryWorkspaceMemories({
      workspaceId: personal.workspace.id,
      actorUserId: "assistant-1",
    });
    expect(assistantView).toHaveLength(0);

    // Non-member cannot read Atomé workspace at all
    await expect(
      memory.queryWorkspaceMemories({
        workspaceId: atome.workspace.id,
        actorUserId: "assistant-1",
      }),
    ).rejects.toThrow(AuthorizationError);

    // Owner sees strictly scoped memories per workspace
    expect(
      await memory.queryWorkspaceMemories({
        workspaceId: personal.workspace.id,
        actorUserId: "daniela",
      }),
    ).toHaveLength(1);
    expect(
      await memory.queryWorkspaceMemories({
        workspaceId: atome.workspace.id,
        actorUserId: "daniela",
      }),
    ).toHaveLength(1);
  });

  it("requires passing SENTINEL verification before completing an APEX mission", async () => {
    const { db, workspaces, engine, assets } = await setup();
    const { workspace } = await workspaces.createWorkspace({
      slug: "trinity-factory",
      name: "Trinity Factory",
      ownerUserId: "daniela",
    });

    const project = await engine.createProject({
      workspaceId: workspace.id,
      actorUserId: "daniela",
      name: "Trinity To Start Launch",
      objective: "Achieve first verified profitable sale",
    });

    const mission = await engine.createMission({
      workspaceId: workspace.id,
      projectId: project.id,
      actorUserId: "daniela",
      objective: "Verify product delivery and payment settlement",
      priority: "critical",
      autonomyLevel: 2,
      budgetCapCents: 500,
      stopConditions: ["budget_exhausted", "sentinel_rejected"],
    });

    // Cannot complete before SENTINEL passes
    await expect(
      engine.completeMissionWithSentinelEvidence({
        workspaceId: workspace.id,
        missionId: mission.id,
        actorUserId: "daniela",
      }),
    ).rejects.toThrow(ConflictError);

    // Failed SENTINEL inspection (critical defect present) still blocks completion
    const failed = await engine.recordSentinelInspection({
      workspaceId: workspace.id,
      targetType: "mission_output",
      targetId: mission.id,
      criticalDefects: ["Missing checkout reconciliation proof"],
      evidenceSummary: "Detected missing receipt verification",
    });
    expect(failed.passed).toBe(false);

    await expect(
      engine.completeMissionWithSentinelEvidence({
        workspaceId: workspace.id,
        missionId: mission.id,
        actorUserId: "daniela",
      }),
    ).rejects.toThrow(ConflictError);

    // Historical/unbound passes are not proof of a mission output.
    await engine.recordSentinelInspection({
      workspaceId: workspace.id, targetType: "mission_output", targetId: mission.id,
      criticalDefects: [], evidenceSummary: "Untrusted claimed success",
    });
    const complete = () => engine.completeMissionWithSentinelEvidence({
      workspaceId: workspace.id, missionId: mission.id, actorUserId: "daniela",
    });
    await expect(complete()).rejects.toThrow(ConflictError);

    async function fixture(content: string, missionId = mission.id, assetWorkspace = workspace.id) {
      const asset = await assets.registerAsset({
        workspaceId: assetWorkspace, actorUserId: "daniela", assetType: "agent_evidence",
        filename: "evidence.md", mimeType: "text/markdown", content,
      });
      const jobId = randomUUID();
      // Persist a completed receipt fixture; real lease/completion exercised by vertical slice and HTTP tests.
      const now = new Date().toISOString();
      await db.query(`INSERT INTO nexus_jobs
        (id, workspace_id, job_type, idempotency_key, status, leased_by, payload_json, result_json, created_at, updated_at)
        VALUES ($1, $2, 'apex.plan.generate', $1, 'completed', 'test-worker', $3, $4, $5, $5)`,
        [jobId, workspace.id, JSON.stringify({ missionId }),
          JSON.stringify({ assetId: asset.id, checksum: asset.sha256Checksum }), now]);
      return { asset, jobId };
    }
    const inspect = (jobId: string) => engine.inspectMissionOutput({
      workspaceId: workspace.id, missionId: mission.id, jobId, actorUserId: "daniela",
    });
    const wrongMission = await fixture("Unrelated output", randomUUID());
    await expect(inspect(wrongMission.jobId)).rejects.toThrow(ConflictError);
    const foreign = await workspaces.createWorkspace({
      slug: "foreign-evidence", name: "Foreign evidence", ownerUserId: "daniela",
    });
    const foreignAsset = await fixture("Another workspace", mission.id, foreign.workspace.id);
    await expect(inspect(foreignAsset.jobId)).rejects.toThrow(ConflictError);
    const good = await fixture("# Draft delivery manifest");
    await workspaces.addMember({
      workspaceId: workspace.id, actorUserId: "daniela", targetUserId: "workspace-admin", role: "admin",
    });
    await expect(engine.inspectMissionOutput({
      workspaceId: workspace.id, missionId: mission.id, jobId: good.jobId, actorUserId: "workspace-admin",
    })).rejects.toThrow(AuthorizationError);
    expect((await inspect(good.jobId)).inspection.passed).toBe(true);
    const bad = await fixture("TODO_PRODUCTION");
    expect((await inspect(bad.jobId)).inspection.passed).toBe(false);
    await expect(complete()).rejects.toThrow(ConflictError);
    await inspect(good.jobId);
    await db.query("UPDATE private_asset_payloads SET payload = $1 WHERE asset_id = $2",
      [Buffer.from("Altered bytes"), good.asset.id]);
    await expect(complete()).rejects.toThrow(ConflictError);
    const corrected = await fixture("# Corrected delivery manifest");
    await inspect(corrected.jobId);
    await db.query("UPDATE private_assets SET version = version + 1 WHERE id = $1", [corrected.asset.id]);
    await expect(complete()).rejects.toThrow(ConflictError);
    await inspect(corrected.jobId);
    await db.query("UPDATE private_assets SET deleted_at = $1 WHERE id = $2", [new Date().toISOString(), corrected.asset.id]);
    await expect(complete()).rejects.toThrow(ConflictError);
    const final = await fixture("# Final delivery manifest");
    await inspect(final.jobId);
    const completed = await engine.completeMissionWithSentinelEvidence({
      workspaceId: workspace.id,
      missionId: mission.id,
      actorUserId: "daniela",
    });
    expect(completed.status).toBe("completed");
    expect((await complete()).status).toBe("completed");
    const events = await db.query<{ count: number }>(
      "SELECT COUNT(*) AS count FROM event_outbox WHERE workspace_id = $1 AND event_type = 'mission.completed'",
      [workspace.id],
    );
    expect(Number(events.rows[0]?.count)).toBe(1);
  });
});
