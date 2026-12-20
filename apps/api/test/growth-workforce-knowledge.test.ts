import { describe, expect, it } from "vitest";
import {
  ControlledLearningRegistry,
  WORKFORCE_ROLES,
  WorkforceRegistry,
  buildParallelPlan,
  decideModelTier,
  getWorkforceRole,
} from "../src/modules/growth/workforce.js";
import { OrganizationalKnowledge } from "../src/modules/growth/knowledge.js";

const T0 = 1_700_000_000_000;
const BIZ = "biz-trinity";
const OTHER_BIZ = "biz-petwise";

function registryWithWorker() {
  const reg = new WorkforceRegistry({ maxActiveWorkers: 3, stallThresholdMs: 60_000 });
  reg.spawnWorker({
    workerId: "w-research", roleId: "growth-market-researcher", businessId: BIZ,
    spawnedBy: "owner", spawnerKind: "human_owner", ttlMs: 3_600_000, nowMs: T0,
  });
  return reg;
}

function planAndAuth(reg: WorkforceRegistry, overrides: Partial<Parameters<WorkforceRegistry["issueAuthorization"]>[0]> = {}) {
  reg.registerPlan({
    planId: "plan-1", businessId: BIZ, objective: "Publish approved post",
    steps: ["draft", "review", "publish"], acceptanceCriteria: ["owner approved copy"],
    budgetCents: 100, createdBy: "apex", createdAtMs: T0,
  });
  reg.issueAuthorization({
    authorizationId: "auth-1", planId: "plan-1", businessId: BIZ, subjectId: "w-social",
    capabilities: ["social.publish"], authorizedBy: "owner", authorizerKind: "human_owner",
    maxCostCents: 50, issuedAtMs: T0, expiresAtMs: T0 + 3_600_000, revoked: false,
    ...overrides,
  });
}

