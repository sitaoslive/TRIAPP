import { describe, expect, it } from "vitest";
import { CanonicalModelGateway, parseVerifiedModelCatalog, type VerifiedModelDescriptor } from "../src/modules/providers/model-gateway.js";

describe("free-first model catalog integrity", () => {
  const entry = { modelId: "local-specialist", tier: "routine", verifiedFree: true, maxCostCentsPerCall: 0, billingCategory: "local" };
  it("rejects coerced and contradictory zero-cost declarations", () => {
    for (const cost of [null, false, "", "0", -1, 0.5]) {
      expect(() => parseVerifiedModelCatalog(JSON.stringify([{ ...entry, maxCostCentsPerCall: cost }]), "omniroute")).toThrow();
    }
    for (const fields of [{ inputCentsPer1kTokens: 1 }, { outputCentsPer1kTokens: 1 },
      { billingCategory: "prepaid_credits" }, { billingCategory: "metered_paid" }, { billingCategory: "unknown" }]) {
      expect(() => parseVerifiedModelCatalog(JSON.stringify([{ ...entry, ...fields }]), "omniroute")).toThrow();
    }
    expect(parseVerifiedModelCatalog(JSON.stringify([entry]), "omniroute")[0]).toMatchObject({
      verifiedFree: true, maxCostCentsPerCall: 0, billingCategory: "local",
    });
  });
  it("blocks invalid runtime descriptors and provider mismatches before inference", () => {
    const g = new CanonicalModelGateway({
      financial: {} as never, emergency: {} as never,
    });
    const model: VerifiedModelDescriptor = {
      provider: "omniroute", modelId: "local-specialist", tier: "routine", supportsTools: true,
      supportsStructuredOutput: true, catalogueVerified: true, verifiedFree: true,
      maxCostCentsPerCall: 0, billingCategory: "local",
    };
    g.registerAdapter({ provider: "omniroute", healthCheck: async () => ({ healthy: true }),
      listVerifiedModels: () => [model,
        { ...model, modelId: "bad-ceiling", maxCostCentsPerCall: NaN },
        { ...model, modelId: "bad-price", inputCentsPer1kTokens: 1 },
        { ...model, modelId: "bad-provider", provider: "different" }],
      invoke: async () => { throw new Error("Routing test must not invoke a provider"); },
    });
    expect(g.listCandidates({ tier: "routine", maxCostCents: 0 }).map(c => c.model.modelId)).toEqual(["local-specialist"]);
  });
});
