import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { evaluateSlo } from "../src/logging/observability.js";

const ROOT = resolve(process.cwd());
const run = (script: string, args: string[] = [], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [resolve(ROOT, "scripts", script), ...args], {
    cwd: ROOT, encoding: "utf8", env: { ...process.env, ...env }, timeout: 60_000,
  });

describe("Layer 10 SLO error-budget evaluation (SLO.md)", () => {
  it("healthy window: ok, budget math exact", () => {
    // 100k requests, 99.5% target => budget 500 errors; 100 used = 20%.
    const r = evaluateSlo({ totalRequests: 100_000, totalErrors: 100 });
    expect(r.status).toBe("ok");
    expect(r.errorBudget).toBe(500);
    expect(r.budgetConsumedFraction).toBeCloseTo(0.2);
    expect(r.budgetRemainingFraction).toBeCloseTo(0.8);
    expect(r.availability).toBeCloseTo(0.999);
    expect(r.freezeNonEssentialDeploys).toBe(false);
  });
  it("burn alerts: >2% of budget in 1h pages, >5% in 6h warns", () => {
    const crit = evaluateSlo({ totalRequests: 100_000, totalErrors: 50,
      burnWindows: [{ hours: 1, errors: 11 }] }); // 11/500 = 2.2% > 2%
    expect(crit.status).toBe("critical");
    expect(crit.burnAlerts[0]?.severity).toBe("critical");
    const warn = evaluateSlo({ totalRequests: 100_000, totalErrors: 50,
      burnWindows: [{ hours: 6, errors: 26 }] }); // 5.2% > 5%
    expect(warn.status).toBe("warning");
    const edge = evaluateSlo({ totalRequests: 100_000, totalErrors: 50,
      burnWindows: [{ hours: 1, errors: 10 }, { hours: 6, errors: 25 }] });
    expect(edge.status).toBe("ok"); // exactly at threshold does not fire
  });
  it("exhausted budget freezes deploys; tiny samples give no verdict", () => {
    const ex = evaluateSlo({ totalRequests: 100_000, totalErrors: 500 });
    expect(ex.status).toBe("exhausted");
    expect(ex.freezeNonEssentialDeploys).toBe(true);
    expect(evaluateSlo({ totalRequests: 5, totalErrors: 5 }).status).toBe("insufficient_data");
    expect(evaluateSlo({ totalRequests: 0, totalErrors: 0 }).availability).toBeNull();
  });
});

describe("Layer 10 staging preflight (local only, no network)", () => {
  it("passes local invariants and honestly lists BLOCKED owner/live items", () => {
    const r = run("staging-preflight.mjs");
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const out = JSON.parse(r.stdout.slice(r.stdout.indexOf("{")));
    expect(out.status).toBe("local_invariants_pass_blocked_live");
    expect(out.networkCalls).toBe(0);
    expect(out.checks.every((c: { status: string }) => c.status === "pass")).toBe(true);
    expect(out.blockedOwnerLive.length).toBeGreaterThanOrEqual(6);
    expect(out.note).toContain("NO-GO");
  });
});

describe("Layer 10 backup/restore fail-closed (sandbox drill evidence)", () => {
  it("db backup dry-run and restore drill refuse without live config", () => {
    expect(run("backup-db.mjs", ["--dry-run"], { DATABASE_URL: "" }).status).toBe(1);
    const drill = spawnSync(process.execPath, [resolve(ROOT, "scripts/db-restore-drill.mjs")], {
      cwd: ROOT, encoding: "utf8",
      env: { ...process.env, TRIAPP_DRILL_EPHEMERAL: "", TRIAPP_DRILL_SOURCE_URL: "", TRIAPP_DRILL_TARGET_URL: "" },
    });
    expect(drill.status).toBe(2);
    expect(drill.stderr).toContain("blocked");
  });
});
