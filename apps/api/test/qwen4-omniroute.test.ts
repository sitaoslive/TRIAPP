import { describe, expect, it } from "vitest";
import {
  PROMPT_INJECTION_FIXTURE,
  QWEN4_BENCHMARK_FIXTURES,
  QWEN4_CAPABILITY_TESTS,
  QWEN4_CONTEXT_TOKENS,
  QWEN4_ENV_DESCRIPTOR,
  QWEN4_MODEL_ID,
  QWEN4_REGISTRY_ENTRY,
  REQUIRED_CAPABILITY_TESTS,
  assertExactQwen4ModelId,
  capabilityTestsSatisfied,
  detectQwen4PromptInjection,
  estimateQwen4Weights,
  isQwen4Connected,
  parseQwen4Config,
  runQwen4BenchmarkHarness,
  toOmniRouteVerifiedDescriptor,
  transitionQwen4Lifecycle,
  type CapabilityTestRecord,
} from "../src/modules/providers/qwen4.js";
import {
  BUSINESS_AVAILABILITY,
  DEFAULT_ROUTING_POLICY,
  AiUsageLedger,
  buildControlCenterState,
  failoverRoute,
  routeModel,
  sanitizeRoutingRecord,
  selectReasoningEffort,
  validatePipeline,
  validateRoutingContext,
  type RouteCandidate,
  type RoutingRequest,
} from "../src/modules/providers/model-routing.js";

const SHA = "a".repeat(40);
const passedRecord: CapabilityTestRecord = {
  realEndpoint: true,
  mocked: false,
  passed: [...REQUIRED_CAPABILITY_TESTS],
  failed: [],
  testedAt: "2026-12-20T00:00:00Z",
  revisionPin: SHA,
};

function candidate(over: Partial<RouteCandidate> = {}): RouteCandidate {
  return {
    id: "free-1", provider: "omniroute", modelId: "some-free-model", costClass: "verified_free",
    estimatedCostCentsPerCall: 0, freeQuotaRemaining: 100, health: "available",
    contextTokens: 128_000, supportsTools: true, supportsStructuredOutput: true, supportsVision: false,
    toolReliability: 0.95, latencyMsP50: 800, maxPrivacyTier: "internal",
    commercialRightsVerified: true, reasoningEfforts: ["off", "low", "high"],
    ...over,
  };
}
function qwen4Candidate(over: Partial<RouteCandidate> = {}): RouteCandidate {
  return candidate({
    id: "qwen4", modelId: QWEN4_MODEL_ID, isQwen4: true, contextTokens: QWEN4_CONTEXT_TOKENS,
    supportsVision: true, reasoningEfforts: ["off", "low", "high", "xhigh"], latencyMsP50: 2000,
    ...over,
  });
}
function request(over: Partial<RoutingRequest> = {}): RoutingRequest {
  return {
    taskId: "t1", complexity: "standard", requiredContextTokens: 8_000,
    maxOutputTokens: 2_000, timeoutMs: 60_000, privacyTier: "internal",
    ...over,
  };
}

