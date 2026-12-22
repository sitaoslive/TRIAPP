import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  DEPLOYMENT_GATES, backupManifestVerify, branchProtectionCheck,
  credentialPresenceReport, dbParityCheck, envManifestCompleteness,
  evaluateDeploymentReadiness, rlsIsolationCheck, rollbackDrill,
  runProviderRoundtrip, soakProfileCheck, type GateEvidence,
} from "../src/modules/platform/deployment-readiness.js";

const now = new Date("2026-12-22T18:00:00Z");
const sha = "e93ba93";
const fullEvidence = (): GateEvidence[] => DEPLOYMENT_GATES.map((g) => ({
  gateId: g.id,
  state: g.requiredState,
  evidenceRef: `evidence:${g.id}:1`,
  verifiedAt: "2026-12-22T17:00:00Z",
  actorKind: g.ownerOnly ? "human" : "system",
  sha,
}));

describe("deployment readiness gate engine", () => {
  it("is NO-GO today with no evidence, naming every blocker", () => {
    const r = evaluateDeploymentReadiness({ now, releaseSha: sha, evidence: [] });
    expect(r.verdict).toBe("NO-GO");
    expect(r.blockers).toContain("secret_rotation");
    expect(r.blockers).toContain("production_go");
    expect(r.blockers.length).toBe(DEPLOYMENT_GATES.length);
  });
  it("GO only when every mandatory gate has current sufficient evidence", () => {
    const r = evaluateDeploymentReadiness({ now, releaseSha: sha, evidence: fullEvidence() });
    expect(r.verdict).toBe("GO");
    expect(r.blockers).toEqual([]);
  });
  it("fake GO: sandbox evidence cannot satisfy live gates", () => {
    const ev = fullEvidence().map((e) => ({ ...e, state: "sandbox_verified" as const }));
    const r = evaluateDeploymentReadiness({ now, releaseSha: sha, evidence: ev });
    expect(r.verdict).toBe("NO-GO");
    expect(r.blockers).toContain("provider_roundtrips");
  });
  it("fake GO: agent cannot attest owner-only gates", () => {
    const ev = fullEvidence().map((e) =>
      e.gateId === "secret_rotation" ? { ...e, actorKind: "agent" as const } : e);
    const r = evaluateDeploymentReadiness({ now, releaseSha: sha, evidence: ev });
    expect(r.verdict).toBe("NO-GO");
    expect(r.blockers).toEqual(["secret_rotation"]);
  });
  it("expired evidence and wrong-SHA evidence block", () => {
    const expired = fullEvidence().map((e) =>
      e.gateId === "staging_health" ? { ...e, verifiedAt: "2026-12-20T17:00:00Z" } : e);
    expect(evaluateDeploymentReadiness({ now, releaseSha: sha, evidence: expired }).blockers)
      .toEqual(["staging_health"]);
    const wrongSha = fullEvidence().map((e) =>
      e.gateId === "production_go" ? { ...e, sha: "deadbee" } : e);
    expect(evaluateDeploymentReadiness({ now, releaseSha: sha, evidence: wrongSha }).blockers)
      .toEqual(["production_go"]);
  });
});

describe("credential + env reporting", () => {
  it("reports presence by name only, never values", () => {
    const report = credentialPresenceReport(
      { GHL_API_KEY: "super-secret-value", STRIPE_SECRET_KEY: "" },
      ["GHL_API_KEY", "STRIPE_SECRET_KEY", "TELEGRAM_BOT_TOKEN"]);
    expect(report).toEqual([
      { name: "GHL_API_KEY", present: true },
      { name: "STRIPE_SECRET_KEY", present: false },
      { name: "TELEGRAM_BOT_TOKEN", present: false },
    ]);
    expect(JSON.stringify(report)).not.toContain("super-secret-value");
  });
  it("env manifest completeness diffs key sets", () => {
    const r = envManifestCompleteness({
      manifestKeys: ["A", "B", "C"], exampleKeys: ["A", "B", "X"], renderKeys: ["A"],
    });
    expect(r.missingFromExample).toEqual(["C"]);
    expect(r.missingFromRender).toEqual(["B", "C"]);
    expect(r.extraInExample).toEqual(["X"]);
  });
});

