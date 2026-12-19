import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PostgresDatabaseClient } from "../../apps/api/src/db/postgres.js";
import { FinancialGovernor } from "../../apps/api/src/modules/financial/financial-governor.js";
import { WorkspaceService } from "../../apps/api/src/modules/workspaces/workspace-service.js";

const connectionString = process.env.DATABASE_URL;
assert(connectionString);
const target = new URL(connectionString);
assert.equal(target.hostname, "db");
assert.equal(target.pathname, "/triapp_sandbox");
const clients = [new PostgresDatabaseClient({ connectionString }), new PostgresDatabaseClient({ connectionString })];
const testIds: string[] = [];
try {
  const workspaces = await Promise.all(clients.map((db) => new WorkspaceService(db).createWorkspace({
    slug: "sandbox-" + randomUUID(), name: "Synthetic test workspace", ownerUserId: "sandbox-owner",
  })));
  testIds.push(...workspaces.map(w => w.workspace.id));
  const governors = clients.map((db) => new FinancialGovernor(db, true, 1, true));
  for (let i = 0; i < governors.length; i++) {
    await governors[i]!.setPolicy({ workspaceId: workspaces[i]!.workspace.id, prepaidOnly: true, dailyCapCents: 1, weeklyCapCents: 1, monthlyCapCents: 1 });
    governors[i]!.registerVerifiedPrepaidWallet("synthetic", 1);
  }
  const outcomes = await Promise.allSettled(governors.map((governor, i) => governor.reserveBudget({
    workspaceId: workspaces[i]!.workspace.id, idempotencyKey: "race", provider: "synthetic", estimatedCostCents: 1, prepaidWalletVerified: false,
  })));
  assert.equal(outcomes.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(outcomes.filter((result) => result.status === "rejected").length, 1);
  const row = await clients[0]!.query("SELECT SUM(reserved_cents) AS total FROM budget_reservations WHERE status = 'held'");
  assert.equal(Number(row.rows[0]?.total), 1);
  const winnerIndex = outcomes.findIndex(result => result.status === "fulfilled");
  const winner = outcomes[winnerIndex];
  assert(winner?.status === "fulfilled");
  const winningWorkspace = workspaces[winnerIndex]!.workspace.id;
  await assert.rejects(governors[1 - winnerIndex]!.commitReservation(workspaces[1 - winnerIndex]!.workspace.id, winner.value.id, 1));
  const settlements = await Promise.allSettled([
    governors[0]!.commitReservation(winningWorkspace, winner.value.id, 1),
    governors[1]!.commitReservation(winningWorkspace, winner.value.id, 1),
  ]);
  assert.equal(settlements.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(settlements.filter(result => result.status === "rejected").length, 1);
  console.log("PostgreSQL cross-replica global budget, tenant isolation and settlement race: passed");
} finally {
  try {
    for (const id of testIds) await clients[0]!.query("DELETE FROM workspaces WHERE id = $1", [id]);
  } finally {
    await Promise.all(clients.map((db) => db.close()));
  }
}