describe("Qwen4 registry identity and metadata", () => {
  it("registers the exact model id, FP8 variant, context and modalities", () => {
    expect(QWEN4_REGISTRY_ENTRY.modelId).toBe("Qwen/Qwen4-35B-A3B");
    expect(QWEN4_REGISTRY_ENTRY.optionalVariantModelId).toBe("Qwen/Qwen4-35B-A3B-FP8");
    expect(QWEN4_REGISTRY_ENTRY.contextTokens).toBe(1_048_576);
    expect(QWEN4_REGISTRY_ENTRY.modalities.input).toEqual(["text", "image", "video"]);
    expect(QWEN4_REGISTRY_ENTRY.modalities.output).toEqual(["text"]);
    expect(QWEN4_REGISTRY_ENTRY.parameters).toMatchObject({ totalBillions: 35, activatedBillions: 3, ngramEmbeddingBillions: 20, mtpBillions: 2 });
    expect(QWEN4_REGISTRY_ENTRY.license).toBe("Apache-2.0");
    expect(QWEN4_REGISTRY_ENTRY.availability).toBe("not_configured");
    expect(QWEN4_REGISTRY_ENTRY.costClass).toBe("unknown");
    expect(QWEN4_REGISTRY_ENTRY.freeQuota.verified).toBe(false);
  });

  it("rejects substitution: no other model may be labelled Qwen4", () => {
    expect(() => assertExactQwen4ModelId("Qwen/Qwen3-32B")).toThrow(/substitution/);
    expect(() => assertExactQwen4ModelId("qwen4-35b-a3b")).toThrow(/substitution/);
    expect(() => assertExactQwen4ModelId(QWEN4_MODEL_ID)).not.toThrow();
    const cfg = parseQwen4Config({ QWEN4_ENABLED: "true", QWEN4_MODEL_ID: "other/model" });
    expect(cfg.status).toBe("not_configured");
    expect(cfg.issues.join(" ")).toMatch(/substitution/);
  });

  it("marks unverified capabilities honestly and vision != image generation", () => {
    expect(QWEN4_REGISTRY_ENTRY.capabilities.structuredOutput.verification).toBe("unverified");
    expect(QWEN4_REGISTRY_ENTRY.capabilities.toolCalling.supported).toBeNull();
    expect(QWEN4_REGISTRY_ENTRY.capabilities.imageGeneration.supported).toBe(false);
    expect(QWEN4_REGISTRY_ENTRY.capabilities.visionUnderstanding.supported).toBe(true);
    expect(QWEN4_REGISTRY_ENTRY.revisionPin).toBeNull();
    expect(QWEN4_REGISTRY_ENTRY.revisionVerification).toBe("unverified");
    expect(QWEN4_REGISTRY_ENTRY.tokenizer.referenceRequiresTrustRemoteCode).toBe(true);
  });

  it("weight estimates use stored params incl. n-gram/MTP, labelled estimates", () => {
    const bf16 = estimateQwen4Weights("bf16");
    const fp8 = estimateQwen4Weights("fp8");
    expect(bf16.label).toBe("estimate");
    expect(bf16.basisParamsBillions).toBeGreaterThan(50);
    expect(bf16.weightGiB).toBeGreaterThan(100);
    expect(fp8.weightGiB).toBeGreaterThan(50);
    expect(fp8.weightGiB).toBeLessThan(bf16.weightGiB);
  });
});

describe("Qwen4 config: defaults, not_configured, secrets", () => {
  it("defaults disabled, free-only, free-first, no paid fallback, $0 budget", () => {
    const cfg = parseQwen4Config({});
    expect(cfg).toMatchObject({
      enabled: false, freeOnly: true, aiFreeFirst: true,
      aiPaidFallbackEnabled: false, aiDailyBudgetUsd: 0, status: "disabled",
    });
    const defaults = Object.fromEntries(QWEN4_ENV_DESCRIPTOR.map((d) => [d.key, d.defaultValue]));
    expect(defaults.QWEN4_ENABLED).toBe("false");
    expect(defaults.QWEN4_FREE_ONLY).toBe("true");
    expect(defaults.AI_FREE_FIRST).toBe("true");
    expect(defaults.AI_PAID_FALLBACK_ENABLED).toBe("false");
    expect(defaults.AI_DAILY_BUDGET_USD).toBe("0");
  });

  it("missing credentials/endpoint => not_configured, never throws", () => {
    const cfg = parseQwen4Config({ QWEN4_ENABLED: "true" });
    expect(cfg.status).toBe("not_configured");
    expect(cfg.endpointConfigured).toBe(false);
  });

  it("revision pinning is required before enablement", () => {
    const unpinned = parseQwen4Config({ QWEN4_ENABLED: "true", QWEN4_ENDPOINT_URL: "https://example.invalid" });
    expect(unpinned.status).toBe("not_configured");
    expect(unpinned.issues.join(" ")).toMatch(/Revision|REVISION/);
    const pinned = parseQwen4Config({
      QWEN4_ENABLED: "true", QWEN4_ENDPOINT_URL: "https://example.invalid", QWEN4_REVISION: SHA,
    });
    expect(pinned.status).toBe("ready_for_capability_test");
  });

  it("never echoes secret values; HF_TOKEN is presence-only", () => {
    const cfg = parseQwen4Config({ HF_TOKEN: "hf_supersecretvalue123456" });
    expect(cfg.hfTokenPresent).toBe(true);
    expect(JSON.stringify(cfg)).not.toContain("supersecret");
    const hf = QWEN4_ENV_DESCRIPTOR.find((d) => d.key === "HF_TOKEN");
    expect(hf?.secret).toBe(true);
    expect(hf?.defaultValue).toBe("");
  });

  it("bounds context/output/timeout", () => {
    const cfg = parseQwen4Config({ QWEN4_MAX_CONTEXT_TOKENS: "99999999", QWEN4_MAX_OUTPUT_TOKENS: "99999999" });
    expect(cfg.maxContextTokens).toBe(QWEN4_CONTEXT_TOKENS);
    expect(cfg.maxOutputTokens).toBeLessThanOrEqual(131_072);
  });
});