describe("G2 workforce roles (§§6-8)", () => {
  it("maps specialized families to canonical owners, no competing commander", () => {
    const families = new Set(WORKFORCE_ROLES.map((r) => r.family));
    expect(families).toEqual(new Set(["executive", "research", "production", "commercial", "verification"]));
    const owners = new Set(WORKFORCE_ROLES.map((r) => r.owner));
    for (const o of ["APEX", "HERMES", "NEXUS", "SENTINEL", "Creative Studio", "Social Planner"]) {
      expect(owners.has(o as never)).toBe(true);
    }
    expect(getWorkforceRole("growth-verifier").manifestAgentId).toBe("agent-sentinel-verifier");
    for (const r of WORKFORCE_ROLES) {
      for (const c of r.consequentialCapabilities) expect(r.capabilities).toContain(c);
    }
  });

  it("spawns temporary workers with default budget 0 and hard limits", () => {
    const reg = registryWithWorker();
    const w = reg.getWorker("w-research");
    expect(w.budgetCents).toBe(0);
    expect(w.expiresAtMs).toBe(T0 + 3_600_000);
    expect(() => reg.spawnWorker({
      workerId: "w2", roleId: "growth-market-researcher", businessId: BIZ,
      spawnedBy: "owner", spawnerKind: "human_owner", ttlMs: 999_999_999, nowMs: T0,
    })).toThrow(/ttlMs/);
    expect(() => reg.spawnWorker({
      workerId: "w3", roleId: "growth-market-researcher", businessId: BIZ,
      spawnedBy: "owner", spawnerKind: "human_owner", ttlMs: 1000, nowMs: T0, budgetCents: 501,
    })).toThrow(/USD 5\/day/);
    expect(() => reg.spawnWorker({
      workerId: "w4", roleId: "growth-market-researcher", businessId: BIZ,
      spawnedBy: "owner", spawnerKind: "human_owner", ttlMs: 1000, nowMs: T0,
      grantedCapabilities: ["social.publish"],
    })).toThrow(/outside role/);
  });

  it("NEGATIVE: worker cannot grant/expand own or peer permissions", () => {
    const reg = registryWithWorker();
    reg.spawnWorker({
      workerId: "w-peer", roleId: "growth-market-researcher", businessId: BIZ,
      spawnedBy: "owner", spawnerKind: "human_owner", ttlMs: 3_600_000, nowMs: T0,
      grantedCapabilities: ["memory.query"],
    });
    // self-grant by worker
    expect(() => reg.grantCapability({
      granterId: "w-peer", granterKind: "apex_executive", workerId: "w-peer",
      capability: "acquisition.markets", nowMs: T0,
    })).toThrow(/cannot grant or expand own or peer/);
    // peer grant by worker
    expect(() => reg.grantCapability({
      granterId: "w-research", granterKind: "apex_executive", workerId: "w-peer",
      capability: "acquisition.markets", nowMs: T0,
    })).toThrow(/cannot grant or expand own or peer/);
    // expansion beyond role even by human
    expect(() => reg.grantCapability({
      granterId: "owner", granterKind: "human_owner", workerId: "w-peer",
      capability: "social.publish", nowMs: T0,
    })).toThrow(/outside role/);
    // legitimate grant within role by human works
    const granted = reg.grantCapability({
      granterId: "owner", granterKind: "human_owner", workerId: "w-peer",
      capability: "acquisition.markets", nowMs: T0,
    });
    expect(granted.grantedCapabilities).toContain("acquisition.markets");
    // worker cannot issue authorizations or spawn peers
    reg.registerPlan({
      planId: "p-x", businessId: BIZ, objective: "x", steps: ["s"],
      acceptanceCriteria: ["a"], budgetCents: 0, createdBy: "apex", createdAtMs: T0,
    });
    expect(() => reg.issueAuthorization({
      authorizationId: "a-x", planId: "p-x", businessId: BIZ, subjectId: "w-peer",
      capabilities: ["memory.query"], authorizedBy: "w-research", authorizerKind: "apex_executive",
      maxCostCents: 0, issuedAtMs: T0, expiresAtMs: T0 + 1000, revoked: false,
    })).toThrow(/cannot issue authorizations/);
    expect(() => reg.spawnWorker({
      workerId: "w5", roleId: "growth-market-researcher", businessId: BIZ,
      spawnedBy: "w-research", spawnerKind: "apex_executive", ttlMs: 1000, nowMs: T0,
    })).toThrow(/cannot spawn peers/);
  });

  it("NEGATIVE: expired and over-limit workers are rejected", () => {
    const reg = registryWithWorker();
    expect(() => reg.authorizeAction({
      workerId: "w-research", capability: "memory.query", nowMs: T0 + 3_600_001,
    })).toThrow(/expired/);
    const reg2 = new WorkforceRegistry({ maxActiveWorkers: 1 });
    reg2.spawnWorker({
      workerId: "a", roleId: "growth-market-researcher", businessId: BIZ,
      spawnedBy: "owner", spawnerKind: "human_owner", ttlMs: 60_000, nowMs: T0,
      maxConcurrentTasks: 1, maxTurns: 1,
    });
    expect(() => reg2.spawnWorker({
      workerId: "b", roleId: "growth-market-researcher", businessId: BIZ,
      spawnedBy: "owner", spawnerKind: "human_owner", ttlMs: 60_000, nowMs: T0,
    })).toThrow(/concurrency limit/);
    reg2.beginTask("a", T0);
    expect(() => reg2.beginTask("a", T0)).toThrow(/concurrency limit/);
    reg2.endTask("a", T0);
    reg2.recordUsage("a", { turns: 1, nowMs: T0 });
    expect(() => reg2.authorizeAction({ workerId: "a", capability: "memory.query", nowMs: T0 }))
      .toThrow(/maxTurns/);
    // cost beyond default budget 0
    const reg3 = registryWithWorker();
    expect(() => reg3.authorizeAction({
      workerId: "w-research", capability: "memory.query", nowMs: T0, estimatedCostCents: 1,
    })).toThrow(/remaining budget/);
  });

  it("NEGATIVE: consequential action without plan+authorization is rejected", () => {
    const reg = new WorkforceRegistry();
    reg.spawnWorker({
      workerId: "w-social", roleId: "growth-social-planner", businessId: BIZ,
      spawnedBy: "owner", spawnerKind: "human_owner", ttlMs: 3_600_000, nowMs: T0, budgetCents: 100,
    });
    // drafting is non-consequential and allowed within scope
    expect(reg.authorizeAction({ workerId: "w-social", capability: "content.draft", nowMs: T0 }).allowed).toBe(true);
    expect(() => reg.authorizeAction({ workerId: "w-social", capability: "social.publish", nowMs: T0 }))
      .toThrow(/structured plan and an authorization record/);
    planAndAuth(reg);
    expect(reg.authorizeAction({
      workerId: "w-social", capability: "social.publish", nowMs: T0,
      planId: "plan-1", authorizationId: "auth-1", estimatedCostCents: 10,
    })).toEqual({ allowed: true, consequential: true, authorizationId: "auth-1" });
    // expired authorization
    expect(() => reg.authorizeAction({
      workerId: "w-social", capability: "social.publish", nowMs: T0 + 3_600_001,
      planId: "plan-1", authorizationId: "auth-1",
    })).toThrow(/expired/);
    // revoked authorization
    reg.revokeAuthorization("auth-1", "owner");
    expect(() => reg.authorizeAction({
      workerId: "w-social", capability: "social.publish", nowMs: T0,
      planId: "plan-1", authorizationId: "auth-1",
    })).toThrow(/revoked/);
    // self-authorization forbidden at issuance
    expect(() => planAndAuth(new WorkforceRegistry(), { authorizedBy: "w-social" }))
      .toThrow(/self-authorization/);
  });

  it("hierarchical delegation is depth/budget/scope bounded", () => {
    const reg = new WorkforceRegistry();
    reg.spawnWorker({
      workerId: "parent", roleId: "growth-commercial-strategist", businessId: BIZ,
      spawnedBy: "owner", spawnerKind: "human_owner", ttlMs: 3_600_000, nowMs: T0, budgetCents: 100,
    });
    const child = reg.delegate("parent", {
      workerId: "child", roleId: "growth-market-researcher", businessId: BIZ,
      ttlMs: 1_800_000, nowMs: T0, budgetCents: 40,
      grantedCapabilities: ["acquisition.markets", "memory.query"],
    });
    expect(child.delegationDepth).toBe(1);
    expect(child.parentWorkerId).toBe("parent");
    // capability expansion via delegation
    expect(() => reg.delegate("child", {
      workerId: "gc1", roleId: "growth-social-planner", businessId: BIZ,
      ttlMs: 1000, nowMs: T0, grantedCapabilities: ["social.publish"],
    })).toThrow(/never expands|exceeds parent grant/);
    // budget expansion
    expect(() => reg.delegate("parent", {
      workerId: "c2", roleId: "growth-market-researcher", businessId: BIZ,
      ttlMs: 1000, nowMs: T0, budgetCents: 101, grantedCapabilities: ["memory.query"],
    })).toThrow(/parent remaining budget/);
    // cross-business delegation
    expect(() => reg.delegate("parent", {
      workerId: "c3", roleId: "growth-market-researcher", businessId: OTHER_BIZ,
      ttlMs: 1000, nowMs: T0, grantedCapabilities: ["memory.query"],
    })).toThrow(/business isolation/);
    // depth bound: child -> grandchild ok (2), great-grandchild rejected
    reg.delegate("child", {
      workerId: "grandchild", roleId: "growth-market-researcher", businessId: BIZ,
      ttlMs: 900_000, nowMs: T0, grantedCapabilities: ["memory.query"],
    });
    expect(() => reg.delegate("grandchild", {
      workerId: "ggc", roleId: "growth-market-researcher", businessId: BIZ,
      ttlMs: 1000, nowMs: T0, grantedCapabilities: ["memory.query"],
    })).toThrow(/delegation depth/);
  });

  it("parallel plan produces dependency waves and rejects cycles/over-budget", () => {
    const plan = buildParallelPlan([
      { taskId: "research", roleId: "growth-market-researcher", dependsOn: [] },
      { taskId: "verify", roleId: "growth-verifier", dependsOn: [] },
      { taskId: "draft", roleId: "growth-content-producer", dependsOn: ["research"] },
      { taskId: "review", roleId: "growth-quality-inspector", dependsOn: ["draft", "verify"] },
    ], { maxParallelism: 2 });
    expect(plan.waves).toEqual([["research", "verify"], ["draft"], ["review"]]);
    expect(plan.totalEstimatedCostCents).toBe(0);
    expect(() => buildParallelPlan([
      { taskId: "a", roleId: "growth-verifier", dependsOn: ["b"] },
      { taskId: "b", roleId: "growth-verifier", dependsOn: ["a"] },
    ])).toThrow(/cycle/);
    expect(() => buildParallelPlan([
      { taskId: "a", roleId: "growth-verifier", dependsOn: [], estimatedCostCents: 10 },
    ])).toThrow(/exceeds budget/); // default budget 0
  });

  it("health, checkpoints, recovery and supervision", () => {
    const reg = registryWithWorker();
    reg.recordCheckpoint({
      checkpointId: "cp-1", workerId: "w-research", stepRef: "step-2",
      stateSummary: "sources collected", recordedAtMs: T0 + 1000,
    });
    reg.heartbeat("w-research", T0 + 2000, "degraded");
    expect(reg.getWorker("w-research").status).toBe("degraded");
    reg.markFailed("w-research", T0 + 3000);
    const recovery = reg.recoveryPlan("w-research", { nowMs: T0 + 4000, attemptsUsed: 0 });
    expect(recovery.action).toBe("resume_from_checkpoint");
    expect(recovery.checkpointId).toBe("cp-1");
    expect(reg.recoveryPlan("w-research", { nowMs: T0 + 4000, attemptsUsed: 2 }).action)
      .toBe("escalate_sentinel");
    const report = reg.supervise(T0 + 4000);
    expect(report.failed).toContain("w-research");
    const reg2 = registryWithWorker();
    const stalled = reg2.supervise(T0 + 120_000);
    expect(stalled.stalled).toContain("w-research");
    const expired = reg2.supervise(T0 + 3_600_001);
    expect(expired.expired).toContain("w-research");
    expect(reg2.recoveryPlan("w-research", { nowMs: T0 + 3_600_001, attemptsUsed: 0 }).action)
      .toBe("do_not_recover");
  });
});

