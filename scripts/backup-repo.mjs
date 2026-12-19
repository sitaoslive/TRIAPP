import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";

function runGit(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

const repoRoot = runGit(["rev-parse", "--show-toplevel"], process.cwd());
const headSha = runGit(["rev-parse", "--short", "HEAD"], repoRoot);
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const defaultBackupDir = resolve(dirname(repoRoot), "TRIAPP-backups");
const backupDir = resolve(process.env.TRIAPP_BACKUP_DIR || defaultBackupDir);
const relativeBackupDir = relative(repoRoot, backupDir);
const backupInsideRepo =
  relativeBackupDir === "" ||
  (relativeBackupDir !== ".." &&
    !relativeBackupDir.startsWith(`..${sep}`) &&
    !isAbsolute(relativeBackupDir));

if (backupInsideRepo) {
  throw new Error(
    `Refusing to write backup inside repository working tree: ${backupDir}`,
  );
}

mkdirSync(backupDir, { recursive: true });

const bundleName = `triapp-${timestamp}-${headSha}.bundle`;
const bundlePath = resolve(backupDir, bundleName);
const checksumPath = `${bundlePath}.sha256`;

runGit(["bundle", "create", bundlePath, "--all"], repoRoot);
const verifyOutput = runGit(["bundle", "verify", bundlePath], repoRoot);

const bundleBytes = readFileSync(bundlePath);
const sha256 = createHash("sha256").update(bundleBytes).digest("hex");
writeFileSync(checksumPath, `${sha256}  ${basename(bundlePath)}\n`, "utf8");

const stats = statSync(bundlePath);
console.log(
  JSON.stringify(
    {
      status: "verified",
      headSha,
      bundlePath,
      checksumPath,
      sizeBytes: stats.size,
      sha256,
      verifyOutput,
    },
    null,
    2,
  ),
);
