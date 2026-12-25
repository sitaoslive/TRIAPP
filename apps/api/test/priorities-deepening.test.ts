import { describe, expect, it } from "vitest";
import { resolveBuildCommitSha } from "../src/config/env.js";
import {
  CanonicalModelGateway, gatewayPolicyRejection, parseVerifiedModelCatalog,
  type ModelProviderAdapter, type VerifiedModelDescriptor,
} from "../src/modules/providers/model-gateway.js";
import { fetchWithBoundedRetry } from "../src/modules/providers/http-adapters.js";

const model = (p: Partial<VerifiedModelDescriptor>): VerifiedModelDescriptor => ({
  provider: "omniroute", modelId: "m", tier: "routine", supportsTools: false,
  supportsStructuredOutput: false, maxCostCentsPerCall: 0, catalogueVerified: true,
  verifiedFree: true, billingCategory: "free_quota", ...p,
});
const adapter = (provider: string, models: VerifiedModelDescriptor[],
  invoke?: ModelProviderAdapter["invoke"]): ModelProviderAdapter => ({
  provider, healthCheck: async () => ({ healthy: true }),
  listVerifiedModels: () => models,
  invoke: invoke ?? (async () => ({ text: "ok", actualCostCents: 0, costSource: "verified_free" as const })),
});
const gateway = () => new CanonicalModelGateway({
  financial: { reserveBudget: async () => ({ id: "r1" }),
    commitReservation: async () => ({}), releaseReservation: async () => ({}) } as never,
  emergency: { assertNotHalted: async () => undefined } as never,
});

describe("deployed commit identity", () => {
  it("precedence, normalization, garbage dropped to unknown", () => {
    expect(resolveBuildCommitSha({ TRIAPP_BUILD_SHA: "ABCDEF1", RENDER_GIT_COMMIT: "1234567" })).toBe("abcdef1");
    expect(resolveBuildCommitSha({ RENDER_GIT_COMMIT: "1234567abcdef" })).toBe("1234567abcdef");
    expect(resolveBuildCommitSha({ GITHUB_SHA: "not-a-sha!" })).toBe("unknown");
    expect(resolveBuildCommitSha({})).toBe("unknown");
  });
});

describe("gateway routing policy enforcement", () => {
  it("NeoKens blocked without explicit authorization, free-first order", () => {
    const g = gateway();
    g.registerAdapter(adapter("neokens", [model({ provider: "neokens", modelId: "cheap",
      maxCostCentsPerCall: 1, verifiedFree: false, billingCategory: "prepaid_credits" })]));
    g.registerAdapter(adapter("omniroute", [model({ modelId: "free" })]));
    const list = g.listCandidates({ tier: "routine", maxCostCents: 500 });
    expect(list.map((c) => c.model.modelId)).toEqual(["free"]);
    const auth = g.listCandidates({ tier: "routine", maxCostCents: 500, neokensExplicitlyAuthorized: true });
    expect(auth.map((c) => c.model.modelId)).toEqual(["free", "cheap"]);
  });
  it("Qwen guard + unknown billing + catalog validation", () => {
    expect(gatewayPolicyRejection(model({ modelId: "Qwen/Qwen3-32B" }))).toMatch(/substitution/);
    expect(gatewayPolicyRejection(model({ modelId: "Qwen/Qwen4-35B-A3B", provider: "neokens",
      maxCostCentsPerCall: 5, verifiedFree: false, billingCategory: "prepaid_credits" }),
      { neokensExplicitlyAuthorized: true })).toMatch(/verified-free OmniRoute/);
    expect(gatewayPolicyRejection(model({ modelId: "Qwen/Qwen4-35B-A3B" }))).toBeNull();
    expect(gatewayPolicyRejection(model({ billingCategory: "unknown" }))).toMatch(/unknown/);
    expect(() => parseVerifiedModelCatalog(
      JSON.stringify([{ modelId: "x", tier: "routine", maxCostCentsPerCall: 1, billingCategory: "bogus" }]),
      "omniroute")).toThrow(/billingCategory/);
  });
  it("ambiguous paid failure retains hold and never falls back", async () => {
    let secondInvoked = false; let released = false;
    const g = new CanonicalModelGateway({
      financial: { reserveBudget: async () => ({ id: "r1" }),
        commitReservation: async () => ({}),
        releaseReservation: async () => { released = true; return {}; } } as never,
      emergency: { assertNotHalted: async () => undefined } as never,
    });
    const paid = (id: string) => model({ provider: "paidco", modelId: id,
      maxCostCentsPerCall: 10, verifiedFree: false, billingCategory: "prepaid_credits" });
    g.registerAdapter(adapter("paidco", [paid("a"), paid("b")], async (req) => {
      if (req.modelId === "b") secondInvoked = true;
      throw new Error("network failure: outcome unknown");
    }));
    await expect(g.execute({ workspaceId: "w", idempotencyKey: "k", tier: "routine",
      maxCostCents: 100, maxOutputTokens: 10, prompt: "hi", prepaidWalletVerified: true }))
      .rejects.toThrow(/outcome unknown/);
    expect(secondInvoked).toBe(false);
    expect(released).toBe(false);
  });
});

describe("no blind POST retry", () => {
  const resp = (status: number) => new Response("x", { status });
  it("POST 500 = one call; GET 500 retries; POST 429 retries", async () => {
    let calls = 0;
    const fetch500 = (async () => { calls += 1; return resp(500); }) as typeof fetch;
    await fetchWithBoundedRetry(fetch500, "https://x.test", { method: "POST" },
      { timeoutMs: 1000, sleepImpl: async () => undefined });
    expect(calls).toBe(1);
    calls = 0;
    await fetchWithBoundedRetry(fetch500, "https://x.test", { method: "GET" },
      { timeoutMs: 1000, maxRetries: 2, sleepImpl: async () => undefined });
    expect(calls).toBe(3);
    calls = 0;
    const fetch429 = (async () => { calls += 1; return resp(429); }) as typeof fetch;
    await fetchWithBoundedRetry(fetch429, "https://x.test", { method: "POST" },
      { timeoutMs: 1000, maxRetries: 1, sleepImpl: async () => undefined });
    expect(calls).toBe(2);
  });
});
