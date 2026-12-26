#!/usr/bin/env node
/**
 * PHASE2-DB ephemeral PostgreSQL verification (A-010 / A-017 / A-020).
 *
 * Applies supabase/migrations/*.sql, in order, to a THROWAWAY database,
 * re-applies the newest migration twice (idempotency), then proves RLS
 * cross-workspace denial with real roles (anon / authenticated /
 * service_role) and a Supabase-compatible auth.uid() stub.
 *
 * Safety rails (fail-closed):
 *  - Requires PHASE2_DB_EPHEMERAL=1 and PHASE2_DB_ADMIN_URL.
 *  - Database name must contain ephemeral|test|sandbox (override only via
 *    PHASE2_DB_ALLOW_DB=<exact-name>).
 *  - Refuses to run if schema `triapp` already contains tables.
 *  - Never points at production: there is no default URL.
 *
 * Usage:
 *   PHASE2_DB_EPHEMERAL=1 \
 *   PHASE2_DB_ADMIN_URL=postgres://postgres@127.0.0.1:54329/triapp_ephemeral \
 *   node scripts/phase2-db-pg-verify.mjs
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { analyzeSchema } from "./phase2-db-schema-check.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const results = [];
function record(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const url = process.env.PHASE2_DB_ADMIN_URL;
if (process.env.PHASE2_DB_EPHEMERAL !== "1" || !url) {
  console.error("BLOCKED: set PHASE2_DB_EPHEMERAL=1 and PHASE2_DB_ADMIN_URL (throwaway DB only).");
  process.exit(2);
}
const dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
if (!/(ephemeral|test|sandbox)/i.test(dbName) && process.env.PHASE2_DB_ALLOW_DB !== dbName) {
  console.error(`BLOCKED: database "${dbName}" does not look ephemeral/test/sandbox.`);
  process.exit(2);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const existing = await client.query(
    "SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='triapp' AND c.relkind='r'",
  );
  if (existing.rows[0].n > 0) {
    console.error(`BLOCKED: schema triapp already has ${existing.rows[0].n} tables; use a fresh ephemeral DB.`);
    process.exit(2);
  }

  // Supabase-compatible stubs (ephemeral DB only): roles + auth.uid().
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
  record("supabase stubs (roles + auth.uid)", true);

  const migrationsDir = resolve(repoRoot, "supabase", "migrations");
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const sql = readFileSync(resolve(migrationsDir, file), "utf8");
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("COMMIT");
      record(`apply ${file}`, true);
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      record(`apply ${file}`, false, err.message);
      throw err;
    }
  }

  // Idempotency: newest migration must be safely re-runnable.
  const newest = files[files.length - 1];
  const newestSql = readFileSync(resolve(migrationsDir, newest), "utf8");
  for (let i = 1; i <= 2; i += 1) {
    try {
      await client.query("BEGIN");
      await client.query(newestSql);
      await client.query("COMMIT");
      record(`re-apply newest migration (${newest}) #${i}`, true);
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      record(`re-apply newest migration (${newest}) #${i}`, false, err.message);
    }
  }

  const counts = await client.query(`
    SELECT
      (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='triapp' AND c.relkind='r') AS triapp_tables,
      (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r') AS public_tables,
      (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='triapp' AND c.relkind='r' AND c.relrowsecurity) AS triapp_rls,
      (SELECT count(*)::int FROM pg_policies WHERE schemaname='triapp' AND (qual='true' OR with_check='true')) AS permissive_policies
  `);
  const c = counts.rows[0];
  record("inventory", true, JSON.stringify(c));
  record("RLS enabled on every triapp table", c.triapp_rls === c.triapp_tables, `${c.triapp_rls}/${c.triapp_tables}`);
  record("zero USING(true)/WITH CHECK(true) policies in triapp", c.permissive_policies === 0);

  // Seed two workspaces / users / projects as the DB owner.
  const u1 = "11111111-1111-1111-1111-111111111111";
  const u2 = "22222222-2222-2222-2222-222222222222";
  await client.query(
    "INSERT INTO triapp.workspaces (id, slug, name) VALUES ('ws_a','ws-a','A'), ('ws_b','ws-b','B')",
  );
  await client.query(
    "INSERT INTO triapp.workspace_memberships (workspace_id, user_id, role) VALUES ('ws_a',$1,'owner'), ('ws_b',$2,'owner')",
    [u1, u2],
  );
  await client.query(
    "INSERT INTO triapp.projects (id, workspace_id, name, objective, status) VALUES ('p_a','ws_a','A proj','x','active'), ('p_b','ws_b','B proj','y','active')",
  );
  record("seed ws_a/ws_b + projects", true);

  async function asRole(role, sub, fn) {
    await client.query(`SET ROLE ${role}`);
    await client.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [sub ?? ""]);
    try {
      return await fn();
    } finally {
      await client.query("RESET ROLE");
      await client.query("SELECT set_config('request.jwt.claim.sub', '', false)");
    }
  }
  async function expectDenied(name, role, sub, sql, params = []) {
    try {
      const r = await asRole(role, sub, () => client.query(sql, params));
      const rows = r.rowCount ?? r.rows.length;
      record(name, rows === 0, rows === 0 ? "0 rows" : `${rows} row(s) leaked`);
    } catch (err) {
      record(name, err.code === "42501", `${err.code === "42501" ? "denied" : "unexpected error"} (${err.code ?? "unknown"}): ${err.message.split("\n")[0]}`);
    }
  }

  // Authenticated user 1: sees only own workspace.
  try {
    const r = await asRole("authenticated", u1, () =>
      client.query("SELECT id FROM triapp.projects ORDER BY id"));
    record("authenticated u1 sees only own workspace project",
      r.rows.length === 1 && r.rows[0].id === "p_a", JSON.stringify(r.rows.map((x) => x.id)));
  } catch (err) {
    record("authenticated u1 sees only own workspace project", false, err.message);
  }
  await expectDenied("authenticated u1 cannot INSERT into ws_b", "authenticated", u1,
    "INSERT INTO triapp.projects (id, workspace_id, name, objective, status) VALUES ('p_evil','ws_b','evil','x','active')");
  await expectDenied("authenticated u1 cannot UPDATE ws_b project", "authenticated", u1,
    "UPDATE triapp.projects SET name='pwned' WHERE id='p_b'");
  await expectDenied("authenticated u1 cannot read legacy public.workspaces (A-010)", "authenticated", u1,
    "SELECT id FROM public.workspaces");
  await expectDenied("authenticated cannot read global triapp.prepaid_wallets", "authenticated", u1,
    "SELECT provider FROM triapp.prepaid_wallets");
  await expectDenied("anon cannot read triapp.projects", "anon", null,
    "SELECT id FROM triapp.projects");
  await expectDenied("anon cannot read legacy public.projects (A-010)", "anon", null,
    "SELECT id FROM public.projects");

  // Positive path + least-privilege grants.
  try {
    const r = await asRole("authenticated", u1, () =>
      client.query("INSERT INTO triapp.projects (id, workspace_id, name, objective, status) VALUES ('p_a2','ws_a','A2','x','active') RETURNING id"));
    record("authenticated u1 can INSERT into own workspace", r.rows[0]?.id === "p_a2");
  } catch (err) {
    record("authenticated u1 can INSERT into own workspace", false, err.message);
  }
  await expectDenied("authenticated u1 cannot DELETE own project (no DELETE grant)", "authenticated", u1,
    "DELETE FROM triapp.projects WHERE id='p_a'");
  try {
    const r = await asRole("authenticated", u1, () =>
      client.query("SELECT id FROM triapp.workspaces ORDER BY id"));
    record("authenticated u1 sees only own workspace row",
      r.rows.length === 1 && r.rows[0].id === "ws_a", JSON.stringify(r.rows.map((x) => x.id)));
  } catch (err) {
    record("authenticated u1 sees only own workspace row", false, err.message);
  }

  // Sales checkout evidence is server-owned and isolated, even for workspace owners.
  await client.query(`
    INSERT INTO triapp.customer_profiles (id,workspace_id,normalized_email,full_name) VALUES ('cc_a','ws_a','a@example.invalid','Fixture');
    INSERT INTO triapp.products (id,workspace_id,code,name,price_cents) VALUES ('cp_a','ws_a','fixture','Fixture',1300);
    INSERT INTO triapp.orders (id,workspace_id,product_id,customer_ref,amount_cents,status) VALUES ('co_a','ws_a','cp_a','cc_a',1300,'pending_payment');
    INSERT INTO triapp.approval_requests (id,workspace_id,requested_by,action_type,target_id,summary,status)
      VALUES ('ca_a','ws_a','fixture','commerce.checkout.create','co_a','fixture','approved');
    INSERT INTO triapp.commercial_checkout_bindings (order_id,workspace_id,customer_id,approval_id,request_sha256,ghl_contact_id,ghl_opportunity_id,status,created_at,updated_at)
      VALUES ('co_a','ws_a','cc_a','ca_a','fixture','ct','opp','claimed',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);
  `);
  const ownCheckout = await asRole("authenticated",u1,()=>client.query("SELECT order_id FROM triapp.commercial_checkout_bindings"));
  record("own checkout binding readback",ownCheckout.rows.length===1&&ownCheckout.rows[0].order_id==="co_a");
  await expectDenied("cross-workspace checkout binding denied","authenticated",u2,"SELECT order_id FROM triapp.commercial_checkout_bindings");
  await expectDenied("owner cannot forge checkout binding","authenticated",u1,"UPDATE triapp.commercial_checkout_bindings SET status='session_created' WHERE order_id='co_a'");
  await expectDenied("owner cannot forge bound order payment","authenticated",u1,"UPDATE triapp.orders SET status='payment_verified' WHERE id='co_a'");
  await expectDenied("owner cannot forge bound entitlement","authenticated",u1,"INSERT INTO triapp.entitlements (id,workspace_id,order_id,product_id,customer_ref,status) VALUES ('ce_a','ws_a','co_a','cp_a','cc_a','active')");

  // A-010 inventory view: owner/service view of the 18 isolated mirrors.
  const inv = await client.query(
    "SELECT count(*)::int AS n, count(*) FILTER (WHERE legacy_rls_enabled)::int AS rls, " +
    "count(*) FILTER (WHERE anon_can_select OR authenticated_can_select)::int AS exposed " +
    "FROM triapp.public_duplicate_inventory");
  record("public_duplicate_inventory lists isolated mirrors",
    inv.rows[0].n === analyzeSchema(repoRoot).inventory.legacyPublicMirrors.length && inv.rows[0].rls === inv.rows[0].n && inv.rows[0].exposed === 0,
    JSON.stringify(inv.rows[0]));
  await expectDenied("authenticated cannot read public_duplicate_inventory", "authenticated", u1,
    "SELECT table_name FROM triapp.public_duplicate_inventory");
  await expectDenied("anon cannot read public_duplicate_inventory", "anon", null,
    "SELECT table_name FROM triapp.public_duplicate_inventory");

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length > 0) process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