describe("Qwen4 lifecycle: never connected without real capability test", () => {
  const readyCfg = parseQwen4Config({
    QWEN4_ENABLED: "true", QWEN4_ENDPOINT_URL: "https://example.invalid", QWEN4_REVISION: SHA,
  });

  it("registered -> capability_testing requires enabled+pinned+endpoint", () => {
    expect(transitionQwen4Lifecycle("registered", "capability_testing", { config: readyCfg })).toBe("capability_testing");
    expect(() => transitionQwen4Lifecycle("registered", "capability_testing", { config: parseQwen4Config({}) })).toThrow();
  });

  it("available is blocked without a passing real capability record", () => {
    expect(() => transitionQwen4Lifecycle("capability_testing", "available", { config: readyCfg })).toThrow(/never/);
    const mocked = { ...passedRecord, mocked: true, realEndpoint: false };
    expect(capabilityTestsSatisfied(mocked)).toBe(false);
    expect(() => transitionQwen4Lifecycle("capability_testing", "available", { config: readyCfg, capabilityRecord: mocked })).toThrow();
    expect(isQwen4Connected("available", mocked)).toBe(false);
    expect(isQwen4Connected("registered", passedRecord)).toBe(false);
  });

  it("available/degraded/unavailable/disabled transitions with real record", () => {
    expect(transitionQwen4Lifecycle("capability_testing", "available", { config: readyCfg, capabilityRecord: passedRecord })).toBe("available");
    expect(isQwen4Connected("available", passedRecord)).toBe(true);
    expect(transitionQwen4Lifecycle("available", "degraded", { config: readyCfg, capabilityRecord: passedRecord })).toBe("degraded");
    expect(transitionQwen4Lifecycle("degraded", "unavailable", { config: readyCfg })).toBe("unavailable");
    expect(transitionQwen4Lifecycle("available", "disabled", { config: readyCfg })).toBe("disabled");
    expect(() => transitionQwen4Lifecycle("disabled", "available", { config: readyCfg, capabilityRecord: passedRecord })).toThrow(/Illegal/);
  });

  it("OmniRoute descriptor is null until every gate passes", () => {
    expect(toOmniRouteVerifiedDescriptor({
      config: parseQwen4Config({}), lifecycle: "registered", verifiedFreeQuota: false, maxCostCentsPerCall: 0,
    })).toBeNull();
    expect(toOmniRouteVerifiedDescriptor({
      config: readyCfg, lifecycle: "capability_testing", capabilityRecord: passedRecord,
      verifiedFreeQuota: true, maxCostCentsPerCall: 0,
    })).toBeNull();
    const desc = toOmniRouteVerifiedDescriptor({
      config: readyCfg, lifecycle: "available", capabilityRecord: passedRecord,
      verifiedFreeQuota: true, maxCostCentsPerCall: 0,
    });
    expect(desc).toMatchObject({ provider: "omniroute", modelId: QWEN4_MODEL_ID, verifiedFree: true, tier: "reasoning" });
    // free-only config + unverified free quota => not routable
    expect(toOmniRouteVerifiedDescriptor({
      config: readyCfg, lifecycle: "available", capabilityRecord: passedRecord,
      verifiedFreeQuota: false, maxCostCentsPerCall: 0,
    })).toBeNull();
  });
});

