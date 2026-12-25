#!/usr/bin/env node
/**
 * Supply-chain vulnerability + provenance scan.
 *
 * Offline lockfile gate (no network, deterministic):
 *   FAIL  third-party entry without a sha512 integrity hash
 *   FAIL  resolved URL outside the registry allowlist
 *         (default: https://registry.npmjs.org/ only)
 *   FAIL  git/file/link dependency spec anywhere in the lockfile
 *         (workspace link stubs for this repo's own packages excepted)
 *   FAIL  dependency spec in any workspace package.json using
 *         git+/github:/file:/link:/http(s) tarball URLs
 *
 * Vulnerability gate:
 *   Runs `npm audit --json` and FAILs on any high/critical advisory.
 *   An audit that cannot run (network/policy/registry error) is a
 *   FAILURE, never a pass: absence of evidence is not evidence of safety.
 *   --audit-json <file> evaluates a saved audit report instead (fixtures,
 *   air-gapped review of a report produced elsewhere).
 *   --offline skips the vulnerability gate explicitly and reports
 *   audit: "skipped_offline" so callers cannot mistake it for a pass.
 *
 * CI wiring note (owner-applied): the GitHub App used by automation has
 * no workflows permission, so adding
 *     - run: npm run supply-chain:scan
 * to .github/workflows/ci.yml is an owner step. Until then the scan is
 * wired into `npm run release:check`, which fails closed on it.
 *
 * Usage: node scripts/supply-chain-scan.mjs
 *          [--lockfile <p>] [--audit-json <p>] [--offline] [--json]
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { readLockfilePackages, thirdPartyPackages } from "./lib/lockfile-packages.mjs";

const REGISTRY_ALLOWLIST = ["https://registry.npmjs.org/"];
const INTEGRITY_RE = /^sha512-[A-Za-z0-9+/]+={0,2}$/;
const FORBIDDEN_SPEC_RE = /^(git\+|git:|github:|file:|link:|https?:\/\/)/i;

function argValue(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const lockfilePath = resolve(argValue("--lockfile", "package-lock.json"));
const auditJsonPath = argValue("--audit-json", null);
const offline = process.argv.includes("--offline");
const asJson = process.argv.includes("--json");

const failures = [];
const warnings = [];

// ---- Offline lockfile gate -------------------------------------------------
let thirdParty = [];
try {
  const { packages } = readLockfilePackages(lockfilePath);
  thirdParty = thirdPartyPackages(packages);
  const workspaceDirs = new Set(packages.filter((p) => p.workspace).map((p) => p.path));
  for (const pkg of packages) {
    // Workspace link stubs point at this repo's own directories; every
    // other link/file/git resolution is a provenance failure.
    if (pkg.link && !(pkg.resolved && workspaceDirs.has(pkg.resolved))) {
      failures.push(`${pkg.path}: link dependency outside workspace allowlist`);
    }
    if (pkg.resolved && /^(git\+|git:|github:|file:)/i.test(pkg.resolved)) {
      failures.push(`${pkg.path}: forbidden resolved spec ${pkg.resolved}`);
    }
  }
  for (const pkg of thirdParty) {
    if (!pkg.integrity || !INTEGRITY_RE.test(pkg.integrity)) {
      failures.push(`${pkg.name}@${pkg.version} (${pkg.path}): missing/invalid sha512 integrity`);
    }
    if (!pkg.resolved || !REGISTRY_ALLOWLIST.some((r) => pkg.resolved.startsWith(r))) {
      failures.push(`${pkg.name}@${pkg.version} (${pkg.path}): resolved outside registry allowlist: ${pkg.resolved ?? "null"}`);
    }
  }
} catch (err) {
  failures.push(`lockfile unreadable: ${err instanceof Error ? err.message : String(err)}`);
}

// Dependency specs declared in package.json files next to the lockfile and
// in each workspace the lockfile records.
try {
  const lock = JSON.parse(readFileSync(lockfilePath, "utf8"));
  const rootDir = dirname(lockfilePath);
  const manifestDirs = new Set(["."]);
  for (const path of Object.keys(lock.packages ?? {})) {
    if (path && !path.includes("node_modules/")) manifestDirs.add(path);
  }
  for (const dir of manifestDirs) {
    const manifestPath = resolve(rootDir, dir, "package.json");
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
      for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
        if (typeof spec === "string" && FORBIDDEN_SPEC_RE.test(spec.trim())) {
          failures.push(`${dir}/package.json ${field}.${name}: forbidden dependency spec ${spec}`);
        }
      }
    }
  }
} catch (err) {
  failures.push(`manifest scan failed: ${err instanceof Error ? err.message : String(err)}`);
}

// ---- Vulnerability gate ------------------------------------------------------
let audit = "skipped_offline";
let vulnCounts = null;
function evaluateAuditReport(report, source) {
  const counts = report?.metadata?.vulnerabilities;
  if (!counts || typeof counts !== "object") {
    failures.push(`npm audit (${source}): report has no vulnerability metadata; treating as unavailable`);
    return "unavailable";
  }
  vulnCounts = counts;
  const blocking = (counts.high ?? 0) + (counts.critical ?? 0);
  if (blocking > 0) {
    const names = Object.entries(report.vulnerabilities ?? {})
      .filter(([, v]) => v.severity === "high" || v.severity === "critical")
      .map(([name, v]) => `${name} (${v.severity})`);
    failures.push(`npm audit: ${blocking} high/critical vulnerabilities: ${names.join(", ") || "see report"}`);
    return "failed";
  }
  if ((counts.moderate ?? 0) + (counts.low ?? 0) > 0) {
    warnings.push(`npm audit: ${counts.moderate ?? 0} moderate, ${counts.low ?? 0} low (below gate)`);
  }
  return "passed";
}

if (auditJsonPath) {
  try {
    audit = evaluateAuditReport(JSON.parse(readFileSync(resolve(auditJsonPath), "utf8")), auditJsonPath);
  } catch (err) {
    failures.push(`npm audit fixture unreadable: ${err instanceof Error ? err.message : String(err)}`);
    audit = "unavailable";
  }
} else if (!offline) {
  let stdout = "";
  try {
    stdout = execFileSync("npm", ["audit", "--json"], {
      cwd: dirname(lockfilePath), encoding: "utf8", timeout: 120_000,
    });
  } catch (err) {
    // npm audit exits non-zero when vulnerabilities exist; its JSON is
    // still on stdout. Only a missing/unparseable report is unavailable.
    stdout = typeof err?.stdout === "string" ? err.stdout : "";
  }
  const jsonStart = stdout.indexOf("{");
  let report = null;
  if (jsonStart >= 0) {
    try { report = JSON.parse(stdout.slice(jsonStart)); } catch { report = null; }
  }
  if (report && report.metadata?.vulnerabilities) {
    audit = evaluateAuditReport(report, "live");
  } else {
    failures.push("npm audit unavailable (network/policy/registry error); vulnerability gate fails closed");
    audit = "unavailable";
  }
}

const report = {
  status: failures.length === 0 ? "passed" : "failed",
  lockfile: lockfilePath,
  thirdPartyPackages: thirdParty.length,
  registryAllowlist: REGISTRY_ALLOWLIST,
  audit,
  vulnerabilities: vulnCounts,
  failures,
  warnings,
};
if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`supply-chain scan: ${report.status} (${thirdParty.length} third-party packages, audit=${audit})`);
  for (const w of warnings) console.log(`  WARN ${w}`);
  for (const f of failures) console.log(`  FAIL ${f}`);
}
process.exit(failures.length === 0 ? 0 : 1);
