// TRIAPP OMNI 18-phase runbook gate plane (2026-12-25).
// Reuse-only: canonical engines remain APEX, Company Brain, NEXUS, Hermes,
// SENTINEL, FINANCE, Creative Studio, revenue-engine and youtube modules.
// This layer unifies phase evidence and factory admission; it executes no
// external action, publishes nothing, spends nothing and never self-verifies.
import {
  certificationGate, providerChargeGate, type GateVerdict,
} from "../execution-readiness/priorities-6-15.js";

export const OMNI18_VERSION = "omni18-runbook-v1-20261225";
export type OmniPhaseStatus = "partial" | "blocked";
export interface OmniPhase {
  id: number; name: string; status: OmniPhaseStatus;
  canonicalModules: string[]; evidence: string; blocker: string;
  nextAction: string; rollback: string;
}
const P = (id: number, name: string, status: OmniPhaseStatus,
  canonicalModules: string[], evidence: string, blocker: string,
  nextAction: string): OmniPhase => ({ id, name, status, canonicalModules,
  evidence, blocker, nextAction,
  rollback: "revert this gate-plane commit; canonical engines/data unchanged" });

export const OMNI18_PHASES: readonly OmniPhase[] = [
  P(1,"Repository, PR and duplicate reconciliation","partial",["integrity","enterprise-native/structure-registry"],"main/PR inventory + guards/integrity scripts","open draft/dependabot PRs require exact-head CI/review","reconcile each PR semantically; merge green only"),
  P(2,"Constitution, governance and isolation","partial",["governance","company-brain/agent-contracts"],"AGENTS constitution + scoped contracts","owner gates remain for identity/live/production","keep Atomé/LEX/personal fail-closed"),
  P(3,"Durable state, schemas and migrations","partial",["db/schema","missions","events/outbox-service"],"128 CREATE TABLE statements; mission/outbox persistence","live schema parity/commissioning evidence incomplete","staging migration + rollback drill on exact head"),
  P(4,"APEX executive intelligence","partial",["apex","intelligence/goal-and-autonomy-engine"],"APEX engine + priorities gate","live provider commissioning/cost readback","commission free-first route in test"),
  P(5,"Company Brain memory and knowledge","partial",["company-brain","memory","knowledge"],"semantic/episodic/procedural memory + provenance","authorized live knowledge ingestion not certified","ingest approved corpus with permission filters"),
  P(6,"Agents, skills and tools consolidation","partial",["agents","skills","tools/tool-gateway","mcp"],"registries + governed tool gateway","skill provenance/license and competence A/B incomplete","per-skill provenance + blind evaluation"),
  P(7,"Hermes and OmniRoute free-first routing","partial",["hermes","providers/model-routing","providers/qwen4"],"sessions/dispatch + exact Qwen4 policy","endpoint/catalog/cost readback uncommissioned","secret-drawer commissioning + roundtrip"),
  P(8,"NEXUS durable execution and recovery","partial",["nexus","agent-fabric/durable-agent-fabric"],"leases/fencing/DLQ/recovery gates","live worker soak/recovery evidence incomplete","staging kill/recover/idempotency drill"),
  P(9,"SENTINEL independent verification","partial",["missions","excellence/critic-council"],"producer/verifier separation gates","external evidence readbacks pending","independent exact-head and live-system verification"),
  P(10,"FINANCE cost, settlement and attribution","partial",["financial","commerce/commerce-ledger","commerce-readiness"],"USD 5 prepaid cap + reconciliation gates","verified revenue USD 0; provider exports pending","genuine settled transaction reconciliation"),
  P(11,"12 brand workspaces","blocked",["business-dna","revenue-engine/business-registry","businesses/*/business.yaml"],"8 existing business lanes preserved; Atomé/LEX excluded","only 8 validated; 4 target slots lack owner-validated identity/assets/accounts","owner validates each additional brand before creation/activation"),
  P(12,"Digital Product Factory","partial",["revenue-engine/digital-products","revenue-engine/product-workflows","commerce-readiness"],"factory, packaging, QA and fulfillment modules","TO START certification + GHL attachment readback","certify promise/package/delivery/refund journey"),
  P(13,"Creative Studio image/video production","partial",["cinema/image-video-production","cinema/creative-studio"],"Trinity Ad DNA, start/end frames, >96 flagship gate","no hero >96 yet; generation limit/provider commissioning","fix sent heroes, independent rescore"),
  P(14,"YouTube Media Factory","partial",["youtube","cinema","growth"],"pipeline, rights evidence and package modules","OAuth/upload/analytics/monetization uncommissioned","test-channel commissioning; exact batch before publish"),
  P(15,"Social Planner and HighLevel commercial loop","partial",["integrations/ghl-adapter","growth","revenue/customer-journey"],"MAP-only lane + consent/suppression rules","exact batch, DM/grant/refund synthetic proof","test-mode keyword-to-delivery drill"),
  P(16,"JARVIS and native TRI","partial",["jarvis","apps/mobile-expo","apps/android"],"staging Jarvis + native shells","Samsung physical acceptance NC-02; 24/7 runtime","device acceptance on exact deployed head"),
  P(17,"Venture Factory and continuous learning","partial",["ventures","wealth/wealth-expansion-service","learning-intelligence"],"venture gates + evidence-level learning","no genuine customer/profit evidence","controlled experiment after first verified sale"),
  P(18,"Certification, staging and production readiness","blocked",["platform/deployment-readiness","execution-readiness/priorities-6-15"],"CI/staging evidence separated from production","Contabo host-key, branch protection/tag, owner GO, open P0s","close P0s then owner production decision"),
];

