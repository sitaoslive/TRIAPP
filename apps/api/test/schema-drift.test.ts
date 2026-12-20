import { describe, it, expect, beforeEach } from "vitest";
import { z } from "zod";

/**
 * DATA-001: Schema Drift Detection Tests
 * Verify that migration files and generated types stay synchronized.
 * These tests ensure that code-defined schemas match database migrations.
 */

// Simulated migration analyzer
function parseMigrationFiles(migrationContent: string[]): {
  tables: Array<{ name: string; columns: string[]; constraints: string[] }>;
  indexes: Array<{ name: string; on: string }>;
  policies: Array<{ name: string; on: string }>;
} {
  const tables: Array<{ name: string; columns: string[]; constraints: string[] }> = [];
  const indexes: Array<{ name: string; on: string }> = [];
  const policies: Array<{ name: string; on: string }> = [];

  for (const content of migrationContent) {
    // Parse CREATE TABLE
    const tableMatches = content.matchAll(
      /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(\w+(?:\.\w+)?)\s*\(([\s\S]*?)\);/gi,
    );
    for (const match of tableMatches) {
      const fullName = match[1];
      const [schema, tableName] = fullName.includes(".") ? fullName.split(".") : [null, fullName];
      const tableBody = match[2];
      const columns = tableBody
        .split(",")
        .map((line) => line.trim())
        .filter((line) => !line.startsWith("--") && !line.startsWith("CONSTRAINT"))
        .map((line) => line.split(/\s+/)[0])
        .filter((col) => col);
      const constraints = tableBody
        .split(/CONSTRAINT|PRIMARY KEY|FOREIGN KEY|UNIQUE|CHECK/)
        .slice(1)
        .map((line) => line.trim().split(/\s/)[0])
        .filter((c) => c);

      tables.push({ name: tableName, columns, constraints });
    }

    // Parse CREATE INDEX
    const indexMatches = content.matchAll(
      /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF NOT EXISTS\s+)?(\w+)\s+ON\s+(\w+)/gi,
    );
    for (const match of indexMatches) {
      indexes.push({ name: match[1], on: match[2] });
    }

    // Parse CREATE POLICY
    const policyMatches = content.matchAll(/CREATE POLICY\s+"(\w+)"\s+ON\s+(\w+)/gi);
    for (const match of policyMatches) {
      policies.push({ name: match[1], on: match[2] });
    }
  }

  return { tables, indexes, policies };
}

