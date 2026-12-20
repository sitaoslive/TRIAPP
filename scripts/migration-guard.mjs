#!/usr/bin/env node
/**
 * D-011: expand/contract migration guard. New migrations must be
 * backward-compatible (expand) unless the destructive step is explicitly
 * annotated `-- expand-contract: contract-approved <reason>` in the same
 * file (meaning: old code no longer reads the dropped/renamed object and a
 * rollback plan exists per docs/operations/EXPAND_CONTRACT_ROLLBACK.md).
 * Pre-existing destructive statements are pinned in
 * scripts/migration-baseline.json; any NEW one fails. Regenerate the
 * baseline only with owner approval: --write-baseline.
 * Usage: node scripts/migration-guard.mjs [--root <dir>] [--write-baseline]
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const rootIdx = args.indexOf("--root");
const root = resolve(rootIdx >= 0 ? args[rootIdx + 1] : process.cwd());
const migrationsDir = resolve(root, "supabase/migrations");
const baselinePath = resolve(root, "scripts/migration-baseline.json");

const DESTRUCTIVE = [
  { name: "DROP TABLE", re: /\bDROP\s+TABLE\b/i },
  { name: "DROP COLUMN", re: /\bDROP\s+COLUMN\b/i },
  { name: "DROP SCHEMA", re: /\bDROP\s+SCHEMA\b/i },
  { name: "RENAME", re: /\bRENAME\s+(TABLE|COLUMN|TO)\b/i },
  { name: "ALTER COLUMN TYPE", re: /\bALTER\s+COLUMN\s+\w+\s+(SET\s+DATA\s+)?TYPE\b/i },
  { name: "SET NOT NULL", re: /\bALTER\s+COLUMN\s+\w+\s+SET\s+NOT\s+NULL\b/i },
  { name: "TRUNCATE", re: /^\s*TRUNCATE\s+(TABLE\s+)?[\w."]/i },
  { name: "DROP POLICY", re: /\bDROP\s+POLICY\s+(?!IF\s+EXISTS)/i }, // IF EXISTS = idempotent recreate, not a contract step
  { name: "DROP VIEW", re: /\bDROP\s+(MATERIALIZED\s+)?VIEW\b/i },
  { name: "DROP FUNCTION", re: /\bDROP\s+FUNCTION\b/i },
  { name: "DROP INDEX", re: /\bDROP\s+INDEX\b/i },
  { name: "DROP CONSTRAINT", re: /\bDROP\s+CONSTRAINT\b/i },
  { name: "DELETE FROM", re: /^\s*DELETE\s+FROM\b/i },
];

export function scanMigrations(dir) {
  const findings = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const raw = readFileSync(resolve(dir, file), "utf8");
    const approved = /--\s*expand-contract:\s*contract-approved\b/.test(raw);
    const lines = raw.split(/\r?\n/);
    lines.forEach((line, i) => {
      const code = line.replace(/--.*$/, "");
      for (const rule of DESTRUCTIVE) {
        if (rule.re.test(code)) {
          findings.push({ file, line: i + 1, kind: rule.name, approved });
        }
      }
    });
  }
  return findings;
}

const findings = scanMigrations(migrationsDir);
const key = (f) => `${f.file}:${f.kind}`;

if (args.includes("--write-baseline")) {
  const baseline = {
    note: "Pre-existing destructive statements pinned 2026-12-20 (D-011). New entries require owner approval.",
    entries: [...new Set(findings.filter((f) => !f.approved).map(key))].sort(),
  };
  writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
  console.log(JSON.stringify({ status: "baseline_written", entries: baseline.entries.length }));
  process.exit(0);
}

const baseline = existsSync(baselinePath)
  ? new Set(JSON.parse(readFileSync(baselinePath, "utf8")).entries)
  : new Set();
const violations = findings
  .filter((f) => !f.approved && !baseline.has(key(f)))
  .map((f) => `${f.file}:${f.line} destructive ${f.kind} without expand-contract approval annotation`);

// D-011: migrations from 20261221 onward must declare their class and
// rollback path in header annotations (see EXPAND_CONTRACT_ROLLBACK.md).
for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
  if (file.slice(0, 8) < "20261221") continue;
  const raw = readFileSync(resolve(migrationsDir, file), "utf8");
  if (!/--\s*expand-contract:\s*(expand|contract-approved)\b/.test(raw)) {
    violations.push(`${file}: missing '-- expand-contract: expand|contract-approved' annotation`);
  }
  if (!/--\s*rollback:/i.test(raw)) {
    violations.push(`${file}: missing '-- rollback:' annotation`);
  }
}

if (violations.length > 0) {
  console.error(JSON.stringify({ status: "failed", violations }, null, 2));
  process.exit(1);
}
console.log(
  JSON.stringify({
    status: "ok",
    migrationsScanned: readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).length,
    destructiveBaseline: baseline.size,
    approvedContractSteps: findings.filter((f) => f.approved).length,
  }),
);
