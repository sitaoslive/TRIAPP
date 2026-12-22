#!/usr/bin/env node
/**
 * Layer 10 staging preflight: LOCAL repo/config invariants only.
 * Makes NO network calls, reads no live system, prints no secret values.
 * Exit 0 = local invariants pass (owner/live items still BLOCKED, listed
 * honestly); exit 1 = a local invariant failed. Passing this script is
 * NOT staging commissioning and NOT a production GO.
 * Usage: node scripts/staging-preflight.mjs [--root <dir>]
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

const rootIdx = process.argv.indexOf("--root");
const root = resolve(rootIdx >= 0 ? process.argv[rootIdx + 1] : process.cwd());
const checks = [];
const check = (name, ok, detail) => checks.push({ name, status: ok ? "pass" : "fail", detail });

const read = (rel) => (existsSync(resolve(root, rel)) ? readFileSync(resolve(root, rel), "utf8") : null);

// 1. render.yaml: every service autoDeploy:false, none true.
const render = read("render.yaml");
if (render === null) check("render.yaml present", false, "missing");
else {
  const falses = (render.match(/autoDeploy:\s*false/g) ?? []).length;
  const trues = (render.match(/autoDeploy:\s*true/g) ?? []).length;
  check("render autoDeploy false on all services", falses >= 1 && trues === 0,
    `autoDeploy:false x${falses}, autoDeploy:true x${trues}`);
  // 2. Fail-closed constitution flags: names-only sync:false in blueprint;
  // owner-stored values in trinity-core-secrets are authoritative and
  // blueprint sync must never overwrite them (minimal staging, 2026-12-22).
  for (const key of [
    "TRINITY_PREPAID_ONLY", "STRIPE_ALLOW_LIVE",
    "QUANT_LIVE_TRADING_AUTHORIZED", "TRINITY_OUTBOUND_ENABLED",
    "EXTERNAL_PUBLICATION_ENABLED", "AGENT_DAILY_SPEND_BUDGET_USD",
  ]) {
    const re = new RegExp(`key:\\s*${key}\\s*\\n\\s*sync:\\s*false`);
    check(`render flag ${key} sync:false (owner value preserved)`, re.test(render),
      re.test(render) ? "names-only" : "not sync:false as expected");
  }
  check("render zero n8n runtime", !/n8n/i.test(render.replace(/#.*$/gm, "")) || /zero n8n/i.test(render),
    "no n8n service in blueprint");
}

// 3. Env manifest parses; secret keys in .env.example are placeholders only.
const manifestRaw = read("scripts/env-manifest.json");
const envExample = read(".env.example");
if (!manifestRaw || envExample === null) check("env manifest + .env.example present", false, "missing");
else {
  const manifest = JSON.parse(manifestRaw);
  const secretKeys = new Set(manifest.variables.filter((v) => v.secret).map((v) => v.key));
  const offenders = [];
  for (const line of envExample.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (!m || !secretKeys.has(m[1])) continue;
    const v = m[2].trim();
    const placeholder = v === "" || v.startsWith("<") || /^(change[-_ ]?me|example|placeholder|xxx+|your[-_])/i.test(v);
    if (!placeholder) offenders.push(m[1]); // key name only, never the value
  }
  check(".env.example secret placeholders only", offenders.length === 0,
    offenders.length ? `non-placeholder secret keys: ${offenders.join(",")}` : `${secretKeys.size} secret keys checked`);
  check("env manifest variables", manifest.variables.length > 90, `${manifest.variables.length} variables`);
}

// 4. Migration guard assets present (guard itself runs in CI/lint path).
check("migration guard present", existsSync(resolve(root, "scripts/migration-guard.mjs")) &&
  existsSync(resolve(root, "scripts/migration-baseline.json")), "guard + baseline");
check("backup/restore scripts present",
  ["backup-repo.mjs", "backup-db.mjs", "restore-db.mjs", "db-restore-drill.mjs"]
    .every((f) => existsSync(resolve(root, "scripts", f))), "fail-closed scripts");

// 5. No live-secret shapes in tracked text files (patterns built dynamically
//    so this script does not match itself).
const patterns = [
  new RegExp("sk_" + "live_[A-Za-z0-9]{8,}"),
  new RegExp("BEGIN (?:RSA |EC )?PRIVATE" + " KEY"),
  new RegExp("ghp_" + "[A-Za-z0-9]{20,}"),
];
try {
  const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" })
    .split("\n").filter(Boolean);
  const hits = [];
  for (const rel of tracked) {
    if (rel === "scripts/staging-preflight.mjs") continue;
    const abs = resolve(root, rel);
    try { if (statSync(abs).size > 1_000_000) continue; } catch { continue; }
    let text; try { text = readFileSync(abs, "utf8"); } catch { continue; }
    if (text.includes("\0")) continue;
    // Postgres URLs flag only with a non-placeholder password + real host
    // (test fixtures use placeholder passwords on localhost/example hosts).
    const pgRe = new RegExp("postgres(?:ql)?://[^:\\s/]+:([^@\\s/]{4,})@([^/\\s\"']+)", "g");
    let pgHit = false;
    for (const m of text.matchAll(pgRe)) {
      const pw = m[1].toLowerCase(); const host = m[2].toLowerCase();
      const placeholder = /pass|test|example|secret|xxx|dummy|fake|change|<|\\$\\{/.test(pw)
        || /^(localhost|127\\.0\\.0\\.1|host|example\\.|db\\.internal)/.test(host);
      if (!placeholder) pgHit = true;
    }
    if (pgHit || patterns.some((p) => p.test(text))) hits.push(rel); // path only
  }
  check("no live-secret shapes in tracked files", hits.length === 0,
    hits.length ? `matches in: ${hits.join(",")}` : `${tracked.length} tracked files scanned`);
} catch {
  check("no live-secret shapes in tracked files", false, "git ls-files failed (not a checkout?)");
}

const blocked = [
  "secret rotation for history-exposed values (owner, first gate)",
  "Supabase staging schema/RLS/PITR + restore drill (issue #8, owner/live)",
  "Contabo live SSH verification run (workflow exists, live result UNKNOWN; ADR-005 decision pending)",
  "Render staging services + private ingress + TLS (owner/live, issue #3)",
  "worker heartbeat + scheduler fencing proof on staging",
  "ALERT_WEBHOOK_URL + external uptime probe + staging 5xx drill",
  "provider read-only probes with owner-stored credentials",
  "branch protection on main (owner GitHub settings)",
];
const failed = checks.filter((c) => c.status === "fail");
console.log(JSON.stringify({
  status: failed.length ? "local_invariants_failed" : "local_invariants_pass_blocked_live",
  networkCalls: 0,
  checks,
  blockedOwnerLive: blocked,
  note: "Local preparation only. Production NO-GO; live-verified 0%.",
}, null, 2));
process.exit(failed.length ? 1 : 0);
