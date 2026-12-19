import { afterEach, describe, expect, it } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { ConflictError, PolicyBlockedError } from "../src/errors/app-error.js";
import { EmergencyControlsService } from "../src/modules/control/emergency-controls.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";
import {
  CanonicalModelGateway,
  type ModelProviderAdapter,
} from "../src/modules/providers/model-gateway.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

describe("WP-4C: CanonicalModelGateway (Sections 22 & 32)", () => {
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
    const gateway = new CanonicalModelGateway({ financial, emergency });

    const { workspace } = await workspaces.createWorkspace({
      slug: "gateway-ws",
      name: "Gateway WS",
      ownerUserId: "daniela",
    });
    await financial.setPolicy({
      workspaceId: workspace.id,
      prepaidOnly: true,
      dailyCapCents: 500,
      weeklyCapCents: 3500,
      monthlyCapCents: 15000,
    });
    return { workspace, emergency, gateway };
  }

  it("fails closed when no verified catalogue model exists and selects lowest-cost verified model", async () => {
    const { workspace, emergency, gateway } = await setup();

    // No adapters registered -> fails closed
    await expect(
      gateway.execute({
        workspaceId: workspace.id,
        idempotencyKey: "m-0",
        tier: "routine",
        maxCostCents: 10,
        maxOutputTokens: 128,
        prompt: "Summarize KPIs",
        prepaidWalletVerified: true,
      }),
    ).rejects.toThrow(PolicyBlockedError);

    // Register test-double adapter with one unverified and two verified models
    let dispatches = 0;
    const testAdapter: ModelProviderAdapter = {
      provider: "neokens",
      async healthCheck() {
        return { healthy: true };
      },
      listVerifiedModels() {
        return [
          {
            provider: "neokens",
            modelId: "unverified-cheap",
            tier: "routine",
            supportsTools: true,
            supportsStructuredOutput: true,
            maxCostCentsPerCall: 1,
            catalogueVerified: false,
          },
          {
            provider: "neokens",
            modelId: "verified-economy",
            tier: "routine",
            supportsTools: false,
            supportsStructuredOutput: true,
            maxCostCentsPerCall: 2,
            catalogueVerified: true,
          },
          {
            provider: "neokens",
            modelId: "verified-tools",
            tier: "routine",
            supportsTools: true,
            supportsStructuredOutput: true,
            maxCostCentsPerCall: 5,
            catalogueVerified: true,
          },
        ];
      },
      async invoke(req) {
        dispatches++;
        return { text: `ok:${req.modelId}`, actualCostCents: 2 };
      },
    };
    gateway.registerAdapter(testAdapter);

    // Selects lowest-cost verified model that satisfies tool requirement (skips unverified)
    const res = await gateway.execute({
      workspaceId: workspace.id,
      idempotencyKey: "m-1",
      tier: "routine",
      requireTools: true,
      maxCostCents: 10,
      maxOutputTokens: 128,
      prompt: "Check status",
      prepaidWalletVerified: true,
    });
    expect(res.modelId).toBe("verified-tools");
    expect(res.actualCostCents).toBe(2);
    await expect(gateway.execute({ workspaceId: workspace.id, idempotencyKey: "m-1", tier: "routine", requireTools: true, maxCostCents: 10, maxOutputTokens: 128, prompt: "Check status", prepaidWalletVerified: true })).rejects.toThrow(ConflictError);
    expect(dispatches).toBe(1);

    // Provider emergency halt blocks execution deterministically
    await emergency.setControl({
      scopeType: "provider",
      scopeId: "neokens",
      halted: true,
      reason: "Provider rate limit anomaly",
      updatedBy: "daniela",
    });

    await expect(
      gateway.execute({
        workspaceId: workspace.id,
        idempotencyKey: "m-2",
        tier: "routine",
        maxCostCents: 10,
        maxOutputTokens: 128,
        prompt: "Check status again",
        prepaidWalletVerified: true,
      }),
    ).rejects.toThrow(PolicyBlockedError);
  });
});