describe("G2 OmniRoute tiering policy (§§10-11)", () => {
  const base = {
    deterministicPossible: false, specializedFreeAvailable: true,
    qwen4Available: true, subjectId: "w-1", nowMs: T0,
  };
  it("Tier A Qwen4 for complex, B specialized free, C lightweight/deterministic", () => {
    const a = decideModelTier({ ...base, complexity: "complex" });
    expect(a.tier).toBe("A");
    expect(a.modelHint).toBe("Qwen/Qwen4-35B-A3B");
    expect(a.freeWeightsAreNotFreeInference).toBe(true);
    expect(decideModelTier({ ...base, complexity: "standard" }).tier).toBe("B");
    expect(decideModelTier({ ...base, complexity: "trivial" }).tier).toBe("C");
    expect(decideModelTier({ ...base, complexity: "complex", deterministicPossible: true }).tier).toBe("C");
    expect(() => decideModelTier({ ...base, complexity: "trivial", requestedTier: "A" })).toThrow(/Tier C/);
    // Qwen4 unavailable: falls to B, never silently to paid D
    expect(decideModelTier({ ...base, complexity: "complex", qwen4Available: false }).tier).toBe("B");
    expect(() => decideModelTier({
      ...base, complexity: "complex", qwen4Available: false,
      specializedFreeAvailable: false, requestedTier: "A",
    })).toThrow(/never escalate silently to paid/);
  });

  it("NEGATIVE: Tier D NeoKens without explicit authorization/budget is rejected", () => {
    expect(() => decideModelTier({ ...base, complexity: "critical", requestedTier: "D", estimatedCostCents: 50 }))
      .toThrow(/explicit authorization/);
    const auth = { authorizationId: "auth-d", authorizedBy: "owner", subjectId: "w-1", expiresAtMs: T0 + 60_000 };
    // authorization but default budget 0
    expect(() => decideModelTier({
      ...base, complexity: "critical", requestedTier: "D", estimatedCostCents: 50, authorization: auth,
    })).toThrow(/budget > 0/);
    // self-authorized
    expect(() => decideModelTier({
      ...base, complexity: "critical", requestedTier: "D", estimatedCostCents: 50,
      authorization: { ...auth, authorizedBy: "w-1" }, budgetCents: 500,
    })).toThrow(/other than the subject/);
    // over USD 5/day cap via spent
    expect(() => decideModelTier({
      ...base, complexity: "critical", requestedTier: "D", estimatedCostCents: 50,
      authorization: auth, budgetCents: 500, spentTodayCents: 480,
    })).toThrow(/USD 5-day cap/);
    // fully authorized within cap
    const d = decideModelTier({
      ...base, complexity: "critical", requestedTier: "D", estimatedCostCents: 50,
      authorization: auth, budgetCents: 200, spentTodayCents: 100,
    });
    expect(d.tier).toBe("D");
    expect(d.requiresExplicitAuthorization).toBe(true);
  });
});

