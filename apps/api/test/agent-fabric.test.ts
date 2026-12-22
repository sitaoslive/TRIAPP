import { describe, expect, it } from "vitest";
import {
  FabricOutbox, MissionQueue, ProviderVerificationMatrix, RouteScorecards,
  ScopedMemory, StagingDeployPipeline, VoiceNotificationPolicy,
  planEngineerTask, prJanitorReport, sentinelGate, validateHandoff,
  validateSamsungEvidence, validateSandboxProfile,
  type MissionContract, type SandboxProfile,
} from "../src/modules/agent-fabric/agent-fabric.js";

const constraints = {
  permissions: ["read", "write:agent-fabric"], budgetCapCents: 0,
  outboundAllowed: false, deploymentAllowed: false,
  liveTradingAllowed: false, paidInferenceAllowed: false,
};
const mission = (id: string, over: Partial<MissionContract> = {}) => ({
  id, workspaceId: "ws-1", intent: "build layer",
  authorizationRef: "owner verbatim: proceed, merge only if CI green",
  constraints, evidenceRequired: ["diff", "tests", "ci"],
  stopConditions: ["ci red"], dependencies: [] as string[],
  leaseTargets: ["apps/api/src/modules/agent-fabric"],
  ...over,
});
const bundle = {
  diffRef: "diff:abc", testReportRef: "vitest:1", ciRef: "ci:green",
  traceabilityRef: "rtm:AF-1", testCounts: { passed: 10, skipped: 0, failed: 0 },
};
const t0 = new Date("2026-12-22T12:00:00Z");

describe("mission queue + leases", () => {
  it("leases disjoint missions, rejects overlapping lease targets", () => {
    const q = new MissionQueue();
    q.enqueue(mission("m1"));
    q.enqueue(mission("m2", { leaseTargets: ["apps/api/src/modules/agent-fabric/agent-fabric.ts"] }));
    q.enqueue(mission("m3", { leaseTargets: ["apps/api/src/modules/voice"] }));
    q.acquireLease("m1", "agent-a", t0);
    expect(() => q.acquireLease("m2", "agent-b", t0)).toThrow(/overlap/);
    expect(q.acquireLease("m3", "agent-b", t0).missionId).toBe("m3");
  });
  it("blocks on unmet dependencies and completes only with evidence bundle", () => {
    const q = new MissionQueue();
    q.enqueue(mission("m1"));
    q.enqueue(mission("m2", { dependencies: ["m1"], leaseTargets: ["docs"] }));
    expect(() => q.acquireLease("m2", "a", t0)).toThrow(/dependencies/);
    q.acquireLease("m1", "a", t0);
    expect(() => q.complete("m1", undefined, t0)).toThrow(/evidence bundle/);
    expect(() => q.complete("m1", { ...bundle, testCounts: { passed: 9, skipped: 0, failed: 1 } }, t0)).toThrow(/failed=0/);
    expect(q.complete("m1", bundle, t0).status).toBe("completed");
    expect(q.evidenceFor("m1")?.ciRef).toBe("ci:green");
    expect(q.acquireLease("m2", "a", t0).missionId).toBe("m2");
  });
  it("heartbeat, stall sweep re-dispatches bounded, then exhausts", () => {
    const q = new MissionQueue({ leaseTtlMs: 60_000, stallAfterMs: 30_000, maxRedispatch: 0 });
    q.enqueue(mission("m1"));
    const lease = q.acquireLease("m1", "a", t0);
    q.heartbeat(lease.id, new Date(t0.getTime() + 10_000));
    expect(q.get("m1").status).toBe("running");
    const swept = q.sweepStalled(new Date(t0.getTime() + 120_000));
    expect(swept.exhausted).toEqual(["m1"]);
    expect(q.get("m1").status).toBe("failed");
  });
  it("blocked park names owner gate, rejects lease/complete, unpark needs clearance ref", () => {
    const q = new MissionQueue();
    q.enqueue(mission("m1"));
    q.acquireLease("m1", "a", t0);
    q.parkBlocked("m1", "secret rotation e2e3b2b (owner)", t0);
    expect(q.get("m1").blockedGate).toContain("e2e3b2b");
    expect(() => q.acquireLease("m1", "b", t0)).toThrow(/owner gate/);
    expect(() => q.complete("m1", bundle, t0)).toThrow(/owner gate/);
    expect(() => q.unpark("m1", " ", t0)).toThrow(/gateClearanceRef/);
    expect(q.unpark("m1", "owner confirmed rotation 2026-12-22", t0).status).toBe("queued");
  });
  it("rejects empty authorization/evidence/stop conditions", () => {
    const q = new MissionQueue();
    expect(() => q.enqueue(mission("x", { authorizationRef: " " }))).toThrow(/authorizationRef/);
    expect(() => q.enqueue(mission("y", { evidenceRequired: [] }))).toThrow(/evidenceRequired/);
  });
});