export interface PhaseEvidenceInput {
  phaseId: number; branch: string; commitSha: string; filesChanged: string[];
  reusedModules: string[]; migrations: string[]; testsPassed: number;
  testsFailed: number; evidenceRefs: string[]; blockers: string[];
  rollback: string; producerId: string; verifierId: string;
  claimedState: "implemented" | "tested" | "integrated" | "sandbox_verified" | "live_verified";
  externalReadbackRef?: string; synthetic: boolean;
}
const verdict = (reasons: string[], ownerGate?: string): GateVerdict =>
  ({ allowed: reasons.length === 0, reasons, ...(ownerGate ? { ownerGate } : {}) });

export function phaseEvidenceGate(i: PhaseEvidenceInput): GateVerdict {
  const r: string[] = [];
  if (!OMNI18_PHASES.some((p) => p.id === i.phaseId)) r.push("unknown phase");
  if (!i.branch.trim()) r.push("branch required");
  if (!/^[0-9a-f]{7,40}$/i.test(i.commitSha)) r.push("exact commit SHA required");
  if (!i.filesChanged.length) r.push("files changed required");
  if (!i.reusedModules.length) r.push("reused canonical modules required; no duplicate engine");
  if (i.testsFailed > 0) r.push("failed tests block phase claim");
  if (i.claimedState !== "implemented" && i.testsPassed === 0) r.push("tested/integrated claim requires passing tests");
  if (!i.evidenceRefs.length) r.push("evidence references required");
  if (!i.rollback.trim()) r.push("rollback procedure required");
  if (!i.producerId || i.producerId === i.verifierId) r.push("SENTINEL verifier must be independent of producer");
  if (i.claimedState === "live_verified" && (!i.externalReadbackRef || i.synthetic))
    r.push("live_verified requires non-synthetic external readback");
  return verdict(r, r.length ? "independent SENTINEL verification" : undefined);
}

export interface BrandWorkspace { id: string; validated: boolean; paused: boolean; existingIdPreserved: boolean }
const ISOLATED = new Set(["atome","atome-design","lex","lex-supreme-colombia","personal"]);
export function brandWorkspacesGate(input: { brands: BrandWorkspace[]; target?: number }): GateVerdict {
  const target = input.target ?? 12; const r: string[] = [];
  const ids = input.brands.map((b) => b.id.toLowerCase());
  if (new Set(ids).size !== ids.length) r.push("duplicate brand workspace IDs");
  if (ids.some((id) => ISOLATED.has(id))) r.push("Atomé/LEX/personal are excluded and independent");
  if (input.brands.some((b) => !b.existingIdPreserved)) r.push("existing business IDs must be preserved");
  const validated = input.brands.filter((b) => b.validated).length;
  if (validated < target) r.push(`only ${validated}/${target} brand workspaces owner-validated; unvalidated brands must not be created or activated`);
  if (input.brands.length > target) r.push("brand workspace count exceeds authorized target");
  return verdict(r, validated < target ? "owner brand validation" : undefined);
}

