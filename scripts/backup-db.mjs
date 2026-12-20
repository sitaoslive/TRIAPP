#!/usr/bin/env node
// D-010: database backup via pg_dump, fail-closed. Never prints the URL/secret.
// Usage:
//   DATABASE_URL=... node scripts/backup-db.mjs            # real dump + .sha256 sidecar
//   DATABASE_URL=... node scripts/backup-db.mjs --dry-run  # validate config/tools only, no dump
//   node scripts/backup-db.mjs --verify <file.dump>        # checksum vs <file>.sha256 sidecar
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";

const args = process.argv.slice(2);
const fail = (reason) => {
  console.error(JSON.stringify({ status: "blocked", reason }));
  process.exit(1);
};

export function sha256File(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

const verifyIdx = args.indexOf("--verify");
if (verifyIdx >= 0) {
  const file = args[verifyIdx + 1];
  if (!file || !existsSync(file)) fail("--verify requires an existing dump file");
  const sidecar = `${file}.sha256`;
  if (!existsSync(sidecar)) fail(`checksum sidecar missing: ${basename(sidecar)} (fail-closed)`);
  const expected = readFileSync(sidecar, "utf8").trim().split(/\s+/)[0];
  const actual = sha256File(file);
  if (expected !== actual) fail("checksum mismatch: dump is corrupt or tampered (fail-closed)");
  console.log(JSON.stringify({ status: "verified", file: basename(file), sha256: actual }));
  process.exit(0);
}

const url = process.env.DATABASE_URL?.trim();
if (!url) fail("DATABASE_URL not configured; DB backup fails closed");
if (!/^postgres(ql)?:\/\//.test(url)) fail("DATABASE_URL must use postgres:// or postgresql:// scheme");
const backupDir = resolve(process.env.TRIAPP_BACKUP_DIR || "../TRIAPP-backups");
const pgDump = spawnSync("pg_dump", ["--version"], { encoding: "utf8" });

if (args.includes("--dry-run")) {
  console.log(
    JSON.stringify({
      status: pgDump.status === 0 ? "dry_run_ok" : "dry_run_blocked",
      pgDumpAvailable: pgDump.status === 0,
      pgDumpVersion: pgDump.status === 0 ? pgDump.stdout.trim() : null,
      backupDir,
      databaseUrlConfigured: true,
      note: "No dump taken. A real backup + restore drill on staging is still required for D-010 live closure.",
    }),
  );
  process.exit(pgDump.status === 0 ? 0 : 1);
}

if (pgDump.status !== 0) fail("pg_dump not installed or not on PATH");
mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const file = resolve(backupDir, `triapp-db-${stamp}.dump`);
try {
  execFileSync("pg_dump", ["--format=custom", "--no-owner", `--file=${file}`, url], {
    stdio: ["ignore", "ignore", "inherit"],
  });
} catch {
  fail("pg_dump failed");
}
const sha256 = sha256File(file);
writeFileSync(`${file}.sha256`, `${sha256}  ${basename(file)}\n`, "utf8");
console.log(JSON.stringify({ status: "verified", file, sha256 }));
