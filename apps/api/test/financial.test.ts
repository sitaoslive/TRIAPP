import { afterEach, describe, expect, it } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { BudgetPolicyError, ConflictError } from "../src/errors/app-error.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

describe("WP-2C: FinancialGovernor (Prepaid-Only Controls)", () => {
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
    const { workspace } = await workspaces.createWorkspace({
      slug: "fin-ws",
      name: "Finance WS",
      ownerUserId: "owner-1",
    });
    const governor = new FinancialGovernor(db, true);
    return { workspace, governor };
  }

  it("fails closed when no policy exists, cost is unknown, or prepaid wallet is unverified", async () => {
    const { workspace, governor } = await setup();

    // No policy yet
    await expect(
      governor.reserveBudget({
        workspaceId: workspace.id,
        idempotencyKey: "req-1",
        provider: "neokens",
        estimatedCostCents: 10,
        prepaidWalletVerified: true,
      }),
    ).rejects.toThrow(BudgetPolicyError);

    // Global TRINITY_PREPAID_ONLY=true blocks disabling prepaidOnly
    await expect(
      governor.setPolicy({
        workspaceId: workspace.id,
        prepaidOnly: false,
        dailyCapCents: 50,
        weeklyCapCents: 300,
        monthlyCapCents: 1000,
      }),
    ).rejects.toThrow(BudgetPolicyError);

    await governor.setPolicy({
      workspaceId: workspace.id,
      prepaidOnly: true,
      dailyCapCents: 50,
      weeklyCapCents: 300,
      monthlyCapCents: 1000,
    });

    // Unknown cost blocked
    await expect(
      governor.reserveBudget({
        workspaceId: workspace.id,
        idempotencyKey: "req-unknown",
        provider: "neokens",
        estimatedCostCents: null,
        prepaidWalletVerified: true,
      }),
    ).rejects.toThrow(BudgetPolicyError);

    // Unverified prepaid wallet blocked
    await expect(
      governor.reserveBudget({
        workspaceId: workspace.id,
        idempotencyKey: "req-unverified",
        provider: "neokens",
        estimatedCostCents: 10,
        prepaidWalletVerified: false,
      }),
    ).rejects.toThrow(BudgetPolicyError);
  });

  it("enforces caps, idempotency, commit, and release atomically", async () => {
    const { workspace, governor } = await setup();
    await governor.setPolicy({
      workspaceId: workspace.id,
      prepaidOnly: true,
      dailyCapCents: 50,
      weeklyCapCents: 300,
      monthlyCapCents: 1000,
    });

    const first = await governor.reserveBudget({
      workspaceId: workspace.id,
      idempotencyKey: "call-1",
      provider: "neokens",
      estimatedCostCents: 30,
      prepaidWalletVerified: true,
    });

    // Idempotent replay returns exact same reservation
    const replay = await governor.reserveBudget({
      workspaceId: workspace.id,
      idempotencyKey: "call-1",
      provider: "neokens",
      estimatedCostCents: 30,
      prepaidWalletVerified: true,
    });
    expect(replay.id).toBe(first.id);

    // Same idempotency key with different cost conflicts
    await expect(
      governor.reserveBudget({
        workspaceId: workspace.id,
        idempotencyKey: "call-1",
        provider: "neokens",
        estimatedCostCents: 40,
        prepaidWalletVerified: true,
      }),
    ).rejects.toThrow(ConflictError);

    // Exceeding daily cap (30 + 25 > 50) fails closed
    await expect(
      governor.reserveBudget({
        workspaceId: workspace.id,
        idempotencyKey: "call-2",
        provider: "neokens",
        estimatedCostCents: 25,
        prepaidWalletVerified: true,
      }),
    ).rejects.toThrow(BudgetPolicyError);

    // Releasing first reservation frees daily budget
    const released = await governor.releaseReservation(workspace.id, first.id);
    expect(released.status).toBe("released");

    const second = await governor.reserveBudget({
      workspaceId: workspace.id,
      idempotencyKey: "call-2",
      provider: "neokens",
      estimatedCostCents: 25,
      prepaidWalletVerified: true,
    });
    const committed = await governor.commitReservation(workspace.id, second.id, 18);
    expect(committed.status).toBe("committed");
    expect(committed.settledCents).toBe(18);
  });
});