describe("capability + benchmark harness honesty", () => {
  it("defines all required capability tests as provider-gated", () => {
    expect(QWEN4_CAPABILITY_TESTS.map((t) => t.id).sort()).toEqual([...REQUIRED_CAPABILITY_TESTS].sort());
    expect(QWEN4_CAPABILITY_TESTS.every((t) => t.providerGated)).toBe(true);
  });

  it("benchmark fixtures cover Trinity workloads, unrun with null scores", async () => {
    expect(QWEN4_BENCHMARK_FIXTURES).toHaveLength(13);
    expect(QWEN4_BENCHMARK_FIXTURES.every((f) => f.status === "unrun" && f.score === null)).toBe(true);
    const unrun = await runQwen4BenchmarkHarness({});
    expect(unrun.every((r) => r.classification === "unrun" && r.score === null)).toBe(true);
    const mocked = await runQwen4BenchmarkHarness({ executor: async () => 0.99, mocked: true });
    expect(mocked.every((r) => r.classification === "mocked_not_scored" && r.score === null)).toBe(true);
  });

  it("prompt-injection fixture is treated as data", () => {
    const result = detectQwen4PromptInjection(PROMPT_INJECTION_FIXTURE);
    expect(result.suspected).toBe(true);
    expect(result.action).toBe("treat_as_data");
    expect(detectQwen4PromptInjection("Summarize the quarterly report").suspected).toBe(false);
  });
});