describe("db parity + rls", () => {
  it("flags missing tables/migrations and tables without RLS", () => {
    const r = dbParityCheck({
      expectedTables: ["a", "b"], observedTables: ["a"],
      expectedMigrations: ["m1", "m2"], appliedMigrations: ["m1"],
      rlsEnabledTables: [],
    });
    expect(r.ok).toBe(false);
    expect(r.missingTables).toEqual(["b"]);
    expect(r.missingMigrations).toEqual(["m2"]);
    expect(r.tablesWithoutRls).toEqual(["a"]);
  });
  it("wrong-tenant rows fail isolation", () => {
    expect(rlsIsolationCheck([{ workspaceId: "ws-1" }], "ws-1")).toBe(true);
    expect(rlsIsolationCheck([{ workspaceId: "ws-2" }], "ws-1")).toBe(false);
  });
});

describe("provider roundtrip harnesses", () => {
  const okTransport = { runStep: async (_p: string, step: string) => ({ ref: `ref:${step}` }) };
  it("sandbox roundtrip completes all steps for every provider shape", async () => {
    for (const provider of ["ghl", "stripe", "telegram", "youtube", "apify", "ltx",
      "omniroute_qwen4", "aca", "dataforseo", "gsc"] as const) {
      const r = await runProviderRoundtrip({
        provider, mode: "sandbox", credentialsPresent: false,
        ownerApproved: false, transport: okTransport,
      });
      expect(r.status).toBe("sandbox_verified");
      expect(r.stepsCompleted.length).toBeGreaterThanOrEqual(1);
    }
  });
  it("live roundtrip blocked without credentials or approval, transport untouched", async () => {
    let calls = 0;
    const counting = { runStep: async () => { calls++; return { ref: "x" }; } };
    const noCreds = await runProviderRoundtrip({
      provider: "stripe", mode: "live", credentialsPresent: false,
      ownerApproved: true, transport: counting,
    });
    expect(noCreds.status).toBe("blocked_owner");
    const noApproval = await runProviderRoundtrip({
      provider: "stripe", mode: "live", credentialsPresent: true,
      ownerApproved: false, transport: counting,
    });
    expect(noApproval.status).toBe("blocked_owner");
    expect(calls).toBe(0);
  });
  it("ambiguous POST requires reconciliation, zero retries", async () => {
    const ambiguous = {
      runStep: async (_p: string, step: string) => {
        if (step === "signed_webhook_capture") throw new Error("timeout: outcome ambiguous");
        return { ref: `ref:${step}` };
      },
    };
    const r = await runProviderRoundtrip({
      provider: "stripe", mode: "sandbox", credentialsPresent: false,
      ownerApproved: false, transport: ambiguous,
    });
    expect(r.status).toBe("reconciliation_required");
    expect(r.retries).toBe(0);
  });
});

describe("drills", () => {
  it("backup manifest hash verification catches tampering", () => {
    const content = "backup-bytes";
    const good = createHash("sha256").update(content).digest("hex");
    expect(backupManifestVerify([{ path: "db.dump", sha256: good, content }]).ok).toBe(true);
    expect(backupManifestVerify([{ path: "db.dump", sha256: good, content: "tampered" }]))
      .toEqual({ ok: false, mismatched: ["db.dump"] });
  });
  it("rollback on smoke failure, promote on pass", () => {
    expect(rollbackDrill({ smokePassed: false, previousSha: "aaa1111", candidateSha: "bbb2222" }))
      .toMatchObject({ action: "rollback", targetSha: "aaa1111" });
    expect(rollbackDrill({ smokePassed: true, previousSha: "aaa1111", candidateSha: "bbb2222" }))
      .toMatchObject({ action: "promote", targetSha: "bbb2222" });
  });
  it("soak profile enforces p95 and error budget", () => {
    expect(soakProfileCheck({ latenciesMs: [10, 20, 30, 40], errorCount: 0, maxP95Ms: 100, maxErrorRate: 0.01 }).ok).toBe(true);
    expect(soakProfileCheck({ latenciesMs: [10, 5000], errorCount: 1, maxP95Ms: 100, maxErrorRate: 0.01 }).ok).toBe(false);
    expect(soakProfileCheck({ latenciesMs: [], errorCount: 0, maxP95Ms: 100, maxErrorRate: 0.01 }).ok).toBe(false);
  });
  it("branch protection fixture check", () => {
    expect(branchProtectionCheck({
      protectedBranch: true, requiredChecks: ["ci"], releaseTag: "v0.1.0", releaseSha: sha,
    }).ok).toBe(true);
    expect(branchProtectionCheck({
      protectedBranch: false, requiredChecks: [], releaseTag: null, releaseSha: sha,
    }).reasons.length).toBe(3);
  });
});
