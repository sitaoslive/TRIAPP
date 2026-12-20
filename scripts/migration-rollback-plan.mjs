#!/usr/bin/env node
/**
 * D-011 rollback plan classifier. For every migration, classify its
 * expand/contract class and state the rollback action for that class.
 * Read-only report; executes nothing.
 * Usage: node scripts/migration-rollback-plan.mjs [--json]
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROLLBACK_BY_CLASS = {
  expand:
    "Redeploy previous app version; new schema objects are ignored by old code. No schema action.",
  policy:
    "Redeploy previous app version; re-apply previous policy migration if access behavior must revert. Verify RLS denial tests after.",
  data:
    "Redeploy previous app version; data backfill is idempotent and forward-only — revert only via owner-approved compensating update or backup restore.",
  contract:
    "Schema rollback = restore verified backup to staging, validate, owner-approved cutover. Never hand-edit production schema.",
  mixed:
    "Treat as contract: backup-restore path unless the expand parts are proven independent in staging.",
};

export function classifyMigration(sql) {
  const code = sql.replace(/--.*$/gm, "");
  const contract = /\bDROP\s+(TABLE|COLUMN|SCHEMA)\b|\bRENAME\s+(TABLE|COLUMN|TO)\b|\bALTER\s+COLUMN\s+\w+\s+(SET\s+DATA\s+)?TYPE\b|\bSET\s+NOT\s+NULL\b/i.test(code);
  const policy = /\bCREATE\s+POLICY\b|\bDROP\s+POLICY\b|\bENABLE\s+ROW\s+LEVEL\s+SECURITY\b|\bGRANT\b|\bREVOKE\b/i.test(code);
  const data = /\bINSERT\s+INTO\b|\bUPDATE\s+\w+\s+SET\b|\bDELETE\s+FROM\b/i.test(code);
  const expand = /\bCREATE\s+(TABLE|INDEX|UNIQUE\s+INDEX|VIEW|OR\s+REPLACE\s+VIEW|OR\s+REPLACE\s+FUNCTION)\b|\bADD\s+COLUMN\b/i.test(code);
  const classes = [
    ...(contract ? ["contract"] : []),
    ...(policy ? ["policy"] : []),
    ...(data ? ["data"] : []),
    ...(expand ? ["expand"] : []),
  ];
  const primary = contract && classes.length > 1
    ? "mixed"
    : contract ? "contract"
    : policy && !expand && !data ? "policy"
    : data && !expand ? "data"
    : "expand";
  return { classes, primary, rollback: ROLLBACK_BY_CLASS[primary] };
}

export function rollbackPlan(repoRoot) {
  const dir = resolve(repoRoot, "supabase", "migrations");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  return files.map((file) => {
    const sql = readFileSync(resolve(dir, file), "utf8");
    const annotated = /--\s*expand-contract:/.test(sql);
    const hasRollbackNote = /--\s*rollback:/i.test(sql);
    return { file, annotated, hasRollbackNote, ...classifyMigration(sql) };
  });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const plan = rollbackPlan(repoRoot);
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(plan, null, 2));
  } else {
    for (const row of plan) {
      console.log(`${row.file}  class=${row.primary} [${row.classes.join(",")}] annotated=${row.annotated} rollbackNote=${row.hasRollbackNote}`);
      console.log(`  rollback: ${row.rollback}`);
    }
  }
}
