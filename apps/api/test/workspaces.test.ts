import { afterEach, describe, expect, it } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { AuthorizationError, ConflictError } from "../src/errors/app-error.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

describe("WP-2B: WorkspaceService & Multi-Tenant Isolation", () => {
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
    return new WorkspaceService(db);
  }

  it("creates isolated workspaces with owner membership and blocks cross-tenant access", async () => {
    const workspaces = await setup();

    const wsA = await workspaces.createWorkspace({
      slug: "alpha-hq",
      name: "Alpha HQ",
      ownerUserId: "user-a",
    });
    const wsB = await workspaces.createWorkspace({
      slug: "beta-hq",
      name: "Beta HQ",
      ownerUserId: "user-b",
    });

    expect(wsA.membership.role).toBe("owner");
    expect((await workspaces.listWorkspacesForUser("user-a")).map((w) => w.id)).toEqual([
      wsA.workspace.id,
    ]);

    // Cross-tenant access fails closed
    await expect(
      workspaces.getWorkspaceForUser(wsB.workspace.id, "user-a"),
    ).rejects.toThrow(AuthorizationError);
  });

  it("enforces role hierarchy and prevents privilege escalation", async () => {
    const workspaces = await setup();
    const { workspace } = await workspaces.createWorkspace({
      slug: "trinity-core",
      name: "Trinity Core",
      ownerUserId: "owner-1",
    });

    await workspaces.addMember({
      workspaceId: workspace.id,
      actorUserId: "owner-1",
      targetUserId: "admin-1",
      role: "admin",
    });
    await workspaces.addMember({
      workspaceId: workspace.id,
      actorUserId: "admin-1",
      targetUserId: "viewer-1",
      role: "viewer",
    });

    // Viewer cannot add members
    await expect(
      workspaces.addMember({
        workspaceId: workspace.id,
        actorUserId: "viewer-1",
        targetUserId: "someone-else",
        role: "member",
      }),
    ).rejects.toThrow(AuthorizationError);

    // Admin cannot elevate someone to owner
    await expect(
      workspaces.addMember({
        workspaceId: workspace.id,
        actorUserId: "admin-1",
        targetUserId: "new-owner",
        role: "owner",
      }),
    ).rejects.toThrow(AuthorizationError);

    // Duplicate slug fails
    await expect(
      workspaces.createWorkspace({
        slug: "trinity-core",
        name: "Duplicate",
        ownerUserId: "owner-2",
      }),
    ).rejects.toThrow(ConflictError);
  });
});
