#!/usr/bin/env node
/**
 * A-010 public-duplicate reconciliation checker (READ-ONLY).
 * Never drops, updates or deletes anything. For every legacy public.*
 * mirror of a triapp.* table it reports exact row counts on both sides,
 * column-name parity, RLS/grant isolation, and a verdict:
 *   - "empty_safe_candidate": legacy has 0 rows (drop still needs the
 *     owner flag in supabase/contract/, this tool never executes it)
 *   - "blocked_legacy_rows": legacy holds rows; owner must decide
 *     migrate/archive before any contract step
 *   - "blocked_not_isolated": anon/authenticated can still read legacy
 * Exit codes: 0 = all empty candidates, 3 = blocked verdicts present,
 * 2 = configuration/connection error (fail-closed).
 *
 * Usage:
 *   DATABASE_URL=<owner-provided> node scripts/public-duplicate-reconcile.mjs [--json]
 *   node scripts/public-duplicate-reconcile.mjs --from-json inventory.json
 * The --from-json mode evaluates an exported inventory offline (unit tests,
 * owner review) with rows: [{table_name, legacy_rows, canonical_rows,
 * legacy_columns, canonical_columns, anon_can_select,
 * authenticated_can_select, legacy_rls_enabled}].
 */
import { readFileSync } from "node:fs";

export function evaluateReconciliation(rows) {
  const tables = rows.map((r) => {
    const legacyRows = Number(r.legacy_rows ?? r.legacyRows ?? 0);
    const canonicalRows = Number(r.canonical_rows ?? r.canonicalRows ?? 0);
    const legacyCols = [...(r.legacy_columns ?? r.legacyColumns ?? [])].sort();
    const canonicalCols = [...(r.canonical_columns ?? r.canonicalColumns ?? [])].sort();
    const columnParity = JSON.stringify(legacyCols) === JSON.stringify(canonicalCols);
    const isolated = r.legacy_rls_enabled !== false
      && !r.anon_can_select && !r.authenticated_can_select;
    const verdict = !isolated
      ? "blocked_not_isolated"
      : legacyRows > 0
        ? "blocked_legacy_rows"
        : "empty_safe_candidate";
    return {
      table: r.table_name ?? r.table,
      legacyRows,
      canonicalRows,
      columnParity,
      legacyOnlyColumns: legacyCols.filter((c) => !canonicalCols.includes(c)),
      canonicalOnlyColumns: canonicalCols.filter((c) => !legacyCols.includes(c)),
      isolated,
      verdict,
    };
  });
  const blocked = tables.filter((t) => t.verdict !== "empty_safe_candidate");
  return {
    status: blocked.length === 0 ? "reconciled_empty" : "blocked",
    mirrorCount: tables.length,
    emptyCandidates: tables.length - blocked.length,
    blockedCount: blocked.length,
    totalLegacyRows: tables.reduce((s, t) => s + t.legacyRows, 0),
    tables,
    note: "Read-only. Drop requires owner flag + supabase/contract gated script; not executed here.",
  };
}

async function inventoryFromDatabase(url) {
  const pg = (await import("pg")).default;
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN READ ONLY");
    const inv = await client.query(
      `SELECT table_name, legacy_rls_enabled, anon_can_select, authenticated_can_select
       FROM triapp.public_duplicate_inventory ORDER BY table_name`,
    );
    const rows = [];
    for (const r of inv.rows) {
      const ident = `"${String(r.table_name).replace(/"/g, '""')}"`;
      const legacy = await client.query(`SELECT count(*)::bigint AS n FROM public.${ident}`);
      const canonical = await client.query(`SELECT count(*)::bigint AS n FROM triapp.${ident}`);
      const cols = await client.query(
        `SELECT table_schema, column_name FROM information_schema.columns
         WHERE table_name = $1 AND table_schema IN ('public','triapp')`,
        [r.table_name],
      );
      rows.push({
        table_name: r.table_name,
        legacy_rows: Number(legacy.rows[0].n),
        canonical_rows: Number(canonical.rows[0].n),
        legacy_columns: cols.rows.filter((c) => c.table_schema === "public").map((c) => c.column_name),
        canonical_columns: cols.rows.filter((c) => c.table_schema === "triapp").map((c) => c.column_name),
        legacy_rls_enabled: r.legacy_rls_enabled,
        anon_can_select: r.anon_can_select,
        authenticated_can_select: r.authenticated_can_select,
      });
    }
    await client.query("ROLLBACK");
    return rows;
  } finally {
    await client.end().catch(() => undefined);
  }
}

const isMain = process.argv[1] && process.argv[1].endsWith("public-duplicate-reconcile.mjs");
if (isMain) {
  const args = process.argv.slice(2);
  try {
    let rows;
    const fromIdx = args.indexOf("--from-json");
    if (fromIdx >= 0) {
      if (!args[fromIdx + 1]) throw new Error("--from-json requires a file path");
      rows = JSON.parse(readFileSync(args[fromIdx + 1], "utf8"));
      if (!Array.isArray(rows)) throw new Error("inventory JSON must be an array");
    } else {
      const url = process.env.DATABASE_URL?.trim();
      if (!url) {
        console.error(JSON.stringify({
          status: "blocked",
          reason: "DATABASE_URL not configured; reconciliation fails closed (read-only, owner-run)",
        }));
        process.exit(2);
      }
      rows = await inventoryFromDatabase(url);
    }
    const report = evaluateReconciliation(rows);
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.status === "reconciled_empty" ? 0 : 3);
  } catch (err) {
    console.error(JSON.stringify({ status: "blocked", reason: err instanceof Error ? err.message : String(err) }));
    process.exit(2);
  }
}
