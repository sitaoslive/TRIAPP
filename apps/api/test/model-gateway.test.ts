import { afterEach, describe, expect, it } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { PolicyBlockedError } from "../src/errors/app-error.js";
import { EmergencyControlsService } from "../src/modules/control/emergency-controls.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";
import {
  CanonicalModelGateway,
  type ModelProviderAdapter,
} from "../src/modules/providers/model-gateway.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";
import {
  buildScopedContext,
  classifyCommissioning,
  parseToolProposals,
  selectProvider,
  validateToolProposal,
  type ProviderCandidate,
  type ToolPolicy,
} from "../src/modules/providers/claude-contract.js";

describe("WP-4C: CanonicalModelGateway (Sections 22 & 32)", () => {
  const clients: SqliteDatabaseClient[] = [];

  afterEach(async () => {
    while (clients.length > 0) {
      await clients.pop()?.close();
    }
  });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const financial = new FinancialGovernor(db, true);
    const emergency = new EmergencyControlsService(db);
    const gateway = new CanonicalModelGateway({ financial, emergency });

    const { workspace } = await workspaces.createWorkspace({
      slug: "gateway-ws",
      name: "Gateway WS",
      ownerUserId: "daniela",
    });
    await financial.setPolicy({
      workspaceId: workspace.id,
      prepaidOnly: true,
      dailyCapCents: 500,
      weeklyCapCents: 3500,
      monthlyCapCents: 15000,
    });
    return { workspace, emergency, gateway };
  }

  it("fails closed when no verified catalogue model exists and selects lowest-cost verified model", async () => {
    const { workspace, emergency, gateway } = await setup();

    // No adapters registered -> fails closed
    await expect(
      gateway.execute({
        workspaceId: workspace.id,
        idempotencyKey: "m-0",
        tier: "routine",
        maxCostCents: 10,
        maxOutputTokens: 128,
        prompt: "Summarize KPIs",
        prepaidWalletVerified: true,
      }),
    ).rejects.toThrow(PolicyBlockedError);

    // Register test-double adapter with one unverified and two verified models
    const testAdapter: ModelProviderAdapter = {
      provider: "neokens",
      async healthCheck() {
        return { healthy: true };
      },
      listVerifiedModels() {
        return [
          {
            provider: "neokens",
            modelId: "unverified-cheap",
            tier: "routine",
            supportsTools: true,
            supportsStructuredOutput: true,
            maxCostCentsPerCall: 1,
            catalogueVerified: false,
          },
          {
            provider: "neokens",
            modelId: "verified-economy",
            tier: "routine",
            supportsTools: false,
            supportsStructuredOutput: true,
            maxCostCentsPerCall: 2,
            catalogueVerified: true,
          },
          {
            provider: "neokens",
            modelId: "verified-tools",
            tier: "routine",
            supportsTools: true,
            supportsStructuredOutput: true,
            maxCostCentsPerCall: 5,
            catalogueVerified: true,
          },
        ];
      },
      async invoke(req) {
        return { text: `ok:${req.modelId}`, actualCostCents: 2 };
      },
    };
    gateway.registerAdapter(testAdapter);

    // Selects lowest-cost verified model that satisfies tool requirement (skips unverified)
    const res = await gateway.execute({
      workspaceId: workspace.id,
      idempotencyKey: "m-1",
      tier: "routine",
      requireTools: true,
      maxCostCents: 10,
      maxOutputTokens: 128,
      prompt: "Check status",
      prepaidWalletVerified: true,
      neokensExplicitlyAuthorized: true, // NeoKens never silent
    });
    expect(res.modelId).toBe("verified-tools");
    expect(res.actualCostCents).toBe(2);

    // Provider emergency halt blocks execution deterministically
    await emergency.setControl({
      scopeType: "provider",
      scopeId: "neokens",
      halted: true,
      reason: "Provider rate limit anomaly",
      updatedBy: "daniela",
    });

    await expect(
      gateway.execute({
        workspaceId: workspace.id,
        idempotencyKey: "m-2",
        tier: "routine",
        maxCostCents: 10,
        maxOutputTokens: 128,
        prompt: "Check status again",
        prepaidWalletVerified: true,
      }),
    ).rejects.toThrow(PolicyBlockedError);
  });
});

