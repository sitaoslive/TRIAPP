import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import {
  AuthorizationError,
  ConflictError,
  PolicyBlockedError,
  ValidationError,
} from "../src/errors/app-error.js";
import { EmergencyControlsService } from "../src/modules/control/emergency-controls.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";
import { ToolGateway } from "../src/modules/tools/tool-gateway.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

describe("Section 20 ToolGateway & Section 84 EmergencyControls", () => {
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
    const financial = new FinancialGovernor(db, true);
    const emergency = new EmergencyControlsService(db);
    const gateway = new ToolGateway({ workspaces, financial, emergency });

    const { workspace } = await workspaces.createWorkspace({
      slug: "atome-design",
      name: "Atomé Design",
      ownerUserId: "owner-daniela",
    });
    await workspaces.addMember({
      workspaceId: workspace.id,
      actorUserId: "owner-daniela",
      targetUserId: "viewer-1",
      role: "viewer",
    });
    await financial.setPolicy({
      workspaceId: workspace.id,
      prepaidOnly: true,
      dailyCapCents: 500, // USD $5/day authorized ceiling
      weeklyCapCents: 3500,
      monthlyCapCents: 15000,
    });

    return { workspace, emergency, gateway };
  }

  it("enforces registration, RBAC, approval, emergency halts, and budget reservation", async () => {
    const { workspace, emergency, gateway } = await setup();

    let dispatches = 0;
    gateway.register({
      toolId: "research.scan",
      description: "Governed market scan",
      requiredRole: "admin",
      provider: "apify",
      estimatedMaxCostCents: 25,
      requiresApproval: true,
      inputSchema: z.object({ topic: z.string().min(1) }).strict(),
      outputSchema: z.object({ count: z.number().int().nonnegative() }),
      async execute() {
        dispatches++;
        return { output: { count: 3 }, actualCostCents: 12 };
      },
    });

    // Unregistered tool fails closed
    await expect(
      gateway.invoke({
        toolId: "unknown.tool",
        workspaceId: workspace.id,
        actorUserId: "owner-daniela",
        idempotencyKey: "k-0",
        input: {},
      }),
    ).rejects.toThrow(PolicyBlockedError);

    // Viewer cannot invoke admin tool
    await expect(
      gateway.invoke({
        toolId: "research.scan",
        workspaceId: workspace.id,
        actorUserId: "viewer-1",
        idempotencyKey: "k-1",
        approvedByOwner: true,
        prepaidWalletVerified: true,
        input: { topic: "art" },
      }),
    ).rejects.toThrow(AuthorizationError);

    // Missing owner approval fails closed
    await expect(
      gateway.invoke({
        toolId: "research.scan",
        workspaceId: workspace.id,
        actorUserId: "owner-daniela",
        idempotencyKey: "k-2",
        approvedByOwner: false,
        prepaidWalletVerified: true,
        input: { topic: "art" },
      }),
    ).rejects.toThrow(PolicyBlockedError);

    // Emergency halt on global paid execution blocks tool
    await emergency.setControl({
      scopeType: "global_paid_execution",
      scopeId: "global",
      halted: true,
      reason: "Owner emergency pause",
      updatedBy: "owner-daniela",
    });

    await expect(
      gateway.invoke({
        toolId: "research.scan",
        workspaceId: workspace.id,
        actorUserId: "owner-daniela",
        idempotencyKey: "k-3",
        approvedByOwner: true,
        prepaidWalletVerified: true,
        input: { topic: "art" },
      }),
    ).rejects.toThrow(PolicyBlockedError);

    // Lift emergency halt -> invalid input still rejected
    await emergency.setControl({
      scopeType: "global_paid_execution",
      scopeId: "global",
      halted: false,
      reason: "Resumed by owner",
      updatedBy: "owner-daniela",
    });

    await expect(
      gateway.invoke({
        toolId: "research.scan",
        workspaceId: workspace.id,
        actorUserId: "owner-daniela",
        idempotencyKey: "k-4",
        approvedByOwner: true,
        prepaidWalletVerified: true,
        input: { topic: "art", unexpectedField: true },
      }),
    ).rejects.toThrow(ValidationError);

    // Valid authorized call succeeds and settles budget
    const result = await gateway.invoke<{ count: number }>({
      toolId: "research.scan",
      workspaceId: workspace.id,
      actorUserId: "owner-daniela",
      idempotencyKey: "k-5",
      approvedByOwner: true,
      prepaidWalletVerified: true,
      input: { topic: "art" },
    });
    expect(result.output.count).toBe(3);
    expect(result.reservationId).toBeTruthy();
    await expect(gateway.invoke({ toolId: "research.scan", workspaceId: workspace.id, actorUserId: "owner-daniela", idempotencyKey: "k-5", approvedByOwner: true, prepaidWalletVerified: true, input: { topic: "art" } })).rejects.toThrow(ConflictError);
    expect(dispatches).toBe(1);
  });
});
