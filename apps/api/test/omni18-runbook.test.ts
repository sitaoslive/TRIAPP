import { describe, expect, it } from "vitest";
import {
  OMNI18_PHASES, brandWorkspacesGate, digitalProductFactoryGate,
  omni18Summary, phaseEvidenceGate, unifiedExecutionGate,
  youtubeMediaFactoryGate,
} from "../src/modules/omni18/runbook.js";

describe("OMNI 18-phase runbook honesty", () => {
  it("covers 18 phases, none falsely complete, production NO-GO revenue 0", () => {
    expect(OMNI18_PHASES.map((p) => p.id)).toEqual(Array.from({length:18},(_,i)=>i+1));
    const s = omni18Summary();
    expect(s.verifiedComplete).toBe(0); expect(s.productionGo).toBe(false);
    expect(s.revenueUsd).toBe(0); expect(s.partial + s.blocked).toBe(18);
    expect(s.validatedBrandWorkspaces).toBe(8); expect(s.activeBrandWorkspaces).toBe(5);
    expect(s.pausedBrandWorkspaces).toBe(3); expect(s.targetBrandWorkspaces).toBe(12);
    for (const p of OMNI18_PHASES) {
      expect(p.canonicalModules.length).toBeGreaterThan(0);
      expect(p.evidence.length).toBeGreaterThan(10);
      expect(p.blocker.length).toBeGreaterThan(10);
      expect(p.rollback.length).toBeGreaterThan(10);
    }
  });
  it("phase evidence requires exact SHA, reuse, tests, rollback, independent verifier", () => {
    const ok = { phaseId:12, branch:"feat/x", commitSha:"121e240", filesChanged:["a.ts"],
      reusedModules:["revenue-engine/digital-products"], migrations:[], testsPassed:10,
      testsFailed:0, evidenceRefs:["ci"], blockers:[], rollback:"revert",
      producerId:"builder", verifierId:"sentinel", claimedState:"sandbox_verified" as const,
      synthetic:true };
    expect(phaseEvidenceGate(ok).allowed).toBe(true);
    expect(phaseEvidenceGate({...ok, verifierId:"builder"}).allowed).toBe(false);
    expect(phaseEvidenceGate({...ok, claimedState:"live_verified"}).allowed).toBe(false);
    expect(phaseEvidenceGate({...ok, claimedState:"live_verified", synthetic:false,
      externalReadbackRef:"provider-readback"}).allowed).toBe(true);
    expect(phaseEvidenceGate({...ok, reusedModules:[]}).allowed).toBe(false);
    expect(phaseEvidenceGate({...ok, testsFailed:1}).allowed).toBe(false);
    expect(phaseEvidenceGate({...ok, reusedModules:["invented-engine"]}).allowed).toBe(false);
  });
});

describe("brand and factory gates", () => {
  it("12 brands: fixed target, invented/paused/isolated/duplicates fail closed", () => {
    // QA72 P1: 12 invented "validated" brands must never pass; only canonical
    // active identities count, so the gate stays honestly blocked at 5/12.
    const invented = Array.from({length:12},(_,i)=>({id:`brand-${i}`,validated:true,paused:false,existingIdPreserved:true}));
    expect(brandWorkspacesGate({brands:invented}).allowed).toBe(false);
    const active = ["trinity-studio","trinity-to-start","trinity-action-lab","affiliate-highlevel","affiliate-beehiiv"]
      .map((id)=>({id,validated:true,paused:false,existingIdPreserved:true}));
    expect(brandWorkspacesGate({brands:active}).allowed).toBe(false); // 5/12, blocked
    expect(brandWorkspacesGate({brands:active,target:5}).allowed).toBe(false); // target fixed
    expect(brandWorkspacesGate({brands:[...active,{id:"petwise",validated:true,paused:false,existingIdPreserved:true}]}).allowed).toBe(false);
    expect(brandWorkspacesGate({brands:[...active,{id:"atome",validated:true,paused:false,existingIdPreserved:true}]}).allowed).toBe(false);
    expect(brandWorkspacesGate({brands:[...active,active[0]!]}).allowed).toBe(false);
  });
  it("digital product factory requires >96 independent QA and exact fulfillment", () => {
    const ok = { businessId:"trinity-to-start", marketEvidenceRefs:["research"],
      originalOrLicensed:true, packageSha256:"a".repeat(64), producerId:"factory",
      qaVerifierId:"sentinel", qaScore:97, criticalDefects:0, priceVerified:true,
      funnelExact:true, fulfillmentReadback:true, refundAndSupportReady:true,
      trafficRequested:true };
    expect(digitalProductFactoryGate(ok).allowed).toBe(true);
    expect(digitalProductFactoryGate({...ok,qaScore:96}).allowed).toBe(false);
    expect(digitalProductFactoryGate({...ok,fulfillmentReadback:false}).allowed).toBe(false);
    expect(digitalProductFactoryGate({...ok,businessId:"lex"}).allowed).toBe(false);
  });
  it("YouTube factory requires rights, start/end, >96 stills, exact batch/readback", () => {
    const ok = { businessId:"trinity-studio", format:"short" as const, rightsVerified:true, storyPlan:true,
      startEndFrames:true, stillScore:97, criticalDefects:0, producerId:"cinema",
      scorerId:"sentinel", voiceLocked:true, estimateApproved:true,
      exactBatchApproved:true, oauthReadback:true, analyticsReadback:true,
      monetizationVerified:true, publishRequested:true };
    expect(youtubeMediaFactoryGate(ok).allowed).toBe(true);
    expect(youtubeMediaFactoryGate({...ok,stillScore:96}).allowed).toBe(false);
    expect(youtubeMediaFactoryGate({...ok,exactBatchApproved:false}).allowed).toBe(false);
    expect(youtubeMediaFactoryGate({...ok,rightsVerified:false}).allowed).toBe(false);
  });
});