export function digitalProductFactoryGate(i: {
  businessId: string; marketEvidenceRefs: string[]; originalOrLicensed: boolean;
  packageSha256: string; producerId: string; qaVerifierId: string; qaScore: number;
  criticalDefects: number; priceVerified: boolean; funnelExact: boolean;
  fulfillmentReadback: boolean; refundAndSupportReady: boolean; trafficRequested: boolean;
}): GateVerdict {
  const r: string[] = [];
  if (ISOLATED.has(i.businessId.toLowerCase())) r.push("isolated business excluded");
  if (!i.marketEvidenceRefs.length) r.push("market research evidence required");
  if (!i.originalOrLicensed) r.push("originality/license evidence required");
  if (!/^[0-9a-f]{64}$/i.test(i.packageSha256)) r.push("exact package SHA-256 required");
  if (!i.producerId || i.producerId === i.qaVerifierId) r.push("independent QA required");
  if (i.qaScore <= 96 || i.criticalDefects > 0) r.push("flagship product QA must be >96 with zero critical defects");
  if (!i.priceVerified) r.push("market-payable price must be verified");
  if (!i.funnelExact) r.push("funnel promise must match exact delivered package");
  if (!i.fulfillmentReadback) r.push("verified fulfillment readback required");
  if (!i.refundAndSupportReady) r.push("refund/support journey required");
  if (i.trafficRequested && r.length) r.push("no traffic to uncertified product");
  return verdict(r, r.length ? "product certification" : undefined);
}

export function youtubeMediaFactoryGate(i: {
  format: "short" | "long" | "documentary" | "educational" | "character" | "cinematic";
  rightsVerified: boolean; storyPlan: boolean; startEndFrames: boolean;
  stillScore: number; criticalDefects: number; producerId: string; scorerId: string;
  voiceLocked: boolean; estimateApproved: boolean; exactBatchApproved: boolean;
  oauthReadback: boolean; analyticsReadback: boolean; monetizationVerified: boolean;
  publishRequested: boolean;
}): GateVerdict {
  const r: string[] = [];
  if (!i.rightsVerified) r.push("original/licensed rights evidence required");
  if (!i.storyPlan || !i.startEndFrames) r.push("story plan and start/end frames required before generation");
  if (i.stillScore <= 96 || i.criticalDefects > 0) r.push("flagship stills must score >96 with zero critical defects");
  if (!i.producerId || i.producerId === i.scorerId) r.push("independent scorer required");
  if (!i.voiceLocked) r.push("voice must be heard and locked before dialogue generation");
  if (!i.estimateApproved) r.push("cost estimate approval required");
  if (i.publishRequested && !i.exactBatchApproved) r.push("exact batch approval required before publication");
  if (i.publishRequested && !i.oauthReadback) r.push("YouTube OAuth/upload readback required before publication claim");
  if (!i.analyticsReadback) r.push("analytics readback not commissioned");
  if (!i.monetizationVerified) r.push("monetization not verified; never claim revenue");
  return verdict(r, r.length ? "media commissioning/exact batch" : undefined);
}

