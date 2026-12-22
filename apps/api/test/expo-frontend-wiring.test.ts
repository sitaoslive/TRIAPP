import { afterEach, describe, expect, it } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { corsAllowedOrigins, setSecurityHeaders } from "../src/http/server.js";
import { EmergencyControlsService } from "../src/modules/control/emergency-controls.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import { MissionAndSentinelEngine } from "../src/modules/missions/mission-engine.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

describe("Expo frontend wiring: mission reads, halt read-back, CORS", () => {
  const clients: SqliteDatabaseClient[] = [];
  afterEach(async () => {
    while (clients.length > 0) await clients.pop()?.close();
  });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const engine = new MissionAndSentinelEngine(db, workspaces, new EventOutboxService(db));
    const emergency = new EmergencyControlsService(db);
    const ws = await workspaces.createWorkspace({
      slug: "personal-hq", name: "Personal HQ", ownerUserId: "owner-1",
    });
    const project = await engine.createProject({
      workspaceId: ws.workspace.id, actorUserId: "owner-1",
      name: "TRI", objective: "Wire the phone",
    });
    const mission = await engine.createMission({
      workspaceId: ws.workspace.id, projectId: project.id, actorUserId: "owner-1",
      objective: "Ship Expo wiring", priority: "high", autonomyLevel: 1,
      budgetCapCents: 500, stopConditions: ["owner says stop"],
    });
    return { workspaces, engine, emergency, workspaceId: ws.workspace.id, mission };
  }

  it("lists and reads missions for a workspace viewer, isolates other workspaces", async () => {
    const { engine, workspaceId, mission } = await setup();
    const list = await engine.listMissions({ workspaceId, actorUserId: "owner-1" });
    expect(list.map((m) => m.id)).toEqual([mission.id]);
    expect(list[0]?.status).toBe("approved");
    const detail = await engine.getMission({
      workspaceId, missionId: mission.id, actorUserId: "owner-1",
    });
    expect(detail.objective).toBe("Ship Expo wiring");
    await expect(engine.listMissions({ workspaceId, actorUserId: "stranger" }))
      .rejects.toThrow();
    await expect(engine.getMission({
      workspaceId, missionId: "missing", actorUserId: "owner-1",
    })).rejects.toThrow(/not found/i);
  });

  it("halt read-back states absence honestly and reflects a recorded halt", async () => {
    const { emergency, workspaceId } = await setup();
    const before = await emergency.getControlState("workspace", workspaceId);
    expect(before).toEqual({
      scopeType: "workspace", scopeId: workspaceId, halted: false,
      reason: null, updatedBy: null, updatedAt: null,
    });
    await emergency.setControl({
      scopeType: "workspace", scopeId: workspaceId, halted: true,
      reason: "owner pressed emergency", updatedBy: "owner-1",
    });
    const after = await emergency.getControlState("workspace", workspaceId);
    expect(after.halted).toBe(true);
    expect(after.reason).toBe("owner pressed emergency");
    expect(after.updatedBy).toBe("owner-1");
  });

  it("CORS: Expo dev origin allowed in development only, Idempotency-Key preflight header present", () => {
    const dev = corsAllowedOrigins(undefined, { NODE_ENV: "development" });
    expect(dev.has("http://localhost:8081")).toBe(true);
    expect(corsAllowedOrigins(undefined, { NODE_ENV: "production" }).size).toBe(0);
    expect(corsAllowedOrigins(undefined, { NODE_ENV: "staging" }).size).toBe(0);
    const headers: Record<string, string> = {};
    const res = { setHeader: (k: string, v: string) => { headers[k] = v; } } as never;
    setSecurityHeaders(res, "req-1", "http://localhost:8081", dev);
    expect(headers["Access-Control-Allow-Origin"]).toBe("http://localhost:8081");
    expect(headers["Access-Control-Allow-Headers"]).toContain("Idempotency-Key");
    const blocked: Record<string, string> = {};
    const res2 = { setHeader: (k: string, v: string) => { blocked[k] = v; } } as never;
    setSecurityHeaders(res2, "req-2", "https://evil.example", dev);
    expect(blocked["Access-Control-Allow-Origin"]).toBeUndefined();
  });
});