describe("unified execution", () => {
  it("NEXUS/SENTINEL/durable/idempotent/cost-capped only", () => {
    const ok = { authority:"NEXUS", producerId:"hermes", verifierId:"sentinel",
      durableState:true, scopedPermission:true, authenticatedWorker:true,
      idempotencyKey:"mission:1", retryAttempts:0, maxRetries:3,
      evidenceRef:"evidence", rollback:"revert", estimatedCostUsd:1,
      spentTodayUsd:1, reservedUsd:1, prepaidBalanceUsd:10, autoTopUp:false };
    expect(unifiedExecutionGate(ok).allowed).toBe(true);
    expect(unifiedExecutionGate({...ok,authority:"APEX"}).allowed).toBe(false);
    expect(unifiedExecutionGate({...ok,estimatedCostUsd:null}).allowed).toBe(false);
    expect(unifiedExecutionGate({...ok,idempotencyKey:""}).allowed).toBe(false);
    expect(unifiedExecutionGate({...ok,verifierId:"hermes"}).allowed).toBe(false);
  });
});

import { BRAND_IDENTITY_MAP, resolveBrandIdentity } from "../src/modules/omni18/runbook.js";
describe("brand identity reconciliation", () => {
  it("8 canonical lanes, paused/unknown/isolated fail closed for factory/social", () => {
    expect(BRAND_IDENTITY_MAP).toHaveLength(8);
    expect(new Set(BRAND_IDENTITY_MAP.map(b=>b.businessId)).size).toBe(8);
    expect(resolveBrandIdentity("trinity-studio","factory").allowed).toBe(true);
    expect(resolveBrandIdentity("petwise","factory").allowed).toBe(false);
    expect(resolveBrandIdentity("petwise","read").allowed).toBe(true);
    expect(resolveBrandIdentity("TRINITY_DIGITAL","factory").allowed).toBe(false);
    expect(resolveBrandIdentity("atome","read").allowed).toBe(false);
  });
});

import {
  Omni18EvaluateBodySchema, UnifiedExecutionInputSchema,
} from "../src/modules/omni18/runbook.js";
import { isIsolatedBusiness, providerChargeGate } from "../src/modules/execution-readiness/priorities-6-15.js";
import { createCoreRoutes } from "../src/http/routes.js";