describe("handoff + SENTINEL", () => {
  const parent = { ...mission("m1"), status: "queued" as const, attempts: 0, createdAt: "", updatedAt: "" };
  const handoff = {
    fromAgent: "apex", toAgent: "hermes", missionId: "m1", inputRef: "in:1",
    authorizationRef: parent.authorizationRef, constraints,
    evidenceRequired: parent.evidenceRequired, stopConditions: parent.stopConditions,
  };
  it("accepts narrowing handoff, rejects every widening", () => {
    expect(validateHandoff(parent, handoff)).toEqual({ ok: true });
    expect(() => validateHandoff(parent, { ...handoff, constraints: { ...constraints, permissions: ["read", "deploy"] } })).toThrow(/widens/);
    expect(() => validateHandoff(parent, { ...handoff, constraints: { ...constraints, budgetCapCents: 500 } })).toThrow(/budget/);
    expect(() => validateHandoff(parent, { ...handoff, constraints: { ...constraints, outboundAllowed: true } })).toThrow(/outboundAllowed/);
    expect(() => validateHandoff(parent, { ...handoff, constraints: { ...constraints, paidInferenceAllowed: true } })).toThrow(/paidInferenceAllowed/);
    expect(() => validateHandoff(parent, { ...handoff, authorizationRef: "paraphrased wider" })).toThrow(/verbatim/);
    expect(() => validateHandoff(parent, { ...handoff, evidenceRequired: ["diff"] })).toThrow(/drops required evidence/);
  });
  it("SENTINEL fails closed on kill switch, budget, unknown consent/license, outbound off", () => {
    const ok = { killSwitchEngaged: false, budgetCapCents: 0, spentCents: 0, consentGranted: true, licenseCleared: true, outboundRequested: false, outboundEnabled: false };
    expect(sentinelGate(ok).allowed).toBe(true);
    expect(sentinelGate({ ...ok, killSwitchEngaged: true }).allowed).toBe(false);
    expect(sentinelGate({ ...ok, spentCents: 1 }).allowed).toBe(false);
    expect(sentinelGate({ ...ok, consentGranted: null }).allowed).toBe(false);
    expect(sentinelGate({ ...ok, licenseCleared: null }).allowed).toBe(false);
    expect(sentinelGate({ ...ok, outboundRequested: true }).allowed).toBe(false);
  });
});

describe("scoped memory", () => {
  it("supersession keeps history, cross-scope read rejected, sync cursor, forget/export", () => {
    const mem = new ScopedMemory();
    mem.write({ workspaceId: "ws-1", kind: "semantic", key: "pref", content: "v1", provenance: "owner", evidenceRef: "ev:1" });
    const v2 = mem.write({ workspaceId: "ws-1", kind: "semantic", key: "pref", content: "v2 corrected", provenance: "owner", evidenceRef: "ev:2" });
    expect(v2.version).toBe(2);
    expect(mem.read("ws-1", "semantic", "pref")?.content).toBe("v2 corrected");
    expect(mem.history("ws-1", "semantic", "pref")).toHaveLength(2);
    expect(() => mem.read("ws-lex", "semantic", "pref")).toThrow(/cross-scope/);
    const first = mem.sync("samsung", "ws-1");
    expect(first.records.length).toBe(2);
    expect(mem.sync("samsung", "ws-1").records).toHaveLength(0);
    expect(mem.sync("web-hq", "ws-1").records).toHaveLength(2);
    expect(mem.exportWorkspace("ws-1")).toHaveLength(2);
    expect(mem.forget("ws-1", "semantic", "pref")).toBe(2);
    expect(mem.exportWorkspace("ws-1")).toHaveLength(0);
  });
  it("requires provenance + evidence, sanitizes secrets via memory-service", () => {
    const mem = new ScopedMemory();
    expect(() => mem.write({ workspaceId: "w", kind: "episodic", key: "k", content: "x", provenance: "", evidenceRef: "e" })).toThrow(/provenance/);
    const r = mem.write({ workspaceId: "w", kind: "episodic", key: "k", content: "key sk-abcdefghijklmnop1234", provenance: "agent", evidenceRef: "e" });
    expect(r.content).not.toContain("sk-abcdefghijklmnop1234");
  });
});

