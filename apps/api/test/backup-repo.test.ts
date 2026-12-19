import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const script = fileURLToPath(new URL("../../../scripts/backup-repo.mjs", import.meta.url));

it("verifies a sibling backup and rejects repository and symlink destinations", () => {
  const root = mkdtempSync(join(tmpdir(), "triapp-backup-test-"));
  const repo = join(root, "TRIAPP");
  mkdirSync(repo);
  const git = (args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  try {
    git(["init"]);
    git(["config", "user.name", "Synthetic Test"]);
    git(["config", "user.email", "synthetic@example.invalid"]);
    writeFileSync(join(repo, "fixture.txt"), "synthetic");
    git(["add", "fixture.txt"]);
    git(["commit", "-m", "fixture"]);
    const run = (target: string) => spawnSync(process.execPath, [script], {
      cwd: repo, env: { ...process.env, TRIAPP_BACKUP_DIR: target }, encoding: "utf8",
    });
    const sibling = resolve(root, "TRIAPP-backups");
    const success = run(sibling);
    expect(success.status, success.stderr).toBe(0);
    const report = JSON.parse(success.stdout);
    expect(report.status).toBe("verified");
    const hash = createHash("sha256").update(readFileSync(report.bundlePath)).digest("hex");
    expect(hash).toBe(report.sha256);
    expect(readFileSync(report.checksumPath, "utf8")).toContain(hash);
    expect(run(join(repo, "inside")).status).not.toBe(0);
    const link = join(root, "outside-link");
    symlinkSync(repo, link, "dir");
    expect(run(link).status).not.toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
