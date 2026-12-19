import { describe, expect, it, vi } from "vitest";
import { NeokensCatalogue, parseNeokensPolicy } from "../src/modules/providers/neokens-catalogue.js";
import { NeokensHttpAdapter } from "../src/modules/providers/http-adapters.js";
import { CanonicalModelGateway } from "../src/modules/providers/model-gateway.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";
import { EmergencyControlsService } from "../src/modules/control/emergency-controls.js";
import { resolveOptimizerTier } from "../src/http/optimizer-routes.js";

const now = Date.parse("2030-01-01T00:00:00Z");
const policy = { modelId: "fixture-economy", family: "fixture", tier: "routine" as const,
  contextWindow: 4096, maxOutputTokens: 1024, usdMicrosPerMillionTokens: 1000000,
  maxCostCentsPerCall: 2, supportsTools: false, supportsStructuredOutput: false,
  evidence: "synthetic test fixture only", validUntil: "2030-01-01T00:01:00Z" };
describe("Neokens adaptive optimizer", () => {
  it("deduplicates authenticated catalogue, single-flights and invalidates stale data", async () => {
    let clock = now;
    const fetchModels = vi.fn(async () => ({ data: [{ id: policy.modelId }, { id: "unknown" }, { id: policy.modelId }] }));
    const catalogue = new NeokensCatalogue(fetchModels, [policy], 30000, () => clock);
    const [a,b] = await Promise.all([catalogue.refresh(),catalogue.refresh()]);
    expect(a).toEqual(b);
    expect(fetchModels).toHaveBeenCalledTimes(1);
    expect(a.models).toHaveLength(2);
    expect(a.models.find(m => m.modelId === "unknown")?.routingStatus).toBe("unreviewed");
    expect(catalogue.verifiedModels()).toHaveLength(1);
    clock += 30001;
    fetchModels.mockRejectedValueOnce(new Error("offline"));
    await expect(catalogue.refresh()).rejects.toThrow();
    expect(catalogue.verifiedModels()).toEqual([]);
    clock = now + 60001;
    expect((await catalogue.refresh()).models[0]?.routingStatus).toBe("expired");
    expect(catalogue.verifiedModels()).toEqual([]);
  });
  it("rejects duplicate, nonpositive and malformed reviewed pricing", () => {
    expect(parseNeokensPolicy(JSON.stringify([policy]))).toEqual([policy]);
    expect(() => parseNeokensPolicy(JSON.stringify([policy,policy]))).toThrow();
    expect(() => parseNeokensPolicy(JSON.stringify([{ ...policy, usdMicrosPerMillionTokens: 0 }]))).toThrow();
    expect(() => parseNeokensPolicy("{")).toThrow();
  });
  it("classifies without any inference and permits explicit tier selection", () => {
    expect(resolveOptimizerTier("auto","classification","hello")).toBe("routine");
    expect(resolveOptimizerTier("auto","strategy","hello")).toBe("reasoning");
    expect(resolveOptimizerTier("auto","coding","hello")).toBe("standard");
    expect(resolveOptimizerTier("standard","strategy","hello")).toBe("standard");
  });
  it("chooses the cheaper subcent model and constrains output and provider", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    try {
      const gateway = new CanonicalModelGateway({ financial: new FinancialGovernor(db,true), emergency: new EmergencyControlsService(db) });
      const catalog = new NeokensCatalogue(async () => ({data:[{id:"fixture-economy"},{id:"fixture-premium"}]}), [policy,{...policy,modelId:"fixture-premium",usdMicrosPerMillionTokens:2000000}],30000,()=>now);
      await catalog.refresh();
      const invoke = vi.fn(async () => ({text:"fixture",actualCostCents:1}));
      gateway.registerAdapter({ provider:"neokens", healthCheck:async()=>({healthy:true}), listVerifiedModels:()=>catalog.verifiedModels(), invoke });
      const choice = gateway.selectModel({tier:"routine",maxCostCents:2,prompt:"hello",maxOutputTokens:4096,optimizeOutput:true,allowedProvider:"neokens"});
      expect(choice.model.modelId).toBe("fixture-economy");
      expect(choice.outputTokens).toBe(512);
      expect(()=>gateway.selectModel({tier:"routine",maxCostCents:1,prompt:"hello"})).toThrow();
      expect(()=>gateway.selectModel({tier:"routine",maxCostCents:2,prompt:"a".repeat(5000)})).toThrow();
      expect(()=>gateway.selectModel({tier:"reasoning",maxCostCents:2})).toThrow();
      expect(invoke).not.toHaveBeenCalled();
    } finally { await db.close(); }
  });
  it("authenticates V2 catalogue, blocks unreviewed calls and never estimates settlement", async () => {
    const fake = vi.fn<typeof fetch>();
    fake.mockResolvedValueOnce(new Response(JSON.stringify({data:[{id:policy.modelId},{id:"unknown"}]})));
    fake.mockResolvedValueOnce(new Response(JSON.stringify({choices:[{message:{content:"fixture"}}]})));
    const adapter = new NeokensHttpAdapter({baseUrl:"https://api.v2.neokens.com/v1",apiKey:"synthetic-fixture",protocol:"openai_compatible",reviewedPolicies:[{...policy,validUntil:"2099-01-01T00:00:00Z"}],fetchImpl:fake});
    await adapter.refreshModels();
    expect(fake.mock.calls[0]?.[0]).toBe("https://api.v2.neokens.com/v1/models");
    expect(new Headers(fake.mock.calls[0]?.[1]?.headers).get("Authorization")).toBe("Bearer synthetic-fixture");
    const request = {modelId:"unknown",prompt:"fixture",maxOutputTokens:32,idempotencyKey:"fixture-1"};
    await expect(adapter.invoke(request)).rejects.toThrow();
    expect(fake).toHaveBeenCalledTimes(1);
    await expect(adapter.invoke({...request,modelId:policy.modelId})).rejects.toThrow(/actual cost unavailable/);
    expect(fake.mock.calls[1]?.[0]).toBe("https://api.v2.neokens.com/v1/chat/completions");
    fake.mockResolvedValueOnce(new Response(JSON.stringify({choices:[{message:{content:"fixture"}}]}),{headers:{"x-neokens-cost-cents":"1"}}));
    expect((await adapter.invoke({...request,modelId:policy.modelId})).actualCostCents).toBe(1);
  });
});