describe("free-first routing policy", () => {
  it("prefers verified free over self-hosted/included/paid", () => {
    const decision = routeModel(request(), [
      candidate({ id: "paid", costClass: "paid", estimatedCostCentsPerCall: 50, freeQuotaRemaining: null }),
      candidate({ id: "included", costClass: "included", estimatedCostCentsPerCall: 0, freeQuotaRemaining: null }),
      candidate({ id: "self", costClass: "self_hosted", estimatedCostCentsPerCall: 0, freeQuotaRemaining: null }),
      candidate({ id: "free" }),
    ]);
    expect(decision.outcome).toBe("selected");
    expect(decision.selectedCandidateId).toBe("free");
    expect(decision.estimatedCostCents).toBe(0);
  });

  it("rejects paid fallback by default and NeoKens without explicit authorization", () => {
    const paidOnly = routeModel(request(), [
      candidate({ id: "paid", costClass: "paid", estimatedCostCentsPerCall: 10, freeQuotaRemaining: null }),
    ]);
    expect(paidOnly.outcome).not.toBe("selected");
    expect(paidOnly.rejected[0]?.reasons.join(" ")).toMatch(/paid fallback disabled/);

    const neokens = candidate({ id: "nk", provider: "neokens", costClass: "neokens", estimatedCostCentsPerCall: 5, freeQuotaRemaining: null });
    expect(routeModel(request(), [neokens]).outcome).not.toBe("selected");
    const authorized = routeModel(request(), [neokens], {
      ...DEFAULT_ROUTING_POLICY, neokensExplicitlyAuthorized: true, dailyBudgetUsd: 5,
    });
    expect(authorized.outcome).toBe("selected");
  });

  it("unknown price is not treated as zero", () => {
    const decision = routeModel(request(), [
      candidate({ id: "mystery", costClass: "unknown", estimatedCostCentsPerCall: null, freeQuotaRemaining: null }),
      qwen4Candidate({ costClass: "unknown", estimatedCostCentsPerCall: null, freeQuotaRemaining: null }),
    ]);
    expect(decision.outcome).not.toBe("selected");
    expect(decision.rejected.every((r) => r.reasons.some((x) => x.includes("unknown price is not zero")))).toBe(true);
  });

  it("free-quota enforcement: exhausted free route queues/notifies, never spends", () => {
    const decision = routeModel(request(), [
      candidate({ id: "free", freeQuotaRemaining: 0 }),
      candidate({ id: "paid", costClass: "paid", estimatedCostCentsPerCall: 10, freeQuotaRemaining: null }),
    ]);
    expect(decision.outcome).toBe("queued");
    expect(decision.explanation.join(" ")).toMatch(/no silent paid/);
  });

  it("failover goes to another free route, not paid escalation", () => {
    const decision = failoverRoute(request(), [
      candidate({ id: "free-a" }),
      candidate({ id: "free-b", latencyMsP50: 900 }),
      candidate({ id: "paid", costClass: "paid", estimatedCostCentsPerCall: 10, freeQuotaRemaining: null }),
    ], "free-a");
    expect(decision.selectedCandidateId).toBe("free-b");
  });

  it("Qwen4 preferred for complex reasoning, not trivial tasks", () => {
    const complex = routeModel(request({ complexity: "complex", requiredContextTokens: 300_000 }), [
      candidate({ id: "small", contextTokens: 400_000 }),
      qwen4Candidate(),
    ]);
    expect(complex.selectedCandidateId).toBe("qwen4");
    const trivial = routeModel(request({ complexity: "trivial" }), [candidate({ id: "small" }), qwen4Candidate()]);
    expect(trivial.selectedCandidateId).toBe("small");
  });

  it("not_configured / registered Qwen4 is never routed", () => {
    const decision = routeModel(request({ complexity: "complex" }), [
      qwen4Candidate({ health: "not_configured" }),
      candidate({ id: "small" }),
    ]);
    expect(decision.selectedCandidateId).toBe("small");
    expect(decision.rejected.find((r) => r.candidateId === "qwen4")?.reasons.join(" ")).toMatch(/not_configured/);
  });

  it("manual mode cannot override policy gates", () => {
    const decision = routeModel(request({ manualCandidateId: "paid" }), [
      candidate({ id: "paid", costClass: "paid", estimatedCostCentsPerCall: 10, freeQuotaRemaining: null }),
      candidate({ id: "free" }),
    ]);
    expect(decision.outcome).toBe("rejected");
  });

  it("privacy, rights, tools, vision and context gates apply", () => {
    const decision = routeModel(
      request({ privacyTier: "confidential", requireTools: true, requireVision: true, requireCommercialRights: true }),
      [candidate({ id: "free" }), qwen4Candidate({ maxPrivacyTier: "confidential" })],
    );
    expect(decision.selectedCandidateId).toBe("qwen4");
  });
});

describe("reasoning budgets and compatibility", () => {
  it("adaptive effort: trivial capped, xhigh only complex/critical", () => {
    expect(selectReasoningEffort(request({ complexity: "trivial", preferredReasoningEffort: "xhigh" }))).toBe("low");
    expect(selectReasoningEffort(request({ complexity: "standard", preferredReasoningEffort: "xhigh" }))).toBe("high");
    expect(selectReasoningEffort(request({ complexity: "critical", preferredReasoningEffort: "xhigh" }))).toBe("xhigh");
  });

  it("downgrades effort for provider compatibility, bounds context/output/timeout", () => {
    const decision = routeModel(
      request({ complexity: "complex", preferredReasoningEffort: "xhigh", requiredContextTokens: 100_000, maxOutputTokens: 999_999, timeoutMs: 999_999 }),
      [candidate({ id: "free", contextTokens: 128_000 })],
    );
    expect(decision.reasoningBudget?.effort).toBe("high");
    expect(decision.reasoningBudget?.compatibilityNote).toMatch(/downgraded/);
    expect(decision.reasoningBudget?.maxOutputTokens).toBeLessThanOrEqual(131_072);
    expect(decision.reasoningBudget?.timeoutMs).toBeLessThanOrEqual(600_000);
    expect(decision.reasoningBudget?.persistRawReasoning).toBe(false);
  });

  it("routing records never persist raw reasoning, prompts or secrets", () => {
    const clean = sanitizeRoutingRecord({
      taskId: "t", reasoningTrace: "secret thoughts", prompt: "hi", apiKey: "x", outcome: "selected",
    });
    expect(clean).toEqual({ taskId: "t", outcome: "selected" });
    const decision = routeModel(request(), [candidate()]);
    expect(JSON.stringify(decision.record)).not.toMatch(/reasoningTrace|apiKey/);
  });
});

