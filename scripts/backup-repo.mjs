import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";

function runGit(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

const repoRoot = realpathSync(runGit(["rev-parse", "--show-toplevel"], process.cwd()));
const headSha = runGit(["rev-parse", "--short", "HEAD"], repoRoot);
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const defaultBackupDir = resolve(dirname(repoRoot), "TRIAPP-backups");
const backupDir = resolve(process.env.TRIAPP_BACKUP_DIR || defaultBackupDir);

// Ported from historical PR #1 (also in #6/#10/#12): a plain prefix check
// misses symlink destinations that resolve back inside the repository.
function insideRepo(path) {
  const rel = relative(repoRoot, path);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep));
}

if (insideRepo(backupDir)) {
  throw new Error(
    `Refusing to write backup inside repository working tree: ${backupDir}`,
  );
}

mkdirSync(backupDir, { recursive: true });
if (insideRepo(realpathSync(backupDir))) {
  throw new Error("Refusing to write backup through a symlink into the repository");
}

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
