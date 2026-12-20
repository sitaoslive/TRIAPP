#!/usr/bin/env node
// D-010: database restore, fail-closed and dry-run by default.
//   node scripts/restore-db.mjs <file.dump>                 # dry-run: checksum + pg_restore --list
//   TRIAPP_RESTORE_CONFIRM=RESTORE DATABASE_URL=... \
//     node scripts/restore-db.mjs <file.dump> --execute     # real restore (owner-run, staging first)
// Refuses without: existing dump, matching .sha256 sidecar, DATABASE_URL,
// and (for --execute) the explicit confirmation env var. Never prints the URL.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";

const args = process.argv.slice(2);
const execute = args.includes("--execute");
const file = args.find((a) => !a.startsWith("--"));
const fail = (reason) => {
  console.error(JSON.stringify({ status: "blocked", reason }));
  process.exit(1);
};

if (!file || !existsSync(file)) fail("restore requires an existing dump file argument");
const sidecar = `${file}.sha256`;
if (!existsSync(sidecar)) fail(`checksum sidecar missing: ${basename(sidecar)} (fail-closed)`);
const expected = readFileSync(sidecar, "utf8").trim().split(/\s+/)[0];
const actual = createHash("sha256").update(readFileSync(file)).digest("hex");
if (expected !== actual) fail("checksum mismatch: dump is corrupt or tampered (fail-closed)");

const pgRestore = spawnSync("pg_restore", ["--version"], { encoding: "utf8" });
const listable =
  pgRestore.status === 0
    ? spawnSync("pg_restore", ["--list", file], { encoding: "utf8" }).status === 0
    : false;

if (!execute) {
  console.log(
    JSON.stringify({
      status: "dry_run_ok",
      file: basename(file),
      sha256: actual,
      checksumVerified: true,
      pgRestoreAvailable: pgRestore.status === 0,
      dumpListable: listable,
      note: "Dry-run only; nothing restored. Execute requires --execute + TRIAPP_RESTORE_CONFIRM=RESTORE + DATABASE_URL (staging first).",
    }),
  );
  process.exit(0);
}

const url = process.env.DATABASE_URL?.trim();
if (!url) fail("DATABASE_URL not configured; restore fails closed");
if (process.env.TRIAPP_RESTORE_CONFIRM !== "RESTORE") {
  fail("TRIAPP_RESTORE_CONFIRM=RESTORE is required for --execute (fail-closed)");
}
if (pgRestore.status !== 0) fail("pg_restore not installed or not on PATH");
const started = Date.now();
try {
  execFileSync("pg_restore", ["--clean", "--if-exists", "--no-owner", "-d", url, file], {
    stdio: ["ignore", "inherit", "inherit"],
  });
} catch {
  fail("pg_restore failed");
}
console.log(
  JSON.stringify({
    status: "restored",
    file: basename(file),
    sha256: actual,
    durationMs: Date.now() - started,
    note: "Record this drill (date, duration, target) in docs/BACKUP_AND_RECOVERY.md.",
  }),
);