describe("G2 controlled learning (§11)", () => {
  function candidate(reg: ControlledLearningRegistry) {
    reg.propose({
      artifactId: "prompt-outreach", kind: "prompt", version: 1,
      contentRef: "prompts/outreach@v1", proposedBy: "agent-1", nowMs: T0,
    });
    reg.recordEvaluation("prompt-outreach", 1, {
      evalScore: 0.9, baselineScore: 0.85, maxRegression: 0.02,
      testsPassed: 20, testsFailed: 0, sampleSize: 50, evaluatedAtMs: T0 + 1,
    });
  }

  it("NEGATIVE: activation without human approval or SENTINEL gate is rejected", () => {
    const reg = new ControlledLearningRegistry();
    candidate(reg);
    expect(() => reg.activate("prompt-outreach", 1, T0 + 2)).toThrow(/human approval/);
    reg.recordHumanApproval("prompt-outreach", 1, { approvedBy: "owner", approvedAtMs: T0 + 2, approverIsHuman: true });
    expect(() => reg.activate("prompt-outreach", 1, T0 + 3)).toThrow(/SENTINEL gate/);
    reg.recordSentinelGate("prompt-outreach", 1, {
      verdict: "fail", reviewedBy: "sentinel", reviewedAtMs: T0 + 3, notes: "tone risk",
    });
    expect(() => reg.activate("prompt-outreach", 1, T0 + 4)).toThrow(/SENTINEL gate/);
    reg.recordSentinelGate("prompt-outreach", 1, {
      verdict: "pass", reviewedBy: "sentinel", reviewedAtMs: T0 + 4, notes: "ok",
    });
    expect(reg.activate("prompt-outreach", 1, T0 + 5).status).toBe("active");
    // agent cannot approve own change; proposer cannot self-approve
    const reg2 = new ControlledLearningRegistry();
    candidate(reg2);
    expect(() => reg2.recordHumanApproval("prompt-outreach", 1, {
      approvedBy: "agent-2", approvedAtMs: T0, approverIsHuman: false,
    })).toThrow(/human approval/);
    expect(() => reg2.recordHumanApproval("prompt-outreach", 1, {
      approvedBy: "agent-1", approvedAtMs: T0, approverIsHuman: true,
    })).toThrow(/own learning change/);
  });

  it("regression gate blocks worse versions; versions supersede and roll back", () => {
    const reg = new ControlledLearningRegistry();
    candidate(reg);
    reg.recordHumanApproval("prompt-outreach", 1, { approvedBy: "owner", approvedAtMs: T0, approverIsHuman: true });
    reg.recordSentinelGate("prompt-outreach", 1, { verdict: "pass", reviewedBy: "sentinel", reviewedAtMs: T0, notes: "" });
    reg.activate("prompt-outreach", 1, T0);
    reg.propose({
      artifactId: "prompt-outreach", kind: "prompt", version: 2,
      contentRef: "prompts/outreach@v2", proposedBy: "agent-1", nowMs: T0 + 10,
    });
    reg.recordEvaluation("prompt-outreach", 2, {
      evalScore: 0.7, baselineScore: 0.9, maxRegression: 0.02,
      testsPassed: 20, testsFailed: 0, sampleSize: 50, evaluatedAtMs: T0 + 11,
    });
    expect(reg.regressionGate("prompt-outreach", 2).passed).toBe(false);
    reg.recordHumanApproval("prompt-outreach", 2, { approvedBy: "owner", approvedAtMs: T0 + 12, approverIsHuman: true });
    reg.recordSentinelGate("prompt-outreach", 2, { verdict: "pass", reviewedBy: "sentinel", reviewedAtMs: T0 + 12, notes: "" });
    expect(() => reg.activate("prompt-outreach", 2, T0 + 13)).toThrow(/regression/);
    expect(reg.activeVersion("prompt-outreach")?.version).toBe(1);
  });

  it("NEGATIVE: agents never rewrite auth policies, disable security, or deploy unreviewed", () => {
    const reg = new ControlledLearningRegistry();
    for (const kind of ["auth_policy", "disable_security", "unreviewed_deploy", "permission_expansion", "budget_increase"] as const) {
      expect(() => reg.propose({
        artifactId: `x-${kind}`, kind, version: 1, contentRef: "ref", proposedBy: "agent-1", nowMs: T0,
      })).toThrow(/controlled learning forbids/);
    }
    expect(() => reg.propose({
      artifactId: "skill-1", kind: "skill", version: 1, contentRef: "ref",
      proposedBy: "agent-1", nowMs: T0, touchesAuthPolicy: true,
    })).toThrow(/controlled learning forbids/);
  });
});

