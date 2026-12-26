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

  // Financial evidence + trust inputs are server-owned (20261226110000):
  // a workspace owner/member cannot forge payment, approval, webhook,
  // pricing, budget, subscription or journey evidence directly.
  await client.query(`
    INSERT INTO triapp.financial_transactions (id,workspace_id,category,amount_cents,external_ref,verified)
      VALUES ('ft_a','ws_a','gross_sale',1300,'fixture-pay-1',true);
    INSERT INTO triapp.audit_logs (id,workspace_id,actor_id,action,resource_type,resource_id,outcome)
      VALUES ('al_a','ws_a','fixture','commerce.checkout.create','order','co_a','allowed');
    INSERT INTO triapp.webhook_receipts (id,provider,external_event_id,workspace_id,signature_verified,payload_sha256,status)
      VALUES ('wr_a','stripe','evt_fixture_1','ws_a',true,'fixture','processed');
    INSERT INTO triapp.budget_policies (workspace_id,daily_cap_cents,weekly_cap_cents,monthly_cap_cents)
      VALUES ('ws_a',500,2500,10000);
  `);
  await expectDenied("owner cannot forge financial transaction","authenticated",u1,
    "INSERT INTO triapp.financial_transactions (id,workspace_id,category,amount_cents,external_ref,verified) VALUES ('ft_evil','ws_a','gross_sale',999999,'evil-1',true)");
  await expectDenied("owner cannot alter financial transaction","authenticated",u1,
    "UPDATE triapp.financial_transactions SET amount_cents=1 WHERE id='ft_a'");
  await expectDenied("owner cannot forge approval","authenticated",u1,
    "INSERT INTO triapp.approval_requests (id,workspace_id,requested_by,action_type,target_id,summary,status) VALUES ('ca_evil','ws_a','evil','commerce.checkout.create','co_a','evil','approved')");
  await expectDenied("owner cannot forge webhook receipt","authenticated",u1,
    "INSERT INTO triapp.webhook_receipts (id,provider,external_event_id,workspace_id,signature_verified,payload_sha256,status) VALUES ('wr_evil','stripe','evt_evil','ws_a',true,'evil','processed')");
  await expectDenied("owner cannot reprice product","authenticated",u1,
    "UPDATE triapp.products SET price_cents=0, checkout_enabled=true WHERE id='cp_a'");
  await expectDenied("owner cannot raise budget cap","authenticated",u1,
    "UPDATE triapp.budget_policies SET daily_cap_cents=999999999, prepaid_only=false WHERE workspace_id='ws_a'");
  await expectDenied("owner cannot forge subscription entitlement","authenticated",u1,
    "INSERT INTO triapp.subscription_entitlements (id,workspace_id,provider,plan_name,integration_mode,eligible_capabilities_json,status) VALUES ('se_evil','ws_a','evil','pro','api_credits','[]','active')");
  await expectDenied("owner cannot forge customer payment journey","authenticated",u1,
    "UPDATE triapp.customer_profiles SET journey_state='payment_confirmed' WHERE id='cc_a'");
  await expectDenied("anon cannot read financial transactions","anon",null,
    "SELECT id FROM triapp.financial_transactions");
  await expectDenied("cross-workspace financial read denied","authenticated",u2,
    "SELECT id FROM triapp.financial_transactions");
  const ownFinancial = await asRole("authenticated",u1,()=>client.query("SELECT id FROM triapp.financial_transactions"));
  record("own financial transaction readback (SELECT retained)",
    ownFinancial.rows.length===1&&ownFinancial.rows[0].id==="ft_a");

  // Append-only: even the DB owner cannot rewrite/delete evidence rows.
  for (const [name, sql] of [
    ["append-only: owner UPDATE financial_transactions denied",
      "UPDATE triapp.financial_transactions SET verified=false WHERE id='ft_a'"],
    ["append-only: owner DELETE audit_logs denied",
      "DELETE FROM triapp.audit_logs WHERE id='al_a'"],
  ]) {
    try {
      await client.query(sql);
      record(name, false, "mutation succeeded");
    } catch (err) {
      record(name, err.code === "42501", `${err.code ?? "unknown"}: ${err.message.split("\n")[0]}`);
    }
  }

  // Grant + policy matrix over every server-owned table.
  const serverOwned = [
    "commercial_checkout_bindings","orders","entitlements","financial_transactions",
    "approval_requests","webhook_receipts","products","budget_policies",
    "budget_reservations","subscription_entitlements","recurring_subscriptions",
    "audit_logs","certification_evidence","journey_certifications",
    "integration_sync_mappings","customer_profiles","commercial_offers",
    "commercial_funnels","delivery_records","content_attributions","customer_referrals",
    "event_outbox","model_usage_logs","tool_invocations","sales_proposals",
    "execution_traces","quality_inspections","hermes_suppressions",
    "portfolio_items","private_assets","nexus_jobs","missions",
    "mission_agent_steps","mission_agent_dependencies","phone_idempotency_keys",
    "phone_upload_intents","hermes_dispatches","media_generation_jobs",
    "publication_schedules",
  ];
  const grantMatrix = await client.query(
    `SELECT c.relname AS tbl,
       has_table_privilege('authenticated', c.oid, 'INSERT') AS auth_insert,
       has_table_privilege('authenticated', c.oid, 'UPDATE') AS auth_update,
       has_table_privilege('authenticated', c.oid, 'DELETE') AS auth_delete,
       has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
       has_table_privilege('anon', c.oid, 'INSERT') AS anon_insert,
       has_table_privilege('authenticated', c.oid, 'TRUNCATE') AS auth_truncate,
       has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_select,
       EXISTS (SELECT 1 FROM aclexplode(c.relacl) a
               WHERE a.grantee = 0
                 AND a.privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE')) AS public_write
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'triapp' AND c.relname = ANY($1)`,
    [serverOwned]);
  const grantLeaks = grantMatrix.rows.filter((r) =>
    r.auth_insert || r.auth_update || r.auth_delete || r.anon_select || r.anon_insert || r.auth_truncate || !r.auth_select || r.public_write);
  record("server-owned grant matrix: no member/anon/PUBLIC writes",
    grantMatrix.rows.length === serverOwned.length && grantLeaks.length === 0,
    grantLeaks.length ? JSON.stringify(grantLeaks) : `${grantMatrix.rows.length} tables`);
  const writePolicies = await client.query(
    `SELECT tablename, policyname, cmd FROM pg_policies
     WHERE schemaname = 'triapp' AND tablename = ANY($1)
       AND ('authenticated' = ANY(roles) OR 'public' = ANY(roles)) AND cmd <> 'SELECT'`,
    [serverOwned]);
  record("server-owned policies: authenticated/PUBLIC SELECT-only",
    writePolicies.rows.length === 0, JSON.stringify(writePolicies.rows));
  const permissiveSelect = await client.query(
    `SELECT tablename, policyname FROM pg_policies
     WHERE schemaname = 'triapp' AND tablename = ANY($1) AND cmd = 'SELECT'
       AND (qual IS NULL OR qual = 'true')`,
    [serverOwned]);
  record("server-owned SELECT policies are workspace-scoped (no permissive qual)",
    permissiveSelect.rows.length === 0, JSON.stringify(permissiveSelect.rows));
  // Latent revenue/quant set: no member write privilege, no ALL policy.
  const latent = [
    "revenue_businesses","revenue_opportunities","revenue_research_evidence",
    "digital_product_variants","digital_product_bundles","marketplace_connections",
    "marketplace_listings","revenue_royalties","revenue_payouts",
    "revenue_portfolio_entries","revenue_campaigns","automation_policies",
    "quant_accounts","quant_risk_policies","quant_order_intents","quant_orders",
    "quant_positions","asset_provenance","asset_licenses","asset_derivatives",
    "kdp_book_projects","kdp_book_pages","kdp_publication_packages",
    "revenue_qa_results","quant_strategies","quant_experiments","quant_backtests",
    "quant_signals","quant_risk_events","quant_market_snapshots",
  ];
  const latentMatrix = await client.query(
    `SELECT c.relname AS tbl,
       has_table_privilege('authenticated', c.oid, 'INSERT') AS auth_insert,
       has_table_privilege('authenticated', c.oid, 'UPDATE') AS auth_update,
       has_table_privilege('authenticated', c.oid, 'DELETE') AS auth_delete,
       has_table_privilege('anon', c.oid, 'SELECT') AS anon_select
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'triapp' AND c.relname = ANY($1)`,
    [latent]);
  const latentLeaks = latentMatrix.rows.filter((r) =>
    r.auth_insert || r.auth_update || r.auth_delete || r.anon_select);
  const latentPolicies = await client.query(
    `SELECT tablename, policyname, cmd FROM pg_policies
     WHERE schemaname = 'triapp' AND tablename = ANY($1) AND cmd <> 'SELECT'`,
    [latent]);
  record("latent revenue/quant: no member writes, no write policies",
    latentMatrix.rows.length === latent.length && latentLeaks.length === 0 &&
    latentPolicies.rows.length === 0,
    JSON.stringify({ leaks: latentLeaks, policies: latentPolicies.rows }));
  // Backend positive path: service_role can still write evidence.
  try {
    const r = await asRole("service_role", null, () => client.query(
      "INSERT INTO triapp.financial_transactions (id,workspace_id,category,amount_cents,external_ref,verified) VALUES ('ft_svc','ws_a','settled_cash',1300,'fixture-svc-1',true) RETURNING id"));
    record("backend service_role can insert financial evidence", r.rows[0]?.id === "ft_svc");
  } catch (err) {
    record("backend service_role can insert financial evidence", false, err.message);
  }

  // enterprise_ledger: locked + append-only wherever it landed.
  const ledgerLoc = await client.query(
    `SELECT n.nspname AS sch, c.relrowsecurity AS rls,
       has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_select,
       has_table_privilege('anon', c.oid, 'SELECT') AS anon_select
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relname = 'enterprise_ledger' AND c.relkind = 'r'`);
  record("enterprise_ledger exists once, RLS on, no member/anon read",
    ledgerLoc.rows.length === 1 && ledgerLoc.rows[0].rls &&
    !ledgerLoc.rows[0].auth_select && !ledgerLoc.rows[0].anon_select,
    JSON.stringify(ledgerLoc.rows));
  if (ledgerLoc.rows.length === 1) {
    const sch = ledgerLoc.rows[0].sch;
    await client.query(
      `INSERT INTO ${sch}.enterprise_ledger (id,idempotency_key,business,kind,amount_cents,synthetic)
       VALUES ('el_a','fixture-1','fixture','gross_sale',1300,1)`);
    try {
      await client.query(`UPDATE ${sch}.enterprise_ledger SET amount_cents=1 WHERE id='el_a'`);
      record("append-only: owner UPDATE enterprise_ledger denied", false, "mutation succeeded");
    } catch (err) {
      record("append-only: owner UPDATE enterprise_ledger denied",
        err.code === "42501", `${err.code ?? "unknown"}: ${err.message.split("\n")[0]}`);
    }
  }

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