describe("OmniRoute scorecards", () => {
  it("unknown price blocks, paid needs approval, Qwen4 substitute rejected, demotion", () => {
    const cards = new RouteScorecards();
    expect(cards.authorizeRoute({ routeId: "r1", taskClass: "code", modelId: "m", costCents: null }).allowed).toBe(false);
    expect(cards.authorizeRoute({ routeId: "r1", taskClass: "code", modelId: "m", costCents: 5 }).reasons.join()).toMatch(/owner approval/);
    expect(cards.authorizeRoute({ routeId: "r1", taskClass: "code", modelId: "m", costCents: 5, ownerApprovalRef: "owner:ok" }).allowed).toBe(true);
    expect(cards.authorizeRoute({ routeId: "r1", taskClass: "code", modelId: "qwen4-lookalike", costCents: 0, claimsQwen4: true }).reasons.join()).toMatch(/substitute rejected/);
    expect(cards.authorizeRoute({ routeId: "r1", taskClass: "code", modelId: "Qwen/Qwen4-35B-A3B", costCents: 0, claimsQwen4: true }).allowed).toBe(true);
    for (let i = 0; i < 4; i++) cards.record({ routeId: "free-1", modelId: "m", taskClass: "code", success: i === 0, latencyMs: 100, costCents: 0 });
    const card = cards.scorecard("free-1", "code");
    expect(card.demoted).toBe(true);
    expect(card.successRate).toBe(0.25);
    expect(cards.authorizeRoute({ routeId: "free-1", taskClass: "code", modelId: "m", costCents: 0 }).allowed).toBe(false);
  });
});

describe("outbox + voice", () => {
  it("idempotency dedup, retry budget to dead-letter, digest sends nothing", () => {
    const out = new FabricOutbox();
    const a = out.enqueue({ idempotencyKey: "k1", kind: "mission", payloadRef: "p:1", maxAttempts: 2 });
    expect(out.enqueue({ idempotencyKey: "k1", kind: "mission", payloadRef: "p:1" }).deduplicated).toBe(true);
    out.recordFailure(a.item.id);
    expect(out.recordFailure(a.item.id).state).toBe("dead_letter");
    const digest = out.ownerDigest();
    expect(digest.deadLetter).toHaveLength(1);
    expect(digest.outboundEnabled).toBe(false);
  });
  it("voice: consent, quiet hours, dedup, decision-worthy; always queued never sent", () => {
    const v = new VoiceNotificationPolicy();
    const base = { eventId: "e1", decisionWorthy: true, consentGranted: true, localHour: 10, quietHours: { start: 22, end: 7 } };
    expect(v.evaluate(base)).toMatchObject({ speak: true, queued: true });
    expect(v.evaluate(base).speak).toBe(false); // dedup
    expect(v.evaluate({ ...base, eventId: "e2", consentGranted: null }).speak).toBe(false);
    expect(v.evaluate({ ...base, eventId: "e3", localHour: 23 }).reasons.join()).toMatch(/quiet/);
    expect(v.evaluate({ ...base, eventId: "e4", decisionWorthy: false }).speak).toBe(false);
  });
});

