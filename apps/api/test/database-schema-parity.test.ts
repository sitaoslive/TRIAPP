import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..", "..", "..");

function extractTables(content: string, regex: RegExp): string[] {
  const names: string[] = [];
  let match: RegExpExecArray | null = regex.exec(content);
  while (match !== null) {
    if (match[1]) {
      names.push(match[1].toLowerCase());
    }
    match = regex.exec(content);
  }
  return names;
}

describe("Database Schema & Migration 3-Way Parity + RLS Security Certification", () => {
  const migrationsDir = resolve(repoRoot, "supabase", "migrations");
  const migrationFiles = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const combinedMigrationsSql = migrationFiles
    .map((f) => readFileSync(resolve(migrationsDir, f), "utf8"))
    .join("\n\n");

  const tsSchemaContent = readFileSync(
    resolve(repoRoot, "apps", "api", "src", "db", "schema.ts"),
    "utf8",
  );
  const pySchemaContent = readFileSync(
    resolve(repoRoot, "services", "python-worker", "src", "triapp_worker", "db.py"),
    "utf8",
  );

  it("maintains exact 127-table 3-way parity across Supabase SQL migrations, TypeScript schema.ts, and Python db.py", () => {
    const migrationTables = extractTables(
      combinedMigrationsSql,
      /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?triapp\.([a-z_][a-z0-9_]*)/gi,
    );
    const tsTables = extractTables(
      tsSchemaContent,
      /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z0-9_]*)/gi,
    );
    const pyTables = extractTables(
      pySchemaContent,
      /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z0-9_]*)/gi,
    );

    const migrationSet = new Set(migrationTables);
    const tsSet = new Set(tsTables);
    const pySet = new Set(pyTables);

    // Zero duplicate CREATE TABLE definitions across migrations, TS, or Python
    expect(migrationTables.length).toBe(migrationSet.size);
    expect(tsTables.length).toBe(tsSet.size);
    expect(pyTables.length).toBe(pySet.size);

    // Exact 127 canonical triapp tables (124 + 3 nexus durable fabric/checkout reconciliation)
    expect(migrationSet.size).toBe(127);
    expect(tsSet.size).toBe(127);
    expect(pySet.size).toBe(127);

    // Exact set equality
    const sortedMigrations = [...migrationSet].sort();
    const sortedTs = [...tsSet].sort();
    const sortedPy = [...pySet].sort();

    expect(sortedTs).toEqual(sortedMigrations);
    expect(sortedPy).toEqual(sortedMigrations);
  });

  it("enables RLS and defines an authenticated policy for every triapp migration table with zero anon grants", () => {
    const migrationTables = [
      ...new Set(
        extractTables(
          combinedMigrationsSql,
          /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?triapp\.([a-z_][a-z0-9_]*)/gi,
        ),
      ),
    ];

    const rlsEnabledTables = new Set(
      extractTables(
        combinedMigrationsSql,
        /ALTER\s+TABLE\s+triapp\.([a-z_][a-z0-9_]*)\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/gi,
      ),
    );

    const policyTables = new Set(
      extractTables(
        combinedMigrationsSql,
        /CREATE\s+POLICY\s+[^\n;]+?\s+ON\s+triapp\.([a-z_][a-z0-9_]*)/gi,
      ),
    );

    // Also collect tables covered by dynamic FOREACH tbl IN ARRAY ARRAY[...] CREATE POLICY loops
    const foreachPolicyBlockRegex =
      /FOREACH\s+tbl\s+IN\s+ARRAY\s+ARRAY\[([^\]]+)\]\s+LOOP\s+EXECUTE\s+format\('DROP\s+POLICY/gi;
    let blockMatch = foreachPolicyBlockRegex.exec(combinedMigrationsSql);
    while (blockMatch !== null) {
      const arrayBody = blockMatch[1] ?? "";
      const itemRegex = /'([a-z_][a-z0-9_]*)'/gi;
      let itemMatch = itemRegex.exec(arrayBody);
      while (itemMatch !== null) {
        if (itemMatch[1]) {
          policyTables.add(itemMatch[1].toLowerCase());
        }
        itemMatch = itemRegex.exec(arrayBody);
      }
      blockMatch = foreachPolicyBlockRegex.exec(combinedMigrationsSql);
    }

    const missingRls = migrationTables.filter((t) => !rlsEnabledTables.has(t));
    // Global/platform tables (no workspace_id) are server-role only:
    // RLS enabled with NO authenticated policy is the fail-closed design
    // (same exemption list as scripts/phase2-db-schema-check.mjs).
    const globalServerOnly = new Set([
      "emergency_controls", "feature_flags", "mcp_servers",
      "model_registry", "prepaid_wallets", "rate_limit_buckets",
    ]);
    const missingPolicy = migrationTables.filter(
      (t) => !policyTables.has(t) && !globalServerOnly.has(t),
    );

    expect(missingRls).toEqual([]);
    expect(missingPolicy).toEqual([]);

    // Zero anonymous grants permitted in any migration
    expect(combinedMigrationsSql).not.toMatch(/GRANT\s+[^;\n]*\bTO\s+anon\b/i);
  });
});
