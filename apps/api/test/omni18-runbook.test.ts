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
    expect(s.validatedBrandWorkspaces).toBe(8); expect(s.targetBrandWorkspaces).toBe(12);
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
  });
});

describe("brand and factory gates", () => {
  it("12 brands: duplicates/isolated/unvalidated fail closed", () => {
    const brands = Array.from({length:12},(_,i)=>({id:`brand-${i}`,validated:true,paused:false,existingIdPreserved:true}));
    expect(brandWorkspacesGate({brands}).allowed).toBe(true);
    expect(brandWorkspacesGate({brands:brands.slice(0,8)}).allowed).toBe(false);
    expect(brandWorkspacesGate({brands:[...brands.slice(0,11),{id:"atome",validated:true,paused:false,existingIdPreserved:true}]}).allowed).toBe(false);
    expect(brandWorkspacesGate({brands:[...brands.slice(0,11),brands[0]!]}).allowed).toBe(false);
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
    const ok = { format:"short" as const, rightsVerified:true, storyPlan:true,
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

import { OMNI_EVOLUTION_PHASES, defectRepairGate, duplicatePreventionGate, evolutionScenarioGate, gapIntelligenceGate, omniEvolutionSummary } from "../src/modules/omni18/runbook.js";
describe("OMNI EVOLUTION 1-25",()=>{
  it("25 phases honest partial/blocked",()=>{expect(OMNI_EVOLUTION_PHASES).toHaveLength(25);const s=omniEvolutionSummary();expect(s.verifiedComplete).toBe(0);expect(s.partial+s.blocked).toBe(25);});
  it("duplicate/gap/defect/scenario gates fail closed",()=>{
    expect(duplicatePreventionGate({canonicalModule:"nexus",existingModules:["nexus"],newEngine:true}).allowed).toBe(false);
    expect(duplicatePreventionGate({canonicalModule:"nexus",existingModules:["nexus"],newEngine:false}).allowed).toBe(true);
    expect(gapIntelligenceGate({gap:"x",evidenceRefs:["e"],owner:"o",nextAction:"n",duplicateChecked:false}).allowed).toBe(false);
    expect(defectRepairGate({reproduced:true,rootCause:"r",regressionTest:true,producerId:"a",verifierId:"b",rollback:"revert"}).allowed).toBe(true);
    expect(evolutionScenarioGate({scenario:"A",evidenceRefs:["e"],synthetic:true,claimedLive:true,producerId:"a",verifierId:"b"}).allowed).toBe(false);
    expect(evolutionScenarioGate({scenario:"O",evidenceRefs:["e"],synthetic:false,claimedLive:true,externalReadbackRef:"r",producerId:"a",verifierId:"b"}).allowed).toBe(true);
  });
});
