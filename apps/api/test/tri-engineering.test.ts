import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runRepair, assertGeneratedCandidate } from "../../../scripts/tri-engineering.mjs";
import { BEGIN_MARKER, END_MARKER } from "../../../scripts/generate-schema-mirrors.mjs";
import { evaluateSelfImprovementProposal } from "../src/modules/learning/learning-engine.js";

const dirs: string[] = [];
afterEach(() => { for (const path of dirs.splice(0)) rmSync(path, { recursive: true, force: true }); });
const repoRoot = resolve(import.meta.dirname, "../../..");
function fixture() {
  const root = mkdtempSync(resolve(tmpdir(), "tri-engineering-")); dirs.push(root);
  function write(path: string, text: string) { const full = resolve(root, path); mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, text); }
  function git(...args: string[]) { return execFileSync("git", args, { cwd: root, encoding: "utf8" }); }
  git("init", "-q"); git("config", "user.name", "Test"); git("config", "user.email", "test@example.invalid");
  mkdirSync(resolve(root, "scripts"), { recursive: true });
  for (const script of ["docs-truth.mjs", "generate-schema-mirrors.mjs"]) copyFileSync(resolve(repoRoot, "scripts", script), resolve(root, "scripts", script));
  write("package.json", '{"version":"1.0.0"}');
  write("apps/api/src/http/routes.ts", '  path: "/v1/test",\n');
  const mirror = `CREATE TABLE IF NOT EXISTS jobs (status TEXT);\n${BEGIN_MARKER}\n${END_MARKER}\n`;
  write("apps/api/src/db/schema.ts", mirror);
  write("services/python-worker/src/triapp_worker/db.py", mirror);
  write("supabase/migrations/001.sql", "CREATE INDEX IF NOT EXISTS idx_jobs ON triapp.jobs (status);\n");
  for (const path of ["apps/api/test", "apps/web/test", "packages/contracts/test", "apps/android/app/src/test/java/studio/trinityai/tri"]) write(path + "/.keep", "");
  write("scripts/env-manifest.json", '{"variables":[]}');
  mkdirSync(resolve(root, "docs/operations"), { recursive: true });
  git("add", "."); git("commit", "-qm", "fixture source");
  execFileSync(process.execPath, ["scripts/docs-truth.mjs", "--write"], { cwd: root });
  const countsPath = resolve(root, "docs/operations/COUNTS.generated.json");
  const counts = JSON.parse(readFileSync(countsPath, "utf8")); counts.apiRoutes = 999;
  write("docs/operations/COUNTS.generated.json", JSON.stringify(counts, null, 2) + "\n");
  git("add", "."); git("commit", "-qm", "fixture drift");
  return { root, write, git };
}
describe("Bounded autonomous repository engineering", () => {
  it("detects drift without writing, repairs actual generated code and docs, and blocks unauthorized edits", () => {
    const { root, write, git } = fixture();
    expect(runRepair(root, false).status).toBe("repair_available");
    expect(git("status", "--porcelain")).toBe("");
    const result = runRepair(root, true);
    expect(result.status).toBe("candidate_prepared");
    expect(result.changed).toContain("apps/api/src/db/schema.ts");
    expect(result.changed).toContain("services/python-worker/src/triapp_worker/db.py");
    expect(result.changed).toContain("docs/operations/COUNTS.generated.json");
    expect(assertGeneratedCandidate(root)).toEqual(result.changed);
    write("apps/api/src/http/routes.ts", '  path: "/v1/unauthorized",\n');
    expect(() => assertGeneratedCandidate(root)).toThrow(/unauthorized path/);
  });
  it("rejects noncanonical generated file edits and dirty worktrees", () => {
    const { root, write } = fixture();
    runRepair(root, true);
    expect(() => runRepair(root, true)).toThrow(/clean disposable checkout/);
    const path = "apps/api/src/db/schema.ts";
    write(path, readFileSync(resolve(root, path), "utf8") + "-- non-generated change\n");
    expect(() => assertGeneratedCandidate(root)).toThrow(/outside canonical index block/);
  });
  it("rejects nonfinite or negative fabricated evaluation evidence", () => {
    const evidence = { testsPassed: 10, testsFailed: 0, regressionScore: 0, maxRegressionScore: 0,
      costDeltaCentsPerDay: 0, sampleSize: 20, metricBefore: 10, metricAfter: 12,
      touchesGovernanceOrFinance: false, rollbackPlan: "revert candidate" };
    for (const invalid of [{ testsFailed: -1 }, { metricAfter: Infinity }, { sampleSize: 20.5 }, { regressionScore: -1 }]) {
      const result = evaluateSelfImprovementProposal({ title: "repair", targetRef: "candidate", evidence: { ...evidence, ...invalid } });
      expect(result.decision).toBe("blocked_guardrails");
      expect(result.autoApplied).toBe(false);
    }
  });
});