describe("Blueprint V5: Muse replaceable-provider contract", () => {
  const claude: ProviderCandidate = {
    provider: "claude", secretRef: "ANTHROPIC_API_KEY", configured: true, healthy: true,
    catalogVerified: true, costVerified: true, verifiedFree: false, maxCostCentsPerCall: 50,
  };
  const freeLocal: ProviderCandidate = {
    provider: "local", secretRef: "LOCAL_MODEL_ENDPOINT", configured: true, healthy: true,
    catalogVerified: true, costVerified: true, verifiedFree: true, maxCostCentsPerCall: 0,
  };
  const policy: ToolPolicy = {
    businessId: "trinity-studio",
    allowedTools: ["crm.read", "email.send"],
    irreversibleTools: ["email.send"],
    remainingBudgetCents: 500,
  };

  it("classifies commissioning from evidence, fail-closed", () => {
    expect(classifyCommissioning(claude)).toBe("commissioned");
    expect(classifyCommissioning({ ...claude, configured: false })).toBe("blocked_not_configured");
    expect(classifyCommissioning({ ...claude, secretRef: undefined })).toBe("blocked_not_configured");
    expect(classifyCommissioning({ ...claude, healthy: false })).toBe("blocked_unhealthy");
    expect(classifyCommissioning({ ...claude, costVerified: false })).toBe("sandbox_unverified");
  });

  it("keeps Claude replaceable and free-first; never selects uncommissioned", () => {
    expect(selectProvider([claude, freeLocal], { prefer: "claude", maxCostCents: 500 })?.provider).toBe("local");
    expect(selectProvider([claude], { prefer: "claude", maxCostCents: 500 })?.provider).toBe("claude");
    expect(selectProvider([{ ...claude, catalogVerified: false }], { maxCostCents: 500 })).toBeNull();
    expect(selectProvider([claude], { maxCostCents: 10 })).toBeNull();
  });

  it("validates typed tool proposals against scope, approval, budget, secrets", () => {
    const base = { tool: "crm.read", businessId: "trinity-studio", args: {}, idempotencyKey: "k1", reservationCents: 5 };
    expect(validateToolProposal(base, policy)).toEqual({ allowed: true });
    expect(validateToolProposal({ ...base, businessId: "petwise" }, policy).allowed).toBe(false);
    expect(validateToolProposal({ ...base, businessId: "lex" }, policy)).toEqual({ allowed: false, reason: "excluded_business" });
    expect(validateToolProposal({ ...base, tool: "shell.exec" }, policy).allowed).toBe(false);
    expect(validateToolProposal({ ...base, tool: "email.send" }, policy)).toEqual({ allowed: false, reason: "approval_required" });
    expect(validateToolProposal({ ...base, tool: "email.send", approvalRef: "appr-1" }, policy).allowed).toBe(true);
    expect(validateToolProposal({ ...base, reservationCents: 501 }, policy).allowed).toBe(false);
    expect(validateToolProposal({ ...base, idempotencyKey: "" }, policy).allowed).toBe(false);
    expect(validateToolProposal({ ...base, args: { note: "api_key=abc123" } }, policy)).toEqual({ allowed: false, reason: "secret_in_args" });
  });

  it("parses proposals strictly and scopes context by business + budget", () => {
    const parsed = parseToolProposals(JSON.stringify([
      { tool: "crm.read", businessId: "trinity-studio", args: {}, idempotencyKey: "k2", reservationCents: 1 },
    ]));
    expect(parsed).toHaveLength(1);
    expect(() => parseToolProposals("not json")).toThrow();
    expect(() => parseToolProposals(JSON.stringify([{ tool: "crm.read" }]))).toThrow();

    const ctx = buildScopedContext([
      { businessId: "trinity-studio", source: "crm", text: "verified fact", trust: "verified" },
      { businessId: "petwise", source: "crm", text: "other business", trust: "verified" },
      { businessId: "trinity-studio", source: "web", text: "x".repeat(400), trust: "untrusted" },
    ], "trinity-studio", 20);
    expect(ctx.items).toHaveLength(1);
    expect(ctx.droppedCrossBusiness).toBe(1);
    expect(ctx.droppedOverBudget).toBe(1);
  });
});
