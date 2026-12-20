#!/usr/bin/env node
/**
 * PHASE2-DB static schema checker (A-010 / A-017 / A-020).
 *
 * Canonical source of truth: supabase/migrations/*.sql (schema `triapp`).
 * apps/api/src/db/schema.ts and services/python-worker/.../db.py are SQLite
 * test mirrors; this checker enforces exact table AND column-name parity
 * (including ALTER TABLE ... ADD COLUMN) so the triple schema cannot drift
 * silently. It also freezes the legacy public.* duplication (A-010: no new
 * public tables after migration 000002, mirrors must be isolated by the
 * 20261220130000 migration), verifies RLS/policy coverage and zero anon
 * grants, rejects permissive USING(true) policies in current migrations,
 * enforces non-destructive idempotent form for migrations from
 * 20261220130000 onward, and records the A-020 declared non-use of
 * Supabase Edge Functions / Realtime (storage adapter must stay
 * fail-closed).
 *
 * This is STATIC validation only. It is not RLS proof: real proof is
 * scripts/phase2-db-pg-verify.mjs against ephemeral PostgreSQL
 * (see supabase/PHASE2_DB_RUNBOOK.md).
 *
 * Usage: node scripts/phase2-db-schema-check.mjs [--json] [--strict]
 *   --strict promotes warnings (e.g. search_path public fallback in app
 *   code, owned outside the DB batch) to failures.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const LEGACY_PUBLIC_FREEZE_AFTER = "20261218000002";
const STRICT_MIGRATION_FROM = "20261220130000";

function parseCreateTables(sql, pattern) {
  const tables = new Map();
  const duplicates = [];
  let match;
  const regex = new RegExp(pattern, "gi");
  while ((match = regex.exec(sql)) !== null) {
    const name = match[1].toLowerCase();
    const open = sql.indexOf("(", match.index + match[0].length - 1);
    if (open === -1) continue;
    let depth = 0;
    let close = open;
    for (; close < sql.length; close += 1) {
      if (sql[close] === "(") depth += 1;
      else if (sql[close] === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const body = sql.slice(open + 1, close);
    const parts = [];
    let current = "";
    depth = 0;
    for (const ch of body) {
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      if (ch === "," && depth === 0) {
        parts.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
    parts.push(current);
    const columns = [];
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const word = trimmed.split(/\s+/)[0].replace(/"/g, "").toLowerCase();
      if (["primary", "unique", "check", "foreign", "constraint", "exclude", "like"].includes(word)) continue;
      columns.push(word);
    }
    if (tables.has(name)) duplicates.push(name);
    tables.set(name, columns);
  }
  return { tables, duplicates };
}

export function analyzeSchema(repoRoot) {
  const errors = [];
  const warnings = [];
  const migrationsDir = resolve(repoRoot, "supabase", "migrations");
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();

  // 1. Migration naming / order.
  const prefixes = new Set();
  for (const file of files) {
    const m = /^(\d{14})_[a-z0-9_]+\.sql$/.exec(file);
    if (!m) errors.push(`migration filename not <14-digit>_<snake_case>.sql: ${file}`);
    else if (prefixes.has(m[1])) errors.push(`duplicate migration timestamp prefix: ${m[1]}`);
    else prefixes.add(m[1]);
  }
  const sorted = [...files].sort();
  if (JSON.stringify(files) !== JSON.stringify(sorted)) errors.push("migrations not in lexical order");

  const perFile = files.map((file) => ({
    file,
    sql: readFileSync(resolve(migrationsDir, file), "utf8"),
  }));
  const combined = perFile.map((f) => f.sql).join("\n\n");

  // 2. Canonical triapp tables + legacy public mirrors (A-010 freeze).
  const triapp = parseCreateTables(combined, "CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?triapp\\.([a-z_][a-z0-9_]*)");
  const pub = parseCreateTables(combined, "CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?public\\.([a-z_][a-z0-9_]*)");
  for (const dup of triapp.duplicates) errors.push(`duplicate CREATE TABLE triapp.${dup}`);
  for (const name of pub.tables.keys()) {
    if (!triapp.tables.has(name)) errors.push(`public.${name} has no canonical triapp.${name} mirror`);
  }
  for (const { file, sql } of perFile) {
    if (file.slice(0, 14) > LEGACY_PUBLIC_FREEZE_AFTER && /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\./i.test(sql)) {
      errors.push(`${file}: creates public.* table after legacy freeze (A-010); use triapp.*`);
    }
    if (/ALTER\s+PUBLICATION\s+supabase_realtime\s+ADD/i.test(sql)) {
      errors.push(`${file}: adds table to supabase_realtime (A-020 declared non-use; SSE is canonical)`);
    }
    if (/GRANT\s+[^;]*\bTO\s+anon\b/i.test(sql)) {
      errors.push(`${file}: GRANT ... TO anon is forbidden`);
    }
    // Permissive policies only tolerated in superseded legacy migrations
    // (dropped wholesale by 20261220130000); current migrations must not add any.
    if (file.slice(0, 14) >= STRICT_MIGRATION_FROM && /USING\s*\(\s*true\s*\)|WITH\s+CHECK\s*\(\s*true\s*\)/i.test(sql)) {
      errors.push(`${file}: permissive USING(true)/WITH CHECK(true) policy`);
    }
    // Non-destructive + idempotent form for current migrations.
    if (file.slice(0, 14) >= STRICT_MIGRATION_FROM) {
      if (/DROP\s+(TABLE|COLUMN|SCHEMA|DATABASE)\b/i.test(sql)) errors.push(`${file}: destructive DROP in strict migration`);
      if (/^\s*TRUNCATE\s+(TABLE\s+)?[a-z_"]/im.test(sql)) errors.push(`${file}: TRUNCATE statement in strict migration`);
      if (/DELETE\s+FROM/i.test(sql)) errors.push(`${file}: DELETE FROM in strict migration`);
      for (const m of sql.matchAll(/CREATE\s+(TABLE|INDEX|UNIQUE\s+INDEX)\s+(?!IF\s+NOT\s+EXISTS)/gi)) {
        errors.push(`${file}: CREATE ${m[1]} without IF NOT EXISTS (not idempotent)`);
      }
      for (const m of sql.matchAll(/CREATE\s+VIEW\s+(?!OR\s+REPLACE)/gi)) {
        void m;
        errors.push(`${file}: CREATE VIEW without OR REPLACE (not idempotent)`);
      }
    }
  }
  const isolation = perFile.find((f) => f.file.startsWith(STRICT_MIGRATION_FROM));
  if (!isolation) {
    errors.push(`missing ${STRICT_MIGRATION_FROM} public-duplicate isolation migration (A-010)`);
  } else {
    if (!/is_workspace_member/.test(isolation.sql)) errors.push("isolation migration lacks SECURITY DEFINER membership helper");
    if (!/public_duplicate_inventory/.test(isolation.sql)) errors.push("isolation migration lacks public_duplicate_inventory view");
    if (!/ENABLE ROW LEVEL SECURITY/.test(isolation.sql)) errors.push("isolation migration does not enable RLS on public mirrors");
  }

  // ALTER TABLE ... ADD COLUMN extends the canonical column set.
  const canonicalColumns = new Map([...triapp.tables].map(([k, v]) => [k, new Set(v)]));
  for (const m of combined.matchAll(/ALTER\s+TABLE\s+triapp\.([a-z_][a-z0-9_]*)\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)/gi)) {
    const set = canonicalColumns.get(m[1].toLowerCase());
    if (!set) errors.push(`ADD COLUMN on unknown triapp.${m[1]}`);
    else set.add(m[2].toLowerCase());
  }

  // 3. Triple-schema parity: tables + columns (A-017).
  const mirrors = [
    ["apps/api/src/db/schema.ts", "CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+([a-z_][a-z0-9_]*)"],
    ["services/python-worker/src/triapp_worker/db.py", "CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+([a-z_][a-z0-9_]*)"],
  ];
  for (const [rel, pattern] of mirrors) {
    const content = readFileSync(resolve(repoRoot, rel), "utf8");
    const mirror = parseCreateTables(content, pattern);
    for (const dup of mirror.duplicates) errors.push(`${rel}: duplicate CREATE TABLE ${dup}`);
    for (const name of canonicalColumns.keys()) {
      if (!mirror.tables.has(name)) errors.push(`${rel}: missing table ${name} (canonical triapp.${name})`);
    }
    for (const [name, columns] of mirror.tables) {
      const canonical = canonicalColumns.get(name);
      if (!canonical) {
        errors.push(`${rel}: table ${name} not in canonical migrations`);
        continue;
      }
      const mirrorSet = new Set(columns);
      for (const col of canonical) if (!mirrorSet.has(col)) errors.push(`${rel}: ${name} missing column ${col}`);
      for (const col of mirrorSet) if (!canonical.has(col)) errors.push(`${rel}: ${name} has extra column ${col} not in migrations`);
    }
  }

  // 3b. Index parity (A-017/D-017): mirror index names must equal the
  // canonical triapp index set (generated by generate-schema-mirrors.mjs;
  // legacy public.* indexes are not canonical and must not leak in).
  const canonicalIndexes = new Set(
    [...combined.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z0-9_]*)\s+ON\s+triapp\./gi)]
      .map((m) => m[1].toLowerCase()),
  );
  for (const [rel] of mirrors) {
    const content = readFileSync(resolve(repoRoot, rel), "utf8");
    const mirrorIndexes = new Set(
      [...content.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z0-9_]*)\s+ON\s+(?!triapp\.|public\.)/gi)]
        .map((m) => m[1].toLowerCase()),
    );
    for (const name of canonicalIndexes) {
      if (!mirrorIndexes.has(name)) errors.push(`${rel}: missing generated index ${name} (run scripts/generate-schema-mirrors.mjs)`);
    }
    for (const name of mirrorIndexes) {
      if (!canonicalIndexes.has(name)) errors.push(`${rel}: index ${name} not in canonical migrations`);
    }
  }

  // 4. RLS + policy coverage (explicit or dynamic all-tables loop).
  const dynamicRls = /FROM pg_class[\s\S]{0,400}ENABLE ROW LEVEL SECURITY/.test(combined)
    || /ALTER TABLE triapp\.%I ENABLE ROW LEVEL SECURITY/.test(combined);
  const rlsEnabled = new Set(
    [...combined.matchAll(/ALTER\s+TABLE\s+triapp\.([a-z_][a-z0-9_]*)\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/gi)]
      .map((m) => m[1].toLowerCase()),
  );
  const policyTables = new Set(
    [...combined.matchAll(/CREATE\s+POLICY\s+[^\n;]+?\s+ON\s+triapp\.([a-z_][a-z0-9_]*)/gi)]
      .map((m) => m[1].toLowerCase()),
  );
  const dynamicPolicy = /CREATE POLICY workspace_member_all ON triapp\.%I/.test(combined);
  for (const name of triapp.tables.keys()) {
    if (!dynamicRls && !rlsEnabled.has(name)) errors.push(`triapp.${name}: RLS not enabled`);
    if (!dynamicPolicy && !policyTables.has(name)
      && !["emergency_controls", "feature_flags", "mcp_servers", "model_registry", "prepaid_wallets", "rate_limit_buckets"].includes(name)) {
      errors.push(`triapp.${name}: no RLS policy (and not a declared global table)`);
    }
  }

  // 5. A-010 residual: app search_path fallback to public (owned by app
  //    batches; warning here, failure under --strict).
  for (const rel of ["apps/api/src/db/postgres.ts", "services/python-worker/src/triapp_worker/db.py"]) {
    const content = readFileSync(resolve(repoRoot, rel), "utf8");
    if (/search_path=\$\{schema\},public|search_path=\{schema\},public/.test(content)) {
      warnings.push(`${rel}: search_path falls back to public (A-010 residual; canonical schema is triapp only)`);
    }
  }

  // 6. A-020 declared non-use + fail-closed storage.
  const edgeDir = resolve(repoRoot, "supabase", "functions");
  const edgeFunctionsPresent = existsSync(edgeDir) && readdirSync(edgeDir).length > 0;
  if (edgeFunctionsPresent) {
    warnings.push("supabase/functions present: Edge Functions no longer declared non-use; update PHASE2_DB_RUNBOOK.md");
  }
  const storageAdapter = resolve(repoRoot, "apps/api/src/modules/integrations/storage-adapter.ts");
  if (!existsSync(storageAdapter)) {
    errors.push("A-020: storage adapter missing (apps/api/src/modules/integrations/storage-adapter.ts)");
  } else {
    const content = readFileSync(storageAdapter, "utf8");
    if (!/BlockedStorageAdapter/.test(content) || !/blockedUnconfigured/.test(content)) {
      errors.push("A-020: storage adapter lacks fail-closed blocked state");
    }
  }

  return {
    errors,
    warnings,
    inventory: {
      migrations: files.length,
      canonicalSchema: "triapp",
      triappTables: triapp.tables.size,
      triappIndexes: canonicalIndexes.size,
      legacyPublicMirrors: [...pub.tables.keys()].sort(),
      edgeFunctionsPresent,
      realtime: "declared non-use (SSE /v1/events/stream canonical)",
      storage: "Supabase Storage adapter, fail-closed when unconfigured",
    },
  };
}

/** A-017: single-source catalog derived from canonical migrations. */
export function buildSchemaCatalog(repoRoot) {
  const { inventory, errors } = analyzeSchema(repoRoot);
  const migrationsDir = resolve(repoRoot, "supabase", "migrations");
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  const combined = files.map((f) => readFileSync(resolve(migrationsDir, f), "utf8")).join("\n\n");
  const triapp = parseCreateTables(combined, "CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?triapp\\.([a-z_][a-z0-9_]*)");
  const columns = new Map([...triapp.tables].map(([k, v]) => [k, new Set(v)]));
  for (const m of combined.matchAll(/ALTER\s+TABLE\s+triapp\.([a-z_][a-z0-9_]*)\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)/gi)) {
    columns.get(m[1].toLowerCase())?.add(m[2].toLowerCase());
  }
  return {
    generatedBy: "scripts/phase2-db-schema-check.mjs --write-catalog",
    canonicalSource: "supabase/migrations/*.sql (schema triapp)",
    mirrors: ["apps/api/src/db/schema.ts", "services/python-worker/src/triapp_worker/db.py"],
    migrations: files,
    tableCount: inventory.triappTables,
    indexCount: inventory.triappIndexes,
    legacyPublicMirrors: inventory.legacyPublicMirrors,
    tables: Object.fromEntries(
      [...columns.entries()].sort(([a], [b]) => a.localeCompare(b))
        .map(([name, cols]) => [name, [...cols].sort()]),
    ),
    schemaCheckErrors: errors,
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const result = analyzeSchema(repoRoot);
  const strict = process.argv.includes("--strict");
  if (process.argv.includes("--write-catalog")) {
    const { writeFileSync, mkdirSync } = await import("node:fs");
    const out = resolve(repoRoot, "docs/integrity/SCHEMA_CATALOG.generated.json");
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(buildSchemaCatalog(repoRoot), null, 2)}\n`);
    console.log(JSON.stringify({ status: "catalog_written", file: "docs/integrity/SCHEMA_CATALOG.generated.json" }));
  } else if (process.argv.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`migrations=${result.inventory.migrations} triapp_tables=${result.inventory.triappTables} legacy_public_mirrors=${result.inventory.legacyPublicMirrors.length}`);
    for (const w of result.warnings) console.log(`WARN  ${w}`);
    for (const e of result.errors) console.log(`ERROR ${e}`);
    console.log(result.errors.length === 0 ? "SCHEMA CHECK PASS (static only; RLS proof = phase2-db-pg-verify)" : "SCHEMA CHECK FAIL");
  }
  if (result.errors.length > 0 || (strict && result.warnings.length > 0)) process.exitCode = 1;
}
