#!/usr/bin/env node
/**
 * D-015 release automation (dry-run only): verifies everything a release
 * tag would need WITHOUT tagging, pushing, or deploying. Owner cuts the
 * tag (docs/operations/RELEASE_AND_BRANCH_PROTECTION.md).
 *   node scripts/release-check.mjs [--version X.Y.Z]
 * Checks: version sync (package.json == .env.example APP_VERSION ==
 * render.yaml APP_VERSION), CHANGELOG has an Unreleased/next entry,
 * COUNTS.generated.json is current, working tree state is reported.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const read = (rel) => readFileSync(resolve(root, rel), "utf8");
const failures = [];
const pkgVersion = JSON.parse(read("package.json")).version;
const argIdx = process.argv.indexOf("--version");
const targetVersion = argIdx >= 0 ? process.argv[argIdx + 1] : pkgVersion;
if (!/^\d+\.\d+\.\d+$/.test(targetVersion ?? "")) failures.push(`invalid semver: ${targetVersion}`);
if (targetVersion !== pkgVersion) {
  failures.push(`package.json version ${pkgVersion} != target ${targetVersion} (bump all three places first)`);
}
const envVersion = read(".env.example").match(/^APP_VERSION=(.+)$/m)?.[1]?.trim();
if (envVersion !== pkgVersion) failures.push(`.env.example APP_VERSION ${envVersion} != ${pkgVersion}`);
const renderVersion = read("render.yaml").match(/APP_VERSION[\s\S]{0,80}?value:\s*"?([\d.]+)"?/)?.[1];
if (renderVersion !== pkgVersion) failures.push(`render.yaml APP_VERSION ${renderVersion} != ${pkgVersion}`);
const changelog = read("CHANGELOG.md");
if (!/^## Unreleased/m.test(changelog) && !changelog.includes(`## ${pkgVersion}`)) {
  failures.push("CHANGELOG.md has neither Unreleased nor current-version entry");
}
try {
  // Supply-chain gate: offline lockfile provenance + npm audit high/critical.
  // Fails closed when the audit endpoint is unavailable. CI workflow step
  // (`npm run supply-chain:scan`) is owner-applied: the automation GitHub
  // App has no workflows permission.
  execFileSync("node", ["scripts/supply-chain-scan.mjs"], { encoding: "utf8" });
} catch {
  failures.push("supply-chain scan failed: run npm run supply-chain:scan");
}
try {
  execFileSync("node", ["scripts/docs-truth.mjs"], { encoding: "utf8" });
} catch {
  failures.push("COUNTS.generated.json stale: run node scripts/docs-truth.mjs --write");
}
let tree = "unknown";
try {
  tree = execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim()
    ? "dirty (commit before tagging)" : "clean";
} catch { /* not a git checkout */ }
let tags = [];
try {
  tags = execFileSync("git", ["tag", "--list"], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
} catch { /* ignore */ }
if (tags.includes(`v${pkgVersion}`)) failures.push(`tag v${pkgVersion} already exists`);
const report = {
  status: failures.length === 0 ? "ready_for_owner_tag" : "not_ready",
  version: pkgVersion, workingTree: tree, existingTags: tags,
  nextOwnerStep: failures.length === 0
    ? `git tag -a v${pkgVersion} -m "v${pkgVersion}" && git push origin v${pkgVersion} (owner only)`
    : "fix failures, re-run",
  failures,
};
console.log(JSON.stringify(report, null, 2));
process.exit(failures.length === 0 ? 0 : 1);
