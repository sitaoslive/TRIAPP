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

  it("keeps an over-limit settlement held for reconciliation", async () => {
    const { workspace, governor } = await setup();
    await governor.setPolicy({ workspaceId: workspace.id, prepaidOnly: true, dailyCapCents: 50, weeklyCapCents: 50, monthlyCapCents: 50 });
    const input = { workspaceId: workspace.id, idempotencyKey: "overage", provider: "synthetic", estimatedCostCents: 10, prepaidWalletVerified: true };
    const reservation = await governor.reserveBudget(input);
    await expect(governor.commitReservation(workspace.id, reservation.id, 11)).rejects.toThrow(BudgetPolicyError);
    const replay = await governor.reserveBudget(input);
    expect(replay.status).toBe("held");
  });

  it("does not reuse verified prepaid balance for multiple reservations", async () => {
    const { workspace, governor } = await setup();
    await governor.setPolicy({ workspaceId: workspace.id, prepaidOnly: true, dailyCapCents: 500, weeklyCapCents: 500, monthlyCapCents: 500 });
    governor.registerVerifiedPrepaidWallet("synthetic", 100);
    const input = { workspaceId: workspace.id, provider: "synthetic", estimatedCostCents: 60, prepaidWalletVerified: true };
    const first = await governor.reserveBudget({ ...input, idempotencyKey: "wallet-first" });
    await expect(governor.reserveBudget({ ...input, provider: "SYNTHETIC", idempotencyKey: "wallet-over" })).rejects.toThrow(BudgetPolicyError);
    await governor.commitReservation(workspace.id, first.id, 50);
    await expect(governor.reserveBudget({ ...input, idempotencyKey: "wallet-after-settlement" })).rejects.toThrow(BudgetPolicyError);
    const remaining = await governor.reserveBudget({ ...input, estimatedCostCents: 50, idempotencyKey: "wallet-remainder", rejectReplay: true });
    await expect(governor.reserveBudget({ ...input, estimatedCostCents: 50, idempotencyKey: "wallet-remainder", rejectReplay: true })).rejects.toThrow(ConflictError);
    await governor.releaseReservation(workspace.id, remaining.id);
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

  it("prevents concurrent overspend above USD $5/day and isolates workspace budgets", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const governor = new FinancialGovernor(db, true);

    const wsA = await workspaces.createWorkspace({
      slug: "trinity-studio",
      name: "Trinity Studio",
      ownerUserId: "owner-1",
    });
    const wsB = await workspaces.createWorkspace({
      slug: "atome-art",
      name: "Atomé Art",
      ownerUserId: "owner-1",
    });

    await governor.setPolicy({
      workspaceId: wsA.workspace.id,
      prepaidOnly: true,
      dailyCapCents: 500, // Section 16: USD $5/day prepaid ceiling
      weeklyCapCents: 3500,
      monthlyCapCents: 15000,
    });
    await governor.setPolicy({
      workspaceId: wsB.workspace.id,
      prepaidOnly: true,
      dailyCapCents: 200,
      weeklyCapCents: 1000,
      monthlyCapCents: 4000,
    });

    // Attempt 5 concurrent reservations of 200 cents each against a 500-cent daily cap -> at most 2 can succeed (400 <= 500)
    const outcomes = await Promise.allSettled(
      [1, 2, 3, 4, 5].map((i) =>
        governor.reserveBudget({
          workspaceId: wsA.workspace.id,
          idempotencyKey: `conc-${i}`,
          provider: "neokens",
          estimatedCostCents: 200,
          prepaidWalletVerified: true,
        }),
      ),
    );

    const succeeded = outcomes.filter((o) => o.status === "fulfilled");
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(succeeded).toHaveLength(2);
    expect(rejected).toHaveLength(3);

    // Workspace B can reserve up to the remaining 100 cents under the global $5/day aggregate cap (400 + 100 = 500),
    // and attempting 200 cents across workspaces is strictly blocked by the global USD $5/day ceiling (Part 18 Section 6).
    await expect(
      governor.reserveBudget({
        workspaceId: wsB.workspace.id,
        idempotencyKey: "wsb-over-global",
        provider: "neokens",
        estimatedCostCents: 200,
        prepaidWalletVerified: true,
      }),
    ).rejects.toThrow(/Global aggregate daily ceiling/);

    const wsBRes = await governor.reserveBudget({
      workspaceId: wsB.workspace.id,
      idempotencyKey: "wsb-1",
      provider: "neokens",
      estimatedCostCents: 100,
      prepaidWalletVerified: true,
    });
    expect(wsBRes.reservedCents).toBe(100);
  });
});