export function unifiedExecutionGate(i: {
  authority: string; producerId: string; verifierId: string; durableState: boolean;
  scopedPermission: boolean; authenticatedWorker: boolean; idempotencyKey: string;
  retryAttempts: number; maxRetries: number; evidenceRef: string; rollback: string;
  estimatedCostUsd: number | null; spentTodayUsd: number; reservedUsd: number;
  prepaidBalanceUsd: number; autoTopUp: boolean;
}): GateVerdict {
  const r: string[] = [];
  if (i.authority !== "NEXUS") r.push("NEXUS is canonical execution authority");
  if (!i.producerId || i.producerId === i.verifierId) r.push("SENTINEL must independently verify");
  if (!i.durableState) r.push("durable execution state required");
  if (!i.scopedPermission) r.push("scoped permission required");
  if (!i.authenticatedWorker) r.push("authenticated worker required");
  if (!i.idempotencyKey.trim()) r.push("idempotency key required");
  if (i.maxRetries < 0 || i.maxRetries > 3 || i.retryAttempts > i.maxRetries) r.push("bounded retry policy required");
  if (!i.evidenceRef.trim()) r.push("evidence record required");
  if (!i.rollback.trim()) r.push("rollback required");
  r.push(...providerChargeGate(i).reasons);
  return verdict([...new Set(r)], r.length ? "NEXUS/SENTINEL/FINANCE gate" : undefined);
}

export function omni18Summary() {
  return {
    version: OMNI18_VERSION, total: OMNI18_PHASES.length,
    partial: OMNI18_PHASES.filter((p) => p.status === "partial").length,
    blocked: OMNI18_PHASES.filter((p) => p.status === "blocked").length,
    verifiedComplete: 0, productionGo: false, revenueUsd: 0,
    validatedBrandWorkspaces: 8, targetBrandWorkspaces: 12,
    excluded: ["Atomé Design", "LEX", "personal"],
    authorities: { execution: "NEXUS", verification: "SENTINEL", finance: "FINANCE" },
    phases: OMNI18_PHASES,
  };
}
export { certificationGate };

/** Canonical DNA identity -> legacy vocabularies. Null is deliberate:
 * no honest equivalent exists, so callers must not invent a mapping. */
export const BRAND_IDENTITY_MAP = [
  { businessId:"trinity-studio", status:"active", revenueBrandId:null, autonomousDivision:"trinity_creative_agency", cinemaBrandId:"trinity-ad" },
  { businessId:"trinity-to-start", status:"active", revenueBrandId:null, autonomousDivision:"digital_product_factory", cinemaBrandId:null },
  { businessId:"trinity-action-lab", status:"active", revenueBrandId:null, autonomousDivision:"ai_agent_factory", cinemaBrandId:null },
  { businessId:"affiliate-highlevel", status:"active", revenueBrandId:null, autonomousDivision:"affiliate_media", cinemaBrandId:null },
  { businessId:"affiliate-beehiiv", status:"active", revenueBrandId:null, autonomousDivision:"affiliate_media", cinemaBrandId:null },
  { businessId:"petwise", status:"paused", revenueBrandId:null, autonomousDivision:"petwise", cinemaBrandId:null },
  { businessId:"telegram-course", status:"paused", revenueBrandId:null, autonomousDivision:"online_education", cinemaBrandId:null },
  { businessId:"the-unqualified", status:"paused", revenueBrandId:null, autonomousDivision:"ai_character_entertainment", cinemaBrandId:null },
] as const;
export function resolveBrandIdentity(businessId: string, purpose: "factory" | "social" | "read") {
  const id = businessId.trim().toLowerCase();
  if (ISOLATED.has(id)) return { allowed:false, reason:"isolated business excluded", identity:null };
  const identity = BRAND_IDENTITY_MAP.find((b) => b.businessId === id) ?? null;
  if (!identity) return { allowed:false, reason:"business not owner-validated in canonical DNA registry", identity:null };
  if (identity.status === "paused" && purpose !== "read")
    return { allowed:false, reason:"business paused until owner unpause", identity };
  return { allowed:true, reason:"canonical DNA identity resolved", identity };
}

