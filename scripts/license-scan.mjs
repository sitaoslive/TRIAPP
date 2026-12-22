#!/usr/bin/env node
/**
 * License inventory + policy gate (Layer 5 quality gates, 2026-12-22).
 * Reads package-lock.json only — no network, no new deps.
 *
 * Policy (production = lockfile entries without dev:true):
 *   FAIL  missing/unknown license (absent, UNLICENSED, SEE LICENSE form
 *         without an electable SPDX alternative recorded in the allowlist)
 *   FAIL  strong copyleft in production: GPL-*, AGPL-*, SSPL-* (LGPL is
 *         weak copyleft and is NOT matched by the GPL rule)
 *   FAIL  LGPL (weak copyleft) in production without an allowlist entry
 *   FAIL  expired allowlist entry (reviewBy in the past)
 *   WARN  strong copyleft / unknown in dev-only dependencies
 *   NOTE  MPL/EPL/CC-BY and other notice-bearing licenses are inventoried
 *         in the breakdown but do not fail the gate.
 * Allowlist: scripts/license-allowlist.json (exact package name or a
 * trailing-* prefix, plus exact license expression, reason, reviewBy).
 *
 * Usage: node scripts/license-scan.mjs [--lockfile <p>] [--allowlist <p>] [--json]
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { readLockfilePackages, thirdPartyPackages } from "./lib/lockfile-packages.mjs";

function argValue(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const lockfilePath = resolve(argValue("--lockfile", "package-lock.json"));
const allowlistPath = resolve(argValue("--allowlist", "scripts/license-allowlist.json"));
const asJson = process.argv.includes("--json");

// Strong copyleft tokens. The negative lookbehind keeps LGPL out of GPL.
const STRONG_COPYLEFT = /(?<![A-Z])GPL-|AGPL-|SSPL-/;
const WEAK_COPYLEFT = /LGPL-/;
const UNKNOWN_FORM = /SEE LICENSE|UNLICENSED/i;

function loadAllowlist(path) {
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  return Array.isArray(parsed.allowlist) ? parsed.allowlist : [];
}

function allowlistMatch(entries, pkg) {
  return entries.find((e) => {
    const nameOk = e.package.endsWith("*")
      ? pkg.name.startsWith(e.package.slice(0, -1))
      : e.package === pkg.name;
    return nameOk && e.license === pkg.license;
  });
}

const { packages } = readLockfilePackages(lockfilePath);
const thirdParty = thirdPartyPackages(packages);
const allowlist = loadAllowlist(allowlistPath);
const today = new Date().toISOString().slice(0, 10);

const failures = [];
const warnings = [];
const allowlisted = [];
const breakdown = {};
let prodCount = 0;
let devCount = 0;
let unknownCount = 0;

for (const entry of allowlist) {
  if (!entry.reviewBy || entry.reviewBy < today) {
    failures.push(`allowlist entry expired or undated: ${entry.package} (${entry.license}) reviewBy=${entry.reviewBy ?? "missing"}`);
  }
}

for (const pkg of thirdParty) {
  if (pkg.dev) devCount += 1;
  else prodCount += 1;
  const license = pkg.license ?? "(missing)";
  breakdown[license] = (breakdown[license] ?? 0) + 1;

  const unknown = !pkg.license || UNKNOWN_FORM.test(pkg.license);
  if (unknown) unknownCount += 1;
  const strong = pkg.license !== null && STRONG_COPYLEFT.test(pkg.license);
  const weak = pkg.license !== null && WEAK_COPYLEFT.test(pkg.license);
  if (!unknown && !strong && !weak) continue;

  const allowed = allowlistMatch(allowlist, pkg);
  const label = `${pkg.name}@${pkg.version} license=${license} dev=${pkg.dev}`;
  if (allowed && !strong) {
    allowlisted.push(label);
  } else if (!pkg.dev) {
    // Strong copyleft is never allowlistable through this gate; it needs a
    // signed owner license decision (docs/operations/LICENSE_DECISIONS.md).
    failures.push(label + (strong ? " [strong copyleft in production]" : unknown ? " [missing/unknown license in production]" : " [LGPL in production without allowlist entry]"));
  } else {
    warnings.push(label);
  }
}

const summary = {
  status: failures.length === 0 ? "ok" : "fail",
  packages: thirdParty.length,
  production: prodCount,
  dev: devCount,
  unknownLicenses: unknownCount,
  allowlisted: allowlisted.length,
  failures: failures.length,
  warnings: warnings.length,
  breakdown,
};

if (asJson) {
  console.log(JSON.stringify({ ...summary, allowlistedPackages: allowlisted, failureDetails: failures, warningDetails: warnings }, null, 2));
} else {
  console.log(`license-scan: ${thirdParty.length} third-party packages (${prodCount} production, ${devCount} dev)`);
  for (const [license, count] of Object.entries(breakdown).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${count}\t${license}`);
  }
  console.log(`unknown-form licenses: ${unknownCount}; allowlisted exceptions: ${allowlisted.length}`);
  for (const a of allowlisted) console.log(`  allowlisted: ${a}`);
  for (const w of warnings) console.log(`  warning (dev-only): ${w}`);
  for (const f of failures) console.error(`  FAIL: ${f}`);
  console.log(JSON.stringify({ status: summary.status, check: "license-scan", packages: summary.packages, production: prodCount, dev: devCount, failures: failures.length }));
}

process.exit(failures.length === 0 ? 0 : 1);
