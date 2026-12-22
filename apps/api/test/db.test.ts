import { afterEach, describe, expect, it } from "vitest";
import { normalizePostgresRows, UnconfiguredDatabaseClient } from "../src/db/postgres.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { DatabaseError } from "../src/errors/app-error.js";

describe("database connectivity", () => {
  it("normalizes PostgreSQL timestamps to common ISO contracts without changing JSON", () => {
    const at = new Date("2026-12-22T12:30:00Z");
    expect(normalizePostgresRows([{ at, payload: { value: "unchanged" }, nullable: null }]))
      .toEqual([{ at: at.toISOString(), payload: { value: "unchanged" }, nullable: null }]);
  });
  const openClients: SqliteDatabaseClient[] = [];

  afterEach(async () => {
    while (openClients.length > 0) {
      const client = openClients.pop();
      if (client) {
        await client.close();
      }
    }
  });

  it("verifies live SQL execution, health check, and transactional rollback", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openClients.push(db);

    const health = await db.healthCheck();
    expect(health.status).toBe("up");
    expect(health.engine).toBe("sqlite");

    await db.exec("CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT NOT NULL);");
    await db.query("INSERT INTO items (id, name) VALUES ($1, $2)", ["1", "alpha"]);

    const found = await db.query<{ id: string; name: string }>(
      "SELECT id, name FROM items WHERE id = $1",
      ["1"],
    );
    expect(found.rows).toEqual([{ id: "1", name: "alpha" }]);

    await expect(
      db.withTransaction(async (tx) => {
        await tx.query("INSERT INTO items (id, name) VALUES ($1, $2)", ["2", "rolled-back"]);
        throw new Error("force rollback");
      }),
    ).rejects.toThrow("force rollback");

    const afterRollback = await db.query<{ id: string }>("SELECT id FROM items");
    expect(afterRollback.rows).toEqual([{ id: "1" }]);
  });

  it("reports down health check after close", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    await db.close();
    const health = await db.healthCheck();
    expect(health.status).toBe("down");
  });

  it("reports unconfigured and fails closed when DATABASE_URL is absent", async () => {
    const db = new UnconfiguredDatabaseClient();
    const health = await db.healthCheck();
    expect(health.status).toBe("unconfigured");
    expect(health.engine).toBe("none");
    await expect(db.query("SELECT 1")).rejects.toThrow(DatabaseError);
  });
});