describe("G2 organizational knowledge (§§10-11)", () => {
  const provenance = { source: "crm-export", authorId: "analyst-1", method: "manual review", recordedAtMs: T0 };
  const evidence = [{ ref: "doc-1", kind: "source_document" as const, observedAtMs: T0, producedBy: "analyst-1" }];
  const reader = { readerId: "r-1", businessId: BIZ, nowMs: T0 + 1000 };

  function seeded() {
    const kb = new OrganizationalKnowledge();
    kb.record({
      entryId: "fact-1", businessId: BIZ, kind: "fact", title: "Price list verified",
      summary: "Starter plan is USD 49/mo per signed price list.", evidence,
      provenance, confidence: 0.95, verification: "verified", tags: ["pricing"], nowMs: T0,
    });
    kb.record({
      entryId: "hyp-1", businessId: BIZ, kind: "hypothesis", title: "Clinics churn less",
      summary: "Hypothesis: clinics retain better than retail.", provenance,
      confidence: 0.4, verification: "unverified", tags: ["retention"], nowMs: T0,
    });
    kb.record({
      entryId: "assert-1", businessId: BIZ, kind: "assertion", title: "Market is huge",
      summary: "Unverified claim from a blog post.", provenance,
      confidence: 0.3, verification: "unverified", tags: ["market"], nowMs: T0,
    });
    kb.record({
      entryId: "fact-other", businessId: OTHER_BIZ, kind: "fact", title: "Petwise price",
      summary: "Other business secret.", evidence, provenance,
      confidence: 0.9, verification: "verified", tags: ["pricing"], nowMs: T0,
    });
    return kb;
  }

  it("layered title/summary/evidence with provenance and flags", () => {
    const kb = seeded();
    const titleOnly = kb.read("fact-1", reader, "title");
    expect(titleOnly.summary).toBeNull();
    expect(titleOnly.evidence).toBeNull();
    const full = kb.read("fact-1", reader, "evidence");
    expect(full.evidence).toHaveLength(1);
    expect(full.provenance.source).toBe("crm-export");
    expect(full.authoritative).toBe(true);
    const assertion = kb.read("assert-1", reader);
    expect(assertion.flagged).toBe(true);
    expect(assertion.authoritative).toBe(false);
    expect(kb.stats(BIZ)).toEqual({ facts: 1, hypotheses: 1, assertions: 1, flagged: 2, superseded: 0 });
  });

  it("NEGATIVE: hypothesis-as-fact is rejected everywhere", () => {
    const kb = seeded();
    expect(kb.read("hyp-1", reader).authoritative).toBe(false);
    expect(() => kb.readAuthoritative("hyp-1", reader)).toThrow(/not authoritative/);
    expect(() => kb.readAuthoritative("assert-1", reader)).toThrow(/not authoritative/);
    expect(kb.readAuthoritative("fact-1", reader).entryId).toBe("fact-1");
    // cannot store unverified/low-confidence/no-evidence claims as facts
    expect(() => kb.record({
      entryId: "bad-1", businessId: BIZ, kind: "fact", title: "t", summary: "s",
      provenance, confidence: 0.95, verification: "unverified", evidence, nowMs: T0,
    })).toThrow(/must be verified/);
    expect(() => kb.record({
      entryId: "bad-2", businessId: BIZ, kind: "fact", title: "t", summary: "s",
      provenance, confidence: 0.95, verification: "verified", nowMs: T0,
    })).toThrow(/evidence/);
    expect(() => kb.record({
      entryId: "bad-3", businessId: BIZ, kind: "fact", title: "t", summary: "s",
      provenance, confidence: 0.5, verification: "verified", evidence, nowMs: T0,
    })).toThrow(/confidence/);
    // promotion needs independent verification + evidence, as a new version
    expect(() => kb.promoteHypothesis("hyp-1", {
      newEntryId: "hyp-1-fact", evidence, confidence: 0.9,
      verifiedBy: "analyst-1", nowMs: T0 + 10, actorBusinessId: BIZ,
    })).toThrow(/own hypothesis/);
    const promoted = kb.promoteHypothesis("hyp-1", {
      newEntryId: "hyp-1-fact", evidence, confidence: 0.9,
      verifiedBy: "sentinel-reviewer", nowMs: T0 + 10, actorBusinessId: BIZ,
    });
    expect(promoted.kind).toBe("fact");
    expect(promoted.version).toBe(2);
    expect(promoted.authoritative).toBe(true);
    expect(kb.read("hyp-1", reader).status).toBe("superseded");
  });

  it("NEGATIVE: cross-business knowledge leak is rejected; search enforces isolation", () => {
    const kb = seeded();
    expect(() => kb.read("fact-other", reader)).toThrow(/cross-business/);
    // search by shared tag never returns the other business's entry
    const results = kb.search({ reader, tag: "pricing" });
    expect(results.map((r) => r.entryId)).toEqual(["fact-1"]);
    // non-human / expired / wrong-reader authorizations do not widen scope
    const auth = {
      authorizationId: "xb-1", authorizedBy: "owner", authorizerIsHuman: true,
      readerId: "r-1", businessIds: [OTHER_BIZ], expiresAtMs: T0 + 5000,
    };
    expect(() => kb.read("fact-other", { ...reader, crossBusinessAuthorization: { ...auth, authorizerIsHuman: false } }))
      .toThrow(/issued by a human/);
    expect(() => kb.read("fact-other", { ...reader, crossBusinessAuthorization: { ...auth, expiresAtMs: T0 } }))
      .toThrow(/expired/);
    expect(() => kb.search({ reader: { ...reader, crossBusinessAuthorization: { ...auth, readerId: "someone-else" } } }))
      .toThrow(/different reader/);
    // valid human authorization allows the read and widens search scope
    const widened = { ...reader, crossBusinessAuthorization: auth };
    expect(kb.read("fact-other", widened).entryId).toBe("fact-other");
    expect(kb.search({ reader: widened, tag: "pricing" }).map((r) => r.entryId).sort())
      .toEqual(["fact-1", "fact-other"]);
  });

  it("supersession keeps version history; authoritative search excludes hypotheses", () => {
    const kb = seeded();
    const v2 = kb.supersede("fact-1", {
      newEntryId: "fact-1-v2", kind: "fact", title: "Price list verified v2",
      summary: "Starter plan is USD 59/mo per updated price list.", evidence,
      provenance, confidence: 0.97, verification: "verified", nowMs: T0 + 20,
      actorBusinessId: BIZ,
    });
    expect(v2.version).toBe(2);
    expect(v2.supersedesEntryId).toBe("fact-1");
    expect(() => kb.readAuthoritative("fact-1", reader)).toThrow(/superseded/);
    const history = kb.history("fact-1-v2", reader);
    expect(history.map((h) => h.version)).toEqual([1, 2]);
    const authoritative = kb.search({ reader, authoritativeOnly: true });
    expect(authoritative.map((r) => r.entryId)).toEqual(["fact-1-v2"]);
    expect(() => kb.supersede("fact-1-v2", {
      newEntryId: "fact-1-v3", kind: "fact", title: "t", summary: "s", evidence,
      provenance, confidence: 0.9, verification: "verified", nowMs: T0 + 30,
      actorBusinessId: OTHER_BIZ,
    })).toThrow(/business isolation/);
  });
});