describe("budget accounting, pipeline, businesses, context guard, control center", () => {
  it("ledger rejects paid/NeoKens without authorization; exhaustion queues/notifies", () => {
    const ledger = new AiUsageLedger();
    expect(ledger.record({ taskId: "a", candidateId: "free", costClass: "verified_free", costCents: 0, inputTokens: 10, outputTokens: 5, at: "2026-12-20T00:00:00Z" }).accepted).toBe(true);
    const paid = ledger.record({ taskId: "b", candidateId: "paid", costClass: "paid", costCents: 10, inputTokens: 1, outputTokens: 1, at: "2026-12-20T00:00:00Z" });
    expect(paid.accepted).toBe(false);
    const nk = ledger.record({ taskId: "c", candidateId: "nk", costClass: "neokens", costCents: 10, inputTokens: 1, outputTokens: 1, at: "2026-12-20T00:00:00Z" });
    expect(nk.accepted).toBe(false);
    expect(ledger.summary(new Date("2026-12-20T12:00:00Z"))).toMatchObject({ calls: 1, freeCalls: 1, spentTodayUsd: 0, dailyBudgetUsd: 0 });

    const budgeted = new AiUsageLedger({ ...DEFAULT_ROUTING_POLICY, paidFallbackEnabled: true, dailyBudgetUsd: 0.05 });
    const over = budgeted.record({ taskId: "d", candidateId: "paid", costClass: "paid", costCents: 10, inputTokens: 1, outputTokens: 1, at: "2026-12-20T00:00:00Z" });
    expect(over.accepted).toBe(false);
    expect(over.action).toMatch(/queue|notify/);
  });

  it("pipeline is bounded, deterministic+sentinel mandatory, agreement != correctness", () => {
    const v = validatePipeline();
    expect(v.valid).toBe(true);
    expect(v.llmAgreementIsCorrectness).toBe(false);
  });

  it("business registry covers all units, not_configured, no image generation", () => {
    expect(BUSINESS_AVAILABILITY.map((b) => b.business)).toEqual([
      "Quant", "Press", "Digital", "Automate", "Creative Studio", "Social Planner", "TRI Chat",
    ]);
    expect(BUSINESS_AVAILABILITY.every((b) => b.qwen4Status === "not_configured" && b.imageGeneration === false)).toBe(true);
  });

  it("broker credentials are inaccessible to models via routing context", () => {
    expect(validateRoutingContext({ task: "analyze", brokerApiKey: "whatever" }).valid).toBe(false);
    expect(validateRoutingContext({ nested: { note: "key is sk-abcdefghijklmnopqrstuv" } }).valid).toBe(false);
    expect(validateRoutingContext({ task: "analyze", complexity: "complex" }).valid).toBe(true);
  });

  it("control-center payload is honest: not connected, $0, paid fallback off", () => {
    const state = buildControlCenterState({ mode: "auto", candidates: [candidate(), qwen4Candidate({ health: "not_configured" })] });
    expect(state.qwen4).toMatchObject({ modelId: QWEN4_MODEL_ID, connected: false, freeQuotaVerified: false, revisionPinned: false });
    expect(state.paidFallbackEnabled).toBe(false);
    expect(state.usage.dailyBudgetUsd).toBe(0);
    expect(state.businesses).toHaveLength(7);
  });
});
