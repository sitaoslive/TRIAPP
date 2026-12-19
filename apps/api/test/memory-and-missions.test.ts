import { afterEach, describe, expect, it } from "vitest";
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
    return { workspaces, outbox, memory, engine };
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
    const { workspaces, engine } = await setup();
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

    // Passing SENTINEL inspection unlocks verified mission completion
    const passed = await engine.recordSentinelInspection({
      workspaceId: workspace.id,
      targetType: "mission_output",
      targetId: mission.id,
      criticalDefects: [],
      evidenceSummary: "All checkout, entitlement, and ledger checks passed",
    });
    expect(passed.passed).toBe(true);

    const laterFailure = await engine.recordSentinelInspection({
      workspaceId: workspace.id,
      targetType: "mission_output",
      targetId: mission.id,
      criticalDefects: ["Delivery evidence became invalid"],
      evidenceSummary: "Reinspection found invalidated delivery evidence",
    });
    expect(laterFailure.passed).toBe(false);

    await expect(
      engine.completeMissionWithSentinelEvidence({
        workspaceId: workspace.id,
        missionId: mission.id,
        actorUserId: "daniela",
      }),
    ).rejects.toThrow(ConflictError);

    await engine.recordSentinelInspection({
      workspaceId: workspace.id,
      targetType: "mission_output",
      targetId: mission.id,
      criticalDefects: [],
      evidenceSummary: "Reinspection verified corrected delivery evidence",
    });

    const completed = await engine.completeMissionWithSentinelEvidence({
      workspaceId: workspace.id,
      missionId: mission.id,
      actorUserId: "daniela",
    });
    expect(completed.status).toBe("completed");
  });
});
