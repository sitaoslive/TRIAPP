import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

// Ported from historical PR #11 (v5-profit-hardening.test.ts): monthly
// milestones use Colombia month-to-date verified profit, not lifetime.
describe("old-PR gap-fill: monthly profit milestones (PR #11)", () => {
  const clients: SqliteDatabaseClient[] = [];
  afterEach(async () => {
    for (const db of clients.splice(0)) await db.close();
  });

  it("uses Colombia month-to-date rather than lifetime profit for monthly goals", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const app = buildApiApplication({
      db,
      logger: createLogger("error"),
      config: loadConfig({ NODE_ENV: "test" }),
    });
    const ws = (
      await app.services.workspaces.createWorkspace({
        slug: "gapfill-monthly",
        name: "gapfill-monthly",
        ownerUserId: "owner",
      })
    ).workspace;
    const add = async (ref: string, cents: number, timestamp: string) => {
      await db.query(
        "INSERT INTO financial_transactions (id, workspace_id, category, amount_cents, currency, external_ref, verified, occurred_at) VALUES ($1, $2, 'collected_revenue', $3, 'USD', $4, TRUE, $5)",
        [ref, ws.id, cents, ref, timestamp],
      );
    };
    // 2026-12-01T04:59:59Z is still November in America/Bogota (UTC-5);
    // 05:00:00Z is the first instant of the Colombia reporting month.
    await add("prior", 200000, "2026-12-01T04:59:59.000Z");
    await add("current", 3000, "2026-12-01T05:00:00.000Z");
    await add("future", 500000, "2026-12-25T00:00:00.000Z");
    const report = await app.services.wealthExpansion.getWealthCenterReport({
      workspaceId: ws.id,
      actorUserId: "owner",
      now: new Date("2026-12-20T12:00:00Z"),
    });
    expect(report.verifiedFinancials.netProfitCents).toBe(203000);
    expect(report.monthlyVerifiedProfitCents).toBe(3000);
    expect(report.monthlyPeriod).toEqual({
      fromUtc: "2026-12-01T05:00:00.000Z",
      throughUtc: "2026-12-20T12:00:00.000Z",
      timezone: "America/Bogota",
    });
    expect(report.milestones[0]?.achieved).toBe(true);
    expect(report.milestones[1]).toMatchObject({ achieved: false, remainingGapCents: 97000 });
  });
});
