#!/usr/bin/env node
/**
 * Deterministic, bounded engineering repair in a clean disposable checkout.
 * Only canonical generated documentation and index mirror blocks are repairable.
 * Never evaluates model-generated code, executes arbitrary commands, publishes,
 * deploys, or changes the canonical migrations, workflows or security policy.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applyGeneratedBlock, generatedIndexBlock, MIRROR_FILES } from "./generate-schema-mirrors.mjs";

const DOCS = ["docs/operations/COUNTS.generated.json", "docs/operations/CERTIFICATION.generated.md"];
export const REPAIR_PATHS = Object.freeze([...DOCS, ...MIRROR_FILES]);
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

function run(repo, cmd, args) {
  const result = spawnSync(cmd, args, { cwd: repo, encoding: "utf8", timeout: 30_000, maxBuffer: 2 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: "C.UTF-8", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
  if (result.error || result.signal || result.status === null) throw new Error(`Execution failed: ${cmd} ${args[0]}`);
  return result;
}
function git(repo, ...args) {
  const result = run(repo, "git", args);
  if (result.status !== 0) throw new Error(`Git check failed: ${args[0]}`);
  return result.stdout;
}
function check(repo, script, args, driftStatus) {
  const result = run(repo, process.execPath, [script, ...args]);
  if (result.status === 0) return false;
  let data;
  try { data = JSON.parse(result.stderr.trim()); } catch { throw new Error(`Unexpected generator error: ${script}`); }
  if (result.status !== 1 || data.status !== driftStatus ||
      (driftStatus === "failed" && !Array.isArray(data.drift))) {
    throw new Error(`Non-repairable generator failure: ${script}`);
  }
  return true;
}
export function assertGeneratedCandidate(repo) {
  const changed = git(repo, "diff", "--name-only", "-z", "HEAD").split("\0").filter(Boolean);
  if (changed.length > REPAIR_PATHS.length || changed.some(path => !REPAIR_PATHS.includes(path))) {
    throw new Error("Candidate changed an unauthorized path");
  }
  if (git(repo, "ls-files", "--others", "--exclude-standard", "-z")) throw new Error("Candidate created untracked files");
  // Refuse mode changes, additions, deletes, renames and submodule changes.
  const kinds = git(repo, "diff", "--name-status", "HEAD").trim().split("\n").filter(Boolean);
  if (kinds.some(line => !line.startsWith("M\t")) || git(repo, "diff", "--summary", "HEAD").trim()) {
    throw new Error("Candidate changed tracked file identity or mode");
  }
  const block = generatedIndexBlock(repo);
  for (const path of MIRROR_FILES) {
    const base = git(repo, "show", `HEAD:${path}`);
    const actual = readFileSync(resolve(repo, path), "utf8");
    if (applyGeneratedBlock(base, block) !== actual) throw new Error("Candidate changed code outside canonical index block: " + path);
  }
  if (check(repo, "scripts/docs-truth.mjs", [], "failed") || check(repo, "scripts/generate-schema-mirrors.mjs", ["--check"], "drift")) {
    throw new Error("Candidate still has generated drift");
  }
  if (changed.some(path => DOCS.includes(path))) {
    // Re-derive documentation using the trusted canonical generator, and
    // restore candidate bytes even on failure. Only the timestamp differs.
    const before = DOCS.map(path => readFileSync(resolve(repo, path), "utf8"));
    try {
      if (run(repo, process.execPath, ["scripts/docs-truth.mjs", "--write"]).status !== 0) throw new Error("Documentation regeneration failed");
      const after = DOCS.map(path => readFileSync(resolve(repo, path), "utf8"));
      const timestamp = (content) => JSON.parse(content).generatedAt;
      const a = timestamp(before[0]); const b = timestamp(after[0]);
      if (typeof a !== "string" || Number.isNaN(Date.parse(a)) || typeof b !== "string" ||
          before.some((content, i) => content.replaceAll(a, b) !== after[i])) {
        throw new Error("Candidate documentation is not canonical generated output");
      }
    } finally { DOCS.forEach((path, i) => writeFileSync(resolve(repo, path), before[i])); }
  }
  return changed;
}

export function runRepair(repo, apply = false) {
  if (git(repo, "status", "--porcelain", "--untracked-files=all").trim()) throw new Error("Repair requires a clean disposable checkout");
  const baseSha = git(repo, "rev-parse", "HEAD").trim();
  const docsDrift = check(repo, "scripts/docs-truth.mjs", [], "failed");
  const indexDrift = check(repo, "scripts/generate-schema-mirrors.mjs", ["--check"], "drift");
  if (!docsDrift && !indexDrift) return { status: "clean", baseSha, changed: [], verification: "generator_checks_only" };
  if (!apply) return { status: "repair_available", baseSha, docsDrift, indexDrift, changed: [], verification: "not_executed" };
  for (const [needed, script, args] of [
    [docsDrift, "scripts/docs-truth.mjs", ["--write"]],
    [indexDrift, "scripts/generate-schema-mirrors.mjs", []],
  ]) {
    if (needed && run(repo, process.execPath, [script, ...args]).status !== 0) throw new Error("Generator failed: " + script);
  }
  const changed = assertGeneratedCandidate(repo);
  if (!changed.length) throw new Error("Drift detected but no candidate produced");
  return { status: "candidate_prepared", baseSha, changed, verification: "generator_checks_only" };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || args.some(arg => !["--apply", "--validate"].includes(arg))) throw new Error("Usage: tri-engineering.mjs [--apply|--validate]");
    const report = args[0] === "--validate" ? { status: "validated_paths_and_generators", changed: assertGeneratedCandidate(root) } : runRepair(root, args[0] === "--apply");
    console.log(JSON.stringify(report));
  } catch (error) { console.error(JSON.stringify({ status: "blocked", reason: error instanceof Error ? error.message : "Unknown repair error" })); process.exitCode = 1; }
}