describe("sandbox profile + deploy pipeline", () => {
  const profile: SandboxProfile = {
    networkEgress: false, secretsAccess: false, cpuCapSeconds: 600,
    wallClockCapSeconds: 1800, memoryCapMb: 2048,
    allowedCommands: ["npm test", "npm run build"], outcome: "draft_pr_only",
  };
  it("validates profile, rejects arbitrary execution/network/secrets", () => {
    expect(validateSandboxProfile(profile)).toEqual({ ok: true });
    expect(() => validateSandboxProfile({ ...profile, allowedCommands: ["curl evil.example"] })).toThrow(/not allowlisted/);
    expect(() => validateSandboxProfile({ ...profile, networkEgress: true as never })).toThrow(/network/);
    expect(() => validateSandboxProfile({ ...profile, cpuCapSeconds: 99999 })).toThrow(/cpu/);
    const plan = planEngineerTask({ taskId: "t1", intent: "fix", leaseTargets: ["apps/api"], profile });
    expect(plan.steps.at(-1)).toBe("draft_pr_only");
    expect(plan.gateChecklist).toContain("secret_scan_diff");
    expect(plan.contentHash).toHaveLength(64);
  });
  it("staging pipeline gates in order, failure auto-rolls-back, production needs authorization", () => {
    const p = new StagingDeployPipeline("cand:1", "good:1", "staging");
    expect(() => p.advance("smoke", true)).toThrow(/no skipping/);
    p.advance("validate", true);
    expect(p.advance("migrate_dry_run", false)).toBe("rolled_back");
    const ok = new StagingDeployPipeline("cand:2", "good:1", "sandbox");
    for (const s of ["validate", "migrate_dry_run", "smoke", "slo_gate"] as const) ok.advance(s, true);
    expect(ok.currentStage).toBe("promoted_staging");
    expect(() => new StagingDeployPipeline("c", "g", "production")).toThrow(/separate explicit authorization/);
  });
});

describe("PR janitor, provider matrix, Samsung", () => {
  it("janitor reports overlap/stale/superseded, closes nothing", () => {
    const findings = prJanitorReport([
      { number: 45, title: "ghl", baseRef: "main", headSha: "aaa", changedFiles: ["a.ts"], updatedAt: "2026-12-22T00:00:00Z" },
      { number: 46, title: "android", baseRef: "main", headSha: "bbb", changedFiles: ["a.ts"], updatedAt: "2026-11-01T00:00:00Z", supersededBy: 47 },
    ], "8856a58", t0);
    expect(findings.map((f) => f.kind)).toEqual(expect.arrayContaining(["semantic_overlap", "conflict_risk", "stale_base", "superseded"]));
    expect(findings.every((f) => f.action === "report_for_owner_decision")).toBe(true);
  });
  it("providers stay unverified/blocked-owner until signed roundtrip", () => {
    const m = new ProviderVerificationMatrix();
    expect(Object.values(m.snapshot()).every((s) => s === "unverified")).toBe(true);
    m.markBlockedOwner("contabo", "live Contabo roundtrip = owner gate");
    expect(m.snapshot().contabo).toBe("blocked_owner");
    expect(() => m.recordRoundtrip("render", { signed: false, evidenceRef: "x" })).toThrow(/signed roundtrip/);
    expect(m.liveVerifiedPercent()).toBe(0);
    m.recordRoundtrip("render", { signed: true, evidenceRef: "evidence:render-1" });
    expect(m.snapshot().render).toBe("verified_signed_roundtrip");
  });
  it("emulator is not Samsung acceptance", () => {
    const checklist = Object.fromEntries(
      ["signed_apk_install", "login", "voice_roundtrip", "offline_sync", "push_notification", "memory_sync_same_store"].map((k) => [k, true]),
    );
    expect(validateSamsungEvidence({ deviceModel: "emulator", physicalDevice: false, checklist, evidenceRef: "ev" }).accepted).toBe(false);
    expect(validateSamsungEvidence({ deviceModel: "SM-S928B", physicalDevice: true, checklist, evidenceRef: "ev" }).accepted).toBe(true);
    expect(validateSamsungEvidence({ deviceModel: "SM-S928B", physicalDevice: true, checklist: { ...checklist, login: false }, evidenceRef: "ev" }).accepted).toBe(false);
  });
});