describe("QA72 P1 adversarial hardening", () => {
  const unified = { authority:"NEXUS", producerId:"hermes", verifierId:"sentinel",
    durableState:true, scopedPermission:true, authenticatedWorker:true,
    idempotencyKey:"mission:1", retryAttempts:0, maxRetries:3,
    evidenceRef:"evidence", rollback:"revert", estimatedCostUsd:1,
    spentTodayUsd:1, reservedUsd:1, prepaidBalanceUsd:10, autoTopUp:false };

  it("capUsd is stripped by schema and never raises the $5 ceiling", () => {
    const parsed = UnifiedExecutionInputSchema.parse({ ...unified, capUsd: 1_000_000 });
    expect(parsed).not.toHaveProperty("capUsd");
    // Even a direct gate call with a smuggled capUsd cannot spend past $5.
    const smuggled = { ...unified, estimatedCostUsd: 500, prepaidBalanceUsd: 10_000, capUsd: 1_000_000 };
    expect(unifiedExecutionGate(smuggled as never).allowed).toBe(false);
    expect(providerChargeGate({ estimatedCostUsd: 500, spentTodayUsd: 0, reservedUsd: 0,
      prepaidBalanceUsd: 10_000, autoTopUp: false, capUsd: 1_000_000 }).allowed).toBe(false);
    expect(providerChargeGate({ estimatedCostUsd: 1, spentTodayUsd: -100, reservedUsd: 0,
      prepaidBalanceUsd: 10, autoTopUp: false }).allowed).toBe(false);
  });

  it("strict schemas reject unknown keys, bad enums and out-of-bounds numbers", () => {
    const body = (input: unknown, gate = "unified_execution") => ({ gate, input });
    expect(Omni18EvaluateBodySchema.safeParse(body(unified)).success).toBe(true);
    expect(Omni18EvaluateBodySchema.safeParse(body({ ...unified, admin: true })).success).toBe(false);
    expect(Omni18EvaluateBodySchema.safeParse({ ...body(unified), extra: 1 }).success).toBe(false);
    expect(Omni18EvaluateBodySchema.safeParse(body({ ...unified, authority: "APEX" })).success).toBe(false);
    expect(Omni18EvaluateBodySchema.safeParse(body({ ...unified, maxRetries: 99 })).success).toBe(false);
    expect(Omni18EvaluateBodySchema.safeParse(body({ ...unified, spentTodayUsd: -5 })).success).toBe(false);
    expect(Omni18EvaluateBodySchema.safeParse(body({ ...unified, estimatedCostUsd: Number.NaN })).success).toBe(false);
    expect(Omni18EvaluateBodySchema.safeParse(body({ brands: [], target: 1 }, "brand_workspaces")).success).toBe(false);
    expect(Omni18EvaluateBodySchema.safeParse(body({ phaseId: 99 }, "phase_evidence")).success).toBe(false);
    expect(Omni18EvaluateBodySchema.safeParse({ gate: "nope", input: {} }).success).toBe(false);
  });

  it("empty/whitespace verifier or scorer never counts as independent", () => {
    expect(unifiedExecutionGate({ ...unified, verifierId: "" }).allowed).toBe(false);
    expect(unifiedExecutionGate({ ...unified, verifierId: "   " }).allowed).toBe(false);
    expect(unifiedExecutionGate({ ...unified, producerId: "Sentinel" }).allowed).toBe(false);
    const product = { businessId:"trinity-to-start", marketEvidenceRefs:["r"], originalOrLicensed:true,
      packageSha256:"a".repeat(64), producerId:"factory", qaVerifierId:"", qaScore:97,
      criticalDefects:0, priceVerified:true, funnelExact:true, fulfillmentReadback:true,
      refundAndSupportReady:true, trafficRequested:false };
    expect(digitalProductFactoryGate(product).allowed).toBe(false);
    expect(digitalProductFactoryGate({ ...product, qaVerifierId:"qa", qaScore:101 }).allowed).toBe(false);
    expect(digitalProductFactoryGate({ ...product, qaVerifierId:"qa", criticalDefects:-1 }).allowed).toBe(false);
    const media = { businessId:"trinity-studio", format:"short" as const, rightsVerified:true,
      storyPlan:true, startEndFrames:true, stillScore:97, criticalDefects:0, producerId:"cinema",
      scorerId:" ", voiceLocked:true, estimateApproved:true, exactBatchApproved:true,
      oauthReadback:true, analyticsReadback:true, monetizationVerified:true, publishRequested:true };
    expect(youtubeMediaFactoryGate(media).allowed).toBe(false);
    expect(youtubeMediaFactoryGate({ ...media, scorerId:"sentinel", stillScore:1000 }).allowed).toBe(false);
  });

  it("invented/paused/isolated brands rejected via resolveBrandIdentity wiring", () => {
    const product = { marketEvidenceRefs:["r"], originalOrLicensed:true, packageSha256:"a".repeat(64),
      producerId:"factory", qaVerifierId:"qa", qaScore:97, criticalDefects:0, priceVerified:true,
      funnelExact:true, fulfillmentReadback:true, refundAndSupportReady:true, trafficRequested:false };
    expect(digitalProductFactoryGate({ ...product, businessId:"invented-brand" }).allowed).toBe(false);
    expect(digitalProductFactoryGate({ ...product, businessId:"petwise" }).allowed).toBe(false);
    expect(digitalProductFactoryGate({ ...product, businessId:" Atomé Design " }).allowed).toBe(false);
    expect(resolveBrandIdentity("LEX_SUPREME_COLOMBIA", "read").allowed).toBe(false);
    expect(resolveBrandIdentity("trinity-studio", "bogus" as never).allowed).toBe(false);
    expect(isIsolatedBusiness("personal_hq")).toBe(true);
    expect(isIsolatedBusiness("atome-design")).toBe(true);
    expect(isIsolatedBusiness("trinity-studio")).toBe(false);
  });

  it("omni18 routes return 503 when enterpriseNative is not injected", async () => {
    const routes = createCoreRoutes({} as never);
    for (const [method, path] of [["GET", "/v1/enterprise/omni18"],
      ["POST", "/v1/enterprise/omni18/evaluate"],
      ["GET", "/v1/enterprise/priorities-6-15"],
      ["POST", "/v1/enterprise/priorities-6-15/evaluate"],
      ["GET", "/v1/enterprise/creative-production"],
      ["POST", "/v1/enterprise/creative-production/evaluate"],
      ["POST", "/v1/enterprise/dispatch"],
      ["POST", "/v1/enterprise/missions"],
      ["GET", "/v1/enterprise/jarvis/missions"]] as const) {
      const route = routes.find((r) => r.method === method && r.path === path);
      expect(route, `${method} ${path}`).toBeDefined();
      let payload = "";
      const res = { statusCode: 0,
        end: (chunk?: string) => { payload = chunk ?? ""; },
        setHeader: () => undefined };
      await route!.handler({ req: { headers: {} }, res,
        url: new URL(`http://localhost${path}`) } as never);
      expect(res.statusCode).toBe(503);
      expect(payload).toContain("enterprise bridge not configured");
    }
  });
});
import { OMNI_EVOLUTION_PHASES, defectRepairGate, duplicatePreventionGate, evolutionScenarioGate, gapIntelligenceGate, omniEvolutionSummary } from "../src/modules/omni18/runbook.js";
describe("OMNI EVOLUTION 1-25",()=>{
  it("25 phases honest partial/blocked",()=>{
    expect(OMNI_EVOLUTION_PHASES.map((p)=>p.id)).toEqual(Array.from({length:25},(_,i)=>i+1));
    const s=omniEvolutionSummary();
    expect(s.verifiedComplete).toBe(0); expect(s.partial).toBe(23); expect(s.blocked).toBe(2);
    for (const p of OMNI_EVOLUTION_PHASES) {
      expect(p.canonicalModules.length).toBeGreaterThan(0);
      expect(p.evidence.length).toBeGreaterThan(10);
      expect(p.blocker.length).toBeGreaterThan(10);
      expect(p.nextAction.length).toBeGreaterThan(10);
      expect(p.rollback.length).toBeGreaterThan(10);
    }
  });
  it("canonical module roots exist in CAPABILITIES registry", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const caps = JSON.parse(readFileSync(resolve(process.cwd(), "CAPABILITIES.yaml"), "utf8")) as {
      modules: Array<{ id: string }>;
    };
    const roots = new Set([...caps.modules.map((m) => m.id), "apps", "businesses", "db"]);
    for (const p of [...OMNI18_PHASES, ...OMNI_EVOLUTION_PHASES]) {
      for (const mod of p.canonicalModules) {
        expect(roots.has(mod.split("/")[0]!), `${p.name}: ${mod}`).toBe(true);
      }
    }
  });
  it("duplicate/gap/defect/scenario gates fail closed",()=>{
    expect(duplicatePreventionGate({canonicalModule:"nexus",existingModules:["nexus"],newEngine:true}).allowed).toBe(false);
    expect(duplicatePreventionGate({canonicalModule:"nexus",existingModules:["nexus"],newEngine:false}).allowed).toBe(true);
    expect(duplicatePreventionGate({canonicalModule:"company-brain/knowledge",existingModules:["company-brain-knowledge"],newEngine:true}).allowed).toBe(false);
    expect(gapIntelligenceGate({gap:"x",evidenceRefs:["e"],owner:"o",nextAction:"n",duplicateChecked:false}).allowed).toBe(false);
    expect(defectRepairGate({reproduced:true,rootCause:"r",regressionTest:true,producerId:"a",verifierId:"b",rollback:"revert"}).allowed).toBe(true);
    expect(evolutionScenarioGate({scenario:"A",evidenceRefs:["e"],synthetic:true,claimedLive:true,producerId:"a",verifierId:"b"}).allowed).toBe(false);
    expect(evolutionScenarioGate({scenario:"O",evidenceRefs:["e"],synthetic:false,claimedLive:true,externalReadbackRef:"r",producerId:"a",verifierId:"b"}).allowed).toBe(true);
  });
});