/* OMNI EVOLUTION 1-25: reuse map + admission gates. No new engine. */
export const OMNI_EVOLUTION_PHASES = [
  [1,"Knowledge graph/repository intelligence","company-brain/knowledge + integrity"],
  [2,"Duplicate prevention/drift CI","integrity + duplicate-module-consolidation test"],
  [3,"Mission ledger","missions + events/outbox"],
  [4,"GitHub/PR reconciliation","integrity + repository delivery evidence"],
  [5,"Capability registry","capabilities + CAPABILITIES.yaml"],
  [6,"12 brand profiles","business-dna (8 validated; 4 owner-gated)"],
  [7,"Gap intelligence","company-brain/capability-gap"],
  [8,"Product evolution","revenue-engine/digital-products"],
  [9,"Business evolution","ventures + revenue-engine/portfolio-autonomy"],
  [10,"Workflow composition","workflows/native-workflow-catalog + nexus"],
  [11,"Provider/model intelligence","providers/model-routing + capability-brain/cards"],
  [12,"Company Brain sync","company-brain memory/knowledge/retrieval"],
  [13,"Learning/evaluation","learning-intelligence evidence levels"],
  [14,"Defect repair","company-brain/failure-recovery + nexus recovery"],
  [15,"Test/isolation safety","vitest + workspace isolation"],
  [16,"DB/event safety","db/schema + events/outbox + idempotency"],
  [17,"Observability","integrity + logging + health commitSha"],
  [18,"Release intelligence","platform/deployment-readiness + certification gate"],
  [19,"JARVIS command center","jarvis + enterprise routes"],
  [20,"Department command centers","enterprise-native + departments registry"],
  [21,"Operating cadence","workflows/autonomous-scheduler"],
  [22,"Brand certification","business-dna + commerce-readiness"],
  [23,"Commercial certification","genuine-customer reconciliation"],
  [24,"Independent SENTINEL certification","excellence/critic-council"],
  [25,"Final production decision","certificationGate + owner GO"],
] as const;
export function duplicatePreventionGate(i:{canonicalModule:string;existingModules:string[];newEngine:boolean;equivalenceEvidence?:string}):GateVerdict{
  const r:string[]=[];
  if(!i.canonicalModule.trim())r.push("canonical module required");
  if(i.newEngine&&!i.equivalenceEvidence)r.push("new engine requires equivalence/gap evidence; reuse first");
  if(i.existingModules.includes(i.canonicalModule)&&i.newEngine)r.push("duplicate of existing canonical module");
  return verdict(r,r.length?"architecture review":undefined);
}
export function gapIntelligenceGate(i:{gap:string;evidenceRefs:string[];owner:string;nextAction:string;duplicateChecked:boolean}):GateVerdict{
  const r:string[]=[];
  if(!i.gap.trim()||!i.evidenceRefs.length)r.push("evidence-backed gap required");
  if(!i.owner.trim()||!i.nextAction.trim())r.push("owner and next action required");
  if(!i.duplicateChecked)r.push("duplicate check required before building");
  return verdict(r,r.length?"gap review":undefined);
}
export function defectRepairGate(i:{reproduced:boolean;rootCause:string;regressionTest:boolean;producerId:string;verifierId:string;rollback:string}):GateVerdict{
  const r:string[]=[];
  if(!i.reproduced)r.push("defect must be reproduced");
  if(!i.rootCause.trim())r.push("root cause required");
  if(!i.regressionTest)r.push("regression test required");
  if(!i.producerId||i.producerId===i.verifierId)r.push("independent verifier required");
  if(!i.rollback.trim())r.push("rollback required");
  return verdict(r,r.length?"SENTINEL defect verification":undefined);
}
export function evolutionScenarioGate(i:{scenario:string;evidenceRefs:string[];synthetic:boolean;claimedLive:boolean;externalReadbackRef?:string;producerId:string;verifierId:string}):GateVerdict{
  const r:string[]=[];
  if(!/^[A-O]$/.test(i.scenario))r.push("scenario must be A-O");
  if(!i.evidenceRefs.length)r.push("scenario evidence required");
  if(i.claimedLive&&(i.synthetic||!i.externalReadbackRef))r.push("live scenario requires non-synthetic external readback");
  if(!i.producerId||i.producerId===i.verifierId)r.push("independent scorer required");
  return verdict(r,r.length?"SENTINEL scenario verification":undefined);
}
export function omniEvolutionSummary(){
  return {version:"omni-evolution-25-v1-20261225",total:25,partial:23,blocked:2,verifiedComplete:0,productionGo:false,revenueUsd:0,phases:OMNI_EVOLUTION_PHASES.map(([id,name,canonical])=>({id,name,canonical,status:id===6||id===25?"blocked":"partial"}))};
}
