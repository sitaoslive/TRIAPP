#!/usr/bin/env node
/**
 * PHASE3-B ephemeral PostgreSQL verification (A-010/A-019/D-011).
 * Applies all migrations to a THROWAWAY database, re-applies the newest
 * (idempotency), then proves: shared rate-limit atomicity under
 * concurrency (built PostgresRateLimitStore from apps/api/dist),
 * public-duplicate reconciliation verdicts, and that the gated contract
 * drop REFUSES without the owner flag (drop itself is never executed).
 *
 * Safety rails (fail-closed): PHASE3_DB_EPHEMERAL=1 + PHASE3_DB_ADMIN_URL,
 * database name must contain ephemeral|test|sandbox, fresh triapp schema.
 * Usage: npm run build && PHASE3_DB_EPHEMERAL=1 \
 *   PHASE3_DB_ADMIN_URL=postgres://postgres@127.0.0.1:PORT/triapp_ephemeral \
 *   node scripts/phase3-pg-verify.mjs
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { evaluateReconciliation } from "./public-duplicate-reconcile.mjs";
import { analyzeSchema } from "./phase2-db-schema-check.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

const url = process.env.PHASE3_DB_ADMIN_URL;
if (process.env.PHASE3_DB_EPHEMERAL !== "1" || !url) {
  console.error("BLOCKED: set PHASE3_DB_EPHEMERAL=1 and PHASE3_DB_ADMIN_URL (throwaway DB only).");
  process.exit(2);
}
const dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
if (!/(ephemeral|test|sandbox)/i.test(dbName)) {
  console.error(`BLOCKED: database "${dbName}" does not look ephemeral/test/sandbox.`);
  process.exit(2);
}
const storePath = resolve(repoRoot, "apps/api/dist/modules/security/rate-limit-store.js");
if (!existsSync(storePath)) {
  console.error("BLOCKED: apps/api/dist missing; run npm run build first.");
  process.exit(2);
}
const { PostgresRateLimitStore } = await import(storePath);

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const existing = await client.query(
    "SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='triapp' AND c.relkind='r'",
  );
  if (existing.rows[0].n > 0) {
    console.error("BLOCKED: triapp schema already has tables; use a fresh ephemeral DB.");
    process.exit(2);
  }
  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN NOBYPASSRLS; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN NOBYPASSRLS; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
    END $$;
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $fn$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $fn$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
  `);
  const migrationsDir = resolve(repoRoot, "supabase/migrations");
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    await client.query("BEGIN");
    await client.query(readFileSync(resolve(migrationsDir, file), "utf8"));
    await client.query("COMMIT");
  }
  record(`apply ${files.length} migrations`, true);
  const latest = files[files.length - 1];
  await client.query(readFileSync(resolve(migrationsDir, latest), "utf8"));
  record(`re-apply ${latest} (idempotent)`, true);

  const tables = await client.query(
    "SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='triapp' AND c.relkind='r'",
  );
  const schema = analyzeSchema(repoRoot);
  record("canonical static schema valid", schema.errors.length === 0 && schema.warnings.length === 0);
  const expectedTables = schema.inventory.triappTables;
  record("live ephemeral table count matches canonical migrations", tables.rows[0].n === expectedTables, `expected ${expectedTables}, got ${tables.rows[0].n}`);

  // A-019: concurrent hits against the real store SQL.
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  const db = {
    engine: "postgres",
    async query(sql, params = []) {
      const r = await pool.query(sql, [...params]);
      return { rows: r.rows, rowCount: r.rowCount ?? r.rows.length };
    },
  };
  // search_path: store uses unqualified table like the API client.
  await pool.query("SET search_path = triapp");
  const store = new PostgresRateLimitStore({
    async query(sql, params = []) {
      const c = await pool.connect();
      try {
        await c.query("SET search_path = triapp");
        const r = await c.query(sql, [...params]);
        return { rows: r.rows, rowCount: r.rowCount ?? r.rows.length };
      } finally {
        c.release();
      }
    },
  });
  void db;
  const now = Date.now();
  const decisions = await Promise.all(
    Array.from({ length: 20 }, () => store.hit("api:principal:test", 5, 60_000, now)),
  );
  const allowed = decisions.filter((d) => d.allowed).length;
  record("rate-limit atomicity: 20 concurrent, limit 5", allowed === 5, `allowed=${allowed}`);
  const afterWindow = await store.hit("api:principal:test", 5, 60_000, now + 61_000);
  record("rate-limit window reset", afterWindow.allowed && afterWindow.count === 1);
  const pruned = await store.pruneExpired(now + 200_000);
  record("rate-limit prune expired", pruned >= 1, `pruned=${pruned}`);
  await pool.end();

  // A-010: reconciliation on the ephemeral inventory (legacy mirrors empty).
  const inv = await client.query(
    "SELECT table_name, legacy_rls_enabled, anon_can_select, authenticated_can_select, canonical_estimated_rows FROM triapp.public_duplicate_inventory ORDER BY table_name",
  );
  record("public_duplicate_inventory rows", inv.rows.length === 18, `got ${inv.rows.length}`);
  const rows = [];
  for (const r of inv.rows) {
    const legacy = await client.query(`SELECT count(*)::bigint AS n FROM public."${r.table_name}"`);
    rows.push({
      table_name: r.table_name, legacy_rows: Number(legacy.rows[0].n), canonical_rows: 0,
      legacy_columns: [], canonical_columns: [],
      legacy_rls_enabled: r.legacy_rls_enabled,
      anon_can_select: r.anon_can_select, authenticated_can_select: r.authenticated_can_select,
    });
  }
  const report = evaluateReconciliation(rows);
  record("reconciliation verdict reconciled_empty (ephemeral)", report.status === "reconciled_empty",
    `blocked=${report.blockedCount}`);

  // A-010 gated drop must REFUSE without owner flag; mirrors remain.
  const gated = readFileSync(
    resolve(repoRoot, "supabase/contract/20261221_public_duplicate_drop.sql.gated"), "utf8",
  );
  let refused = false;
  try {
    await client.query(gated);
  } catch (err) {
    refused = /gate closed/.test(err.message);
    await client.query("ROLLBACK").catch(() => undefined);
  }
  const mirrorsAfter = await client.query(
    "SELECT count(*)::int AS n FROM triapp.public_duplicate_inventory",
  );
  record("gated drop refuses without owner flag, mirrors intact",
    refused && mirrorsAfter.rows[0].n === 18);
} finally {
  await client.end().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0 ? "PHASE3 PG VERIFY PASS" : `PHASE3 PG VERIFY FAIL (${failed.length})`);
process.exit(failed.length === 0 ? 0 : 1);
