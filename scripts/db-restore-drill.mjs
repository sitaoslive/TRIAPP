#!/usr/bin/env node
/**
 * D-010 ephemeral dump/restore drill. Proves backup -> checksum ->
 * restore -> verification on THROWAWAY databases and reports measured
 * timings (the drill half of RPO/RTO evidence; live PITR remains an
 * owner-verified Supabase setting, never claimed here).
 *
 * Fail-closed guards:
 *  - Requires TRIAPP_DRILL_EPHEMERAL=1, TRIAPP_DRILL_SOURCE_URL and
 *    TRIAPP_DRILL_TARGET_URL (no defaults, URLs never printed).
 *  - Both database names must contain ephemeral|test|sandbox|drill and
 *    must differ. Production-shaped names are refused.
 *  - Target must not already contain triapp tables (fresh restore proof).
 *  - pg_dump/pg_restore resolved from TRIAPP_PG_BIN_DIR or PATH.
 * Verification: triapp table count and total row estimate class must
 * match source; a sentinel exact count is compared for every triapp
 * table present in both (bounded to tables with <= 100k estimated rows
 * is unnecessary on ephemeral data, so all are counted exactly).
 * The dump file is removed unless TRIAPP_DRILL_KEEP_DUMP=1.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export function drillDbName(url) {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  } catch {
    return "";
  }
}

export function validateDrillUrls(sourceUrl, targetUrl) {
  const errors = [];
  if (!sourceUrl) errors.push("TRIAPP_DRILL_SOURCE_URL not configured");
  if (!targetUrl) errors.push("TRIAPP_DRILL_TARGET_URL not configured");
  if (errors.length) return errors;
  const source = drillDbName(sourceUrl);
  const target = drillDbName(targetUrl);
  for (const [label, name] of [["source", source], ["target", target]]) {
    if (!/(ephemeral|test|sandbox|drill)/i.test(name)) {
      errors.push(`${label} database "${name}" does not look ephemeral/test/sandbox/drill (refused)`);
    }
  }
  if (source === target) errors.push("source and target databases must differ");
  return errors;
}

function bin(name) {
  const dir = process.env.TRIAPP_PG_BIN_DIR?.trim();
  return dir ? resolve(dir, name) : name;
}

function run(cmd, args) {
  const started = Date.now();
  const res = spawnSync(cmd, args, { encoding: "utf8" });
  return { status: res.status, stderr: res.stderr ?? "", durationMs: Date.now() - started };
}

async function tableCounts(url) {
  const pg = (await import("pg")).default;
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const tables = await client.query(
      `SELECT c.relname AS name FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'triapp' AND c.relkind = 'r' ORDER BY c.relname`,
    );
    const counts = {};
    for (const row of tables.rows) {
      const ident = `"${String(row.name).replace(/"/g, '""')}"`;
      const r = await client.query(`SELECT count(*)::bigint AS n FROM triapp.${ident}`);
      counts[row.name] = Number(r.rows[0].n);
    }
    return counts;
  } finally {
    await client.end().catch(() => undefined);
  }
}

const isMain = process.argv[1] && process.argv[1].endsWith("db-restore-drill.mjs");
if (isMain) {
  const fail = (reason, extra = {}) => {
    console.error(JSON.stringify({ status: "blocked", reason, ...extra }));
    process.exit(2);
  };
  if (process.env.TRIAPP_DRILL_EPHEMERAL !== "1") {
    fail("set TRIAPP_DRILL_EPHEMERAL=1 (throwaway databases only)");
  }
  const sourceUrl = process.env.TRIAPP_DRILL_SOURCE_URL?.trim();
  const targetUrl = process.env.TRIAPP_DRILL_TARGET_URL?.trim();
  const errors = validateDrillUrls(sourceUrl, targetUrl);
  if (errors.length) fail(errors.join("; "));

  const targetBefore = await tableCounts(targetUrl).catch((e) => fail(`target unreachable: ${e.message}`));
  if (Object.keys(targetBefore).length > 0) {
    fail(`target already has ${Object.keys(targetBefore).length} triapp tables; use a fresh ephemeral target`);
  }
  const sourceCounts = await tableCounts(sourceUrl).catch((e) => fail(`source unreachable: ${e.message}`));
  if (Object.keys(sourceCounts).length === 0) fail("source has no triapp tables; nothing to drill");

  const workDir = mkdtempSync(join(tmpdir(), "triapp-drill-"));
  const dumpFile = join(workDir, "drill.dump");
  try {
    const dump = run(bin("pg_dump"), ["--format=custom", "--no-owner", `--file=${dumpFile}`, sourceUrl]);
    if (dump.status !== 0) fail("pg_dump failed", { stderrTail: dump.stderr.slice(-300) });
    const sha256 = createHash("sha256").update(readFileSync(dumpFile)).digest("hex");

    const restore = run(bin("pg_restore"), ["--no-owner", "-d", targetUrl, dumpFile]);
    if (restore.status !== 0) fail("pg_restore failed", { stderrTail: restore.stderr.slice(-300) });

    const targetCounts = await tableCounts(targetUrl);
    const mismatches = Object.keys(sourceCounts).filter(
      (t) => targetCounts[t] !== sourceCounts[t],
    );
    const extra = Object.keys(targetCounts).filter((t) => !(t in sourceCounts));
    const ok = mismatches.length === 0 && extra.length === 0;
    console.log(JSON.stringify({
      status: ok ? "drill_passed" : "drill_failed",
      sourceDb: drillDbName(sourceUrl),
      targetDb: drillDbName(targetUrl),
      tablesVerified: Object.keys(sourceCounts).length,
      totalRowsVerified: Object.values(sourceCounts).reduce((s, n) => s + n, 0),
      mismatches,
      extraTables: extra,
      dumpSha256: sha256,
      dumpDurationMs: dump.durationMs,
      restoreDurationMs: restore.durationMs,
      note: "Ephemeral drill only. Live backup/PITR + staging RPO/RTO remain owner gates.",
    }, null, 2));
    process.exit(ok ? 0 : 1);
  } finally {
    if (process.env.TRIAPP_DRILL_KEEP_DUMP !== "1") {
      rmSync(workDir, { recursive: true, force: true });
    }
  }
}