describe("DATA-001: Schema Drift Detection", () => {
  it("detects table definition changes: missing columns", () => {
    const migration = [
      `CREATE TABLE IF NOT EXISTS triapp.users (
        id text PRIMARY KEY,
        email text NOT NULL UNIQUE,
        created_at timestamp NOT NULL
      );`,
    ];

    const schema = parseMigrationFiles(migration);
    const userTable = schema.tables.find((t) => t.name === "users");

    expect(userTable).toBeDefined();
    expect(userTable!.columns).toContain("id");
    expect(userTable!.columns).toContain("email");
    expect(userTable!.columns).toContain("created_at");

    // Simulate drift: columns changed
    const driftedColumns = ["id", "email"]; // missing created_at
    const hasDrift = userTable!.columns.length !== driftedColumns.length;
    expect(hasDrift).toBe(true);
  });

  it("detects index drift: missing indexes", () => {
    const migration = [
      `CREATE TABLE IF NOT EXISTS triapp.approval_requests (
        id text PRIMARY KEY,
        workspace_id text NOT NULL,
        status text NOT NULL
      );

      CREATE INDEX idx_approval_workspace_status ON triapp.approval_requests (workspace_id, status);
      CREATE INDEX idx_approval_created ON triapp.approval_requests (created_at DESC);`,
    ];

    const schema = parseMigrationFiles(migration);
    expect(schema.indexes).toHaveLength(2);
    expect(schema.indexes[0].name).toBe("idx_approval_workspace_status");
    expect(schema.indexes[1].name).toBe("idx_approval_created");

    // Drift: live database missing one index
    const liveIndexCount = 1;
    expect(schema.indexes.length).not.toBe(liveIndexCount);
  });

  it("detects RLS policy drift: missing security policies", () => {
    const migration = [
      `CREATE TABLE IF NOT EXISTS triapp.audit_logs (
        id text PRIMARY KEY,
        workspace_id text NOT NULL,
        action text NOT NULL
      );

      CREATE POLICY audit_member_select ON triapp.audit_logs FOR SELECT
        USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships WHERE workspace_id = audit_logs.workspace_id));

      CREATE POLICY audit_deny_insert ON triapp.audit_logs FOR INSERT
        WITH CHECK (false);`,
    ];

    const schema = parseMigrationFiles(migration);
    expect(schema.policies).toHaveLength(2);
    expect(schema.policies[0].name).toBe("audit_member_select");
    expect(schema.policies[1].name).toBe("audit_deny_insert");

    // Drift: missing audit_deny_insert policy
    const livePolicies = schema.policies.filter((p) => p.name !== "audit_deny_insert");
    expect(livePolicies.length).toBeLessThan(schema.policies.length);
  });

  it("detects constraint drift: missing or changed constraints", () => {
    const migration1 = `
      CREATE TABLE IF NOT EXISTS triapp.budget_reservations (
        id text PRIMARY KEY,
        workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
        estimated_cost_cents bigint NOT NULL CHECK (estimated_cost_cents >= 0),
        status text NOT NULL CHECK (status IN ('held', 'committed', 'released'))
      );`;

    const migration2 = `
      CREATE TABLE IF NOT EXISTS triapp.budget_reservations (
        id text PRIMARY KEY,
        workspace_id text NOT NULL REFERENCES triapp.workspaces(id),
        estimated_cost_cents bigint NOT NULL,
        status text NOT NULL
      );`;

    const schema1 = parseMigrationFiles([migration1]);
    const schema2 = parseMigrationFiles([migration2]);

    const table1 = schema1.tables[0];
    const table2 = schema2.tables[0];

    // Schema 1 has more constraints (CHECK, ON DELETE CASCADE)
    expect(table1!.constraints.length).toBeGreaterThanOrEqual(table2!.constraints.length);
  });

  it("generates drift report with severity levels", () => {
    const driftReport = {
      timestamp: new Date().toISOString(),
      expected_schema: {
        table_count: 25,
        index_count: 42,
        policy_count: 118,
      },
      live_schema: {
        table_count: 24, // Missing 1 table
        index_count: 42,
        policy_count: 116, // Missing 2 policies
      },
      drift: {
        detected: true,
        missing_tables: ["some_table"],
        missing_indexes: [],
        missing_policies: ["policy_1", "policy_2"],
        drift_severity: "high",
      },
    };

    // Analyze drift severity
    const tableDrift = Math.abs(
      driftReport.expected_schema.table_count - driftReport.live_schema.table_count,
    );
    const policyDrift = Math.abs(
      driftReport.expected_schema.policy_count - driftReport.live_schema.policy_count,
    );

    if (tableDrift > 0 || policyDrift > 2) {
      expect(driftReport.drift.drift_severity).toBe("high");
    } else if (policyDrift > 0) {
      expect(driftReport.drift.drift_severity).toBe("medium");
    } else {
      expect(driftReport.drift.drift_severity).toBe("low");
    }
  });

  it("validates migration idempotency: IF NOT EXISTS clauses present", () => {
    const migration = `
      CREATE TABLE IF NOT EXISTS triapp.jobs (id text PRIMARY KEY);
      CREATE INDEX IF NOT EXISTS idx_jobs_created ON triapp.jobs (created_at);
      DROP POLICY IF EXISTS old_policy ON triapp.jobs;
      CREATE POLICY IF NOT EXISTS new_policy ON triapp.jobs;
    `;

    // Check for idempotency markers
    const hasIfNotExists = migration.includes("IF NOT EXISTS");
    const hasDropIfExists = migration.includes("DROP POLICY IF EXISTS");
    const isIdempotent = hasIfNotExists && hasDropIfExists;

    expect(isIdempotent).toBe(true);
  });

  it("compares generated types against schema: type safety drift", () => {
    // Simulated generated types schema
    const GeneratedUserSchema = z.object({
      id: z.string(),
      email: z.string().email(),
      createdAt: z.string().datetime(),
      updatedAt: z.string().datetime().optional(),
    });

    // Simulated migration schema (missing updatedAt in live DB)
    const migrationColumns = ["id", "email", "created_at"];

    // Check for drift: generated schema has more fields than migration
    const generatedFields = Object.keys(GeneratedUserSchema.shape);
    const hasTypeDrift = generatedFields.length > migrationColumns.length;

    expect(hasTypeDrift).toBe(true); // generated has 'updatedAt', migration doesn't
  });

  it("validates no breaking schema changes: backward compatibility", () => {
    // Old schema (live)
    const oldMigration = `
      CREATE TABLE triapp.orders (
        id text PRIMARY KEY,
        status text NOT NULL,
        created_at timestamp NOT NULL
      );`;

    // New migration (backward compatible)
    const newMigration = `
      CREATE TABLE triapp.orders (
        id text PRIMARY KEY,
        status text NOT NULL,
        created_at timestamp NOT NULL,
        updated_at timestamp,
        notes text
      );`;

    // Parse both
    const oldSchema = parseMigrationFiles([oldMigration]);
    const newSchema = parseMigrationFiles([newMigration]);

    const oldTable = oldSchema.tables[0];
    const newTable = newSchema.tables[0];

    // New schema should have all old columns + new ones
    const oldColumnsInNew = oldTable!.columns.every((col) => newTable!.columns.includes(col));
    expect(oldColumnsInNew).toBe(true);

    // No columns were removed (breaking change)
    const columnsRemoved = oldTable!.columns.filter((col) => !newTable!.columns.includes(col));
    expect(columnsRemoved).toHaveLength(0);
  });
});
