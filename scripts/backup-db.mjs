#!/usr/bin/env node
// D-010: database backup via pg_dump, fail-closed. Never prints the URL/secret.
// Usage: DATABASE_URL=postgres://... TRIAPP_BACKUP_DIR=/path node scripts/backup-db.mjs
// Restore (owner-run, staging first): pg_restore --clean --if-exists -d "$DATABASE_URL" <file>
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error(JSON.stringify({ status: "blocked", reason: "DATABASE_URL not configured; DB backup fails closed" }));
  process.exit(1);
}
const backupDir = resolve(process.env.TRIAPP_BACKUP_DIR || "../TRIAPP-backups");
mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const file = resolve(backupDir, `triapp-db-${stamp}.dump`);
try {
  execFileSync("pg_dump", ["--format=custom", "--no-owner", `--file=${file}`, url], { stdio: ["ignore", "ignore", "inherit"] });
} catch {
  console.error(JSON.stringify({ status: "failed", reason: "pg_dump failed or not installed" }));
  process.exit(1);
}
const sha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
writeFileSync(`${file}.sha256`, `${sha256}  ${basename(file)}\n`, "utf8");
console.log(JSON.stringify({ status: "verified", file, sha256 }));
