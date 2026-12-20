#!/usr/bin/env node
/**
 * A-017/D-017 single-source schema generation.
 * Canonical source: supabase/migrations/*.sql (schema triapp).
 * The SQLite test mirrors (apps/api/src/db/schema.ts and
 * services/python-worker/.../db.py) hand-maintain table/column DDL
 * (enforced by scripts/phase2-db-schema-check.mjs), but their INDEX
 * blocks are GENERATED from the migrations by this script so test
 * query plans see the same indexes as production (D-017).
 *
 * Usage:
 *   node scripts/generate-schema-mirrors.mjs           # rewrite blocks
 *   node scripts/generate-schema-mirrors.mjs --check   # fail on drift
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const BEGIN_MARKER =
  "-- BEGIN GENERATED INDEXES (scripts/generate-schema-mirrors.mjs; source: supabase/migrations)";
export const END_MARKER = "-- END GENERATED INDEXES";
export const MIRROR_FILES = [
  "apps/api/src/db/schema.ts",
  "services/python-worker/src/triapp_worker/db.py",
];

/** Extract canonical index DDL from migrations, in migration order. */
export function extractMigrationIndexes(repoRoot) {
  const dir = resolve(repoRoot, "supabase", "migrations");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const indexes = [];
  const seen = new Set();
  for (const file of files) {
    const sql = readFileSync(resolve(dir, file), "utf8");
    for (const m of sql.matchAll(
      /CREATE\s+(UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z0-9_]*)\s+ON\s+triapp\.([a-z_][a-z0-9_]*)\s*(\([\s\S]*?\))\s*(WHERE[\s\S]*?)?;/gi,
    )) {
      const name = m[2].toLowerCase();
      if (seen.has(name)) continue;
      seen.add(name);
      const unique = m[1] ? "UNIQUE " : "";
      const where = m[5] ? ` ${m[5].replace(/\s+/g, " ").trim()}` : "";
      indexes.push({
        name,
        table: m[3].toLowerCase(),
        ddl: `CREATE ${unique}INDEX IF NOT EXISTS ${name} ON ${m[3].toLowerCase()} ${m[4].replace(/\s+/g, " ").trim()}${where};`,
      });
    }
  }
  return indexes;
}

export function generatedIndexBlock(repoRoot) {
  const indexes = extractMigrationIndexes(repoRoot);
  return [BEGIN_MARKER, ...indexes.map((i) => i.ddl), END_MARKER].join("\n");
}

export function applyGeneratedBlock(content, block) {
  const begin = content.indexOf(BEGIN_MARKER);
  const end = content.indexOf(END_MARKER);
  if (begin === -1 || end === -1 || end < begin) {
    throw new Error("generated-index markers missing; add BEGIN/END markers to the mirror schema");
  }
  return content.slice(0, begin) + block + content.slice(end + END_MARKER.length);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const check = process.argv.includes("--check");
  const block = generatedIndexBlock(repoRoot);
  const drift = [];
  for (const rel of MIRROR_FILES) {
    const path = resolve(repoRoot, rel);
    const current = readFileSync(path, "utf8");
    const next = applyGeneratedBlock(current, block);
    if (next !== current) {
      drift.push(rel);
      if (!check) writeFileSync(path, next);
    }
  }
  const count = extractMigrationIndexes(repoRoot).length;
  if (check && drift.length > 0) {
    console.error(JSON.stringify({ status: "drift", indexes: count, files: drift }));
    process.exit(1);
  }
  console.log(JSON.stringify({
    status: check ? "ok" : "generated", indexes: count,
    filesUpdated: check ? [] : drift,
  }));
}
