// TRIAPP OMNI 18-phase runbook gate plane (2026-12-25).
// Reuse-only: canonical engines remain APEX, Company Brain, NEXUS, Hermes,
// SENTINEL, FINANCE, Creative Studio, revenue-engine and youtube modules.
// This layer unifies phase evidence and factory admission; it executes no
// external action, publishes nothing, spends nothing and never self-verifies.
import { z } from "zod";
import {
  certificationGate, isIsolatedBusiness, providerChargeGate, type GateVerdict,
} from "../execution-readiness/priorities-6-15.js";

export const OMNI18_VERSION = "omni18-runbook-v2-qa72-20261225";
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
  externalReadbackRef?: string | undefined; synthetic: boolean;
}
const verdict = (reasons: string[], ownerGate?: string): GateVerdict =>
  ({ allowed: reasons.length === 0, reasons, ...(ownerGate ? { ownerGate } : {}) });
/** QA72 P1: producer and verifier/scorer must both be non-empty (after trim)
 * and genuinely distinct; "" or " " never counts as independent. */
const independent = (producer: unknown, verifier: unknown): boolean =>
  typeof producer === "string" && typeof verifier === "string" &&
  producer.trim().length > 0 && verifier.trim().length > 0 &&
  producer.trim().toLowerCase() !== verifier.trim().toLowerCase();
const nonEmptyStrings = (v: unknown): boolean =>
  Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" && x.trim().length > 0);
const boundedScore = (v: unknown): boolean =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100;
const boundedCount = (v: unknown): boolean =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1_000_000;
const boundedMoney = (v: unknown): boolean =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1_000_000;

export function phaseEvidenceGate(i: PhaseEvidenceInput): GateVerdict {
  const r: string[] = [];
  if (!Number.isInteger(i.phaseId) || !OMNI18_PHASES.some((p) => p.id === i.phaseId)) r.push("unknown phase");
  if (!["implemented","tested","integrated","sandbox_verified","live_verified"].includes(i.claimedState))
    r.push("unknown claimedState");
  if (!boundedCount(i.testsPassed) || !boundedCount(i.testsFailed))
    r.push("test counts must be bounded non-negative integers");
  if (!i.branch.trim()) r.push("branch required");
  if (!/^[0-9a-f]{7,40}$/i.test(i.commitSha)) r.push("exact commit SHA required");
  if (!nonEmptyStrings(i.filesChanged)) r.push("files changed required");
  if (!nonEmptyStrings(i.reusedModules)) r.push("reused canonical modules required; no duplicate engine");
  if (i.testsFailed > 0) r.push("failed tests block phase claim");
  if (i.claimedState !== "implemented" && i.testsPassed === 0) r.push("tested/integrated claim requires passing tests");
  if (!nonEmptyStrings(i.evidenceRefs)) r.push("evidence references required");
  if (!i.rollback.trim()) r.push("rollback procedure required");
  if (!independent(i.producerId, i.verifierId)) r.push("SENTINEL verifier must be non-empty and independent of producer");
  if (i.claimedState === "live_verified" && (!i.externalReadbackRef || i.synthetic))
    r.push("live_verified requires non-synthetic external readback");
  return verdict(r, r.length ? "independent SENTINEL verification" : undefined);
}

export interface BrandWorkspace { id: string; validated: boolean; paused: boolean; existingIdPreserved: boolean }
/** Fixed authorized target (QA72 P1): callers cannot lower it to pass with
 * fewer brands, and every workspace must resolve to a canonical, active,
 * owner-validated identity — invented or paused brands never count. */
export const OMNI18_BRAND_TARGET = 12;
export function brandWorkspacesGate(input: { brands: BrandWorkspace[]; target?: number | undefined }): GateVerdict {
  const r: string[] = [];
  if (input.target !== undefined && input.target !== OMNI18_BRAND_TARGET)
    r.push(`brand target is fixed at ${OMNI18_BRAND_TARGET}; caller-supplied target rejected`);
  if (!Array.isArray(input.brands)) return verdict(["brands array required"], "owner brand validation");
  const ids = input.brands.map((b) => String(b?.id ?? "").trim().toLowerCase());
  if (new Set(ids).size !== ids.length) r.push("duplicate brand workspace IDs");
  for (const b of input.brands) {
    const identity = resolveBrandIdentity(String(b?.id ?? ""), "factory");
    if (!identity.allowed) r.push(`brand ${String(b?.id ?? "")}: ${identity.reason}`);
    if (b?.validated !== true) r.push(`brand ${String(b?.id ?? "")}: not owner-validated`);
    if (b?.paused !== false) r.push(`brand ${String(b?.id ?? "")}: paused brands cannot be activated`);
    if (b?.existingIdPreserved !== true) r.push("existing business IDs must be preserved");
  }
  const validated = input.brands.filter((b) => b?.validated === true &&
    resolveBrandIdentity(String(b?.id ?? ""), "factory").allowed).length;
  if (validated < OMNI18_BRAND_TARGET)
    r.push(`only ${validated}/${OMNI18_BRAND_TARGET} brand workspaces owner-validated and active; unvalidated brands must not be created or activated`);
  if (input.brands.length > OMNI18_BRAND_TARGET) r.push("brand workspace count exceeds authorized target");
  return verdict([...new Set(r)], validated < OMNI18_BRAND_TARGET ? "owner brand validation" : undefined);
}

export function digitalProductFactoryGate(i: {
  businessId: string; marketEvidenceRefs: string[]; originalOrLicensed: boolean;
  packageSha256: string; producerId: string; qaVerifierId: string; qaScore: number;
  criticalDefects: number; priceVerified: boolean; funnelExact: boolean;
  fulfillmentReadback: boolean; refundAndSupportReady: boolean; trafficRequested: boolean;
}): GateVerdict {
  const r: string[] = [];
  const identity = resolveBrandIdentity(i.businessId, "factory");
  if (!identity.allowed) r.push(`business identity: ${identity.reason}`);
  if (!nonEmptyStrings(i.marketEvidenceRefs)) r.push("market research evidence required");
  if (!i.originalOrLicensed) r.push("originality/license evidence required");
  if (!/^[0-9a-f]{64}$/i.test(i.packageSha256)) r.push("exact package SHA-256 required");
  if (!independent(i.producerId, i.qaVerifierId)) r.push("independent QA verifier must be non-empty and differ from producer");
  if (!boundedScore(i.qaScore) || !boundedCount(i.criticalDefects))
    r.push("qaScore must be 0-100 and criticalDefects a bounded non-negative integer");
  else if (i.qaScore <= 96 || i.criticalDefects > 0) r.push("flagship product QA must be >96 with zero critical defects");
  if (!i.priceVerified) r.push("market-payable price must be verified");
  if (!i.funnelExact) r.push("funnel promise must match exact delivered package");
  if (!i.fulfillmentReadback) r.push("verified fulfillment readback required");
  if (!i.refundAndSupportReady) r.push("refund/support journey required");
  if (i.trafficRequested && r.length) r.push("no traffic to uncertified product");
  return verdict(r, r.length ? "product certification" : undefined);
}

export function youtubeMediaFactoryGate(i: {
  businessId: string;
  format: "short" | "long" | "documentary" | "educational" | "character" | "cinematic";
  rightsVerified: boolean; storyPlan: boolean; startEndFrames: boolean;
  stillScore: number; criticalDefects: number; producerId: string; scorerId: string;
  voiceLocked: boolean; estimateApproved: boolean; exactBatchApproved: boolean;
  oauthReadback: boolean; analyticsReadback: boolean; monetizationVerified: boolean;
  publishRequested: boolean;
}): GateVerdict {
  const r: string[] = [];
  const identity = resolveBrandIdentity(i.businessId, "social");
  if (!identity.allowed) r.push(`business identity: ${identity.reason}`);
  if (!["short","long","documentary","educational","character","cinematic"].includes(i.format))
    r.push("unknown media format");
  if (!i.rightsVerified) r.push("original/licensed rights evidence required");
  if (!i.storyPlan || !i.startEndFrames) r.push("story plan and start/end frames required before generation");
  if (!boundedScore(i.stillScore) || !boundedCount(i.criticalDefects))
    r.push("stillScore must be 0-100 and criticalDefects a bounded non-negative integer");
  else if (i.stillScore <= 96 || i.criticalDefects > 0) r.push("flagship stills must score >96 with zero critical defects");
  if (!independent(i.producerId, i.scorerId)) r.push("independent scorer must be non-empty and differ from producer");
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
  if (!independent(i.producerId, i.verifierId)) r.push("SENTINEL verifier must be non-empty and independently verify");
  if (!i.durableState) r.push("durable execution state required");
  if (!i.scopedPermission) r.push("scoped permission required");
  if (!i.authenticatedWorker) r.push("authenticated worker required");
  if (!i.idempotencyKey.trim()) r.push("idempotency key required");
  if (!boundedCount(i.retryAttempts) || !Number.isInteger(i.maxRetries) ||
      i.maxRetries < 0 || i.maxRetries > 3 || i.retryAttempts > i.maxRetries)
    r.push("bounded retry policy required");
  if ((i.estimatedCostUsd !== null && !boundedMoney(i.estimatedCostUsd)) ||
      !boundedMoney(i.spentTodayUsd) || !boundedMoney(i.reservedUsd) || !boundedMoney(i.prepaidBalanceUsd))
    r.push("cost amounts must be finite, non-negative and bounded");
  if (!i.evidenceRef.trim()) r.push("evidence record required");
  if (!i.rollback.trim()) r.push("rollback required");
  // QA72 P1: build the charge input field-by-field so a smuggled capUsd
  // (or any other extra key) can never raise the USD 5/day ceiling.
  r.push(...providerChargeGate({
    estimatedCostUsd: i.estimatedCostUsd, spentTodayUsd: i.spentTodayUsd,
    reservedUsd: i.reservedUsd, prepaidBalanceUsd: i.prepaidBalanceUsd,
    autoTopUp: i.autoTopUp,
  }).reasons);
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
  if (!["factory","social","read"].includes(purpose))
    return { allowed:false, reason:"unknown identity purpose", identity:null };
  if (typeof businessId !== "string" || !businessId.trim())
    return { allowed:false, reason:"business id required", identity:null };
  const id = businessId.trim().toLowerCase();
  if (isIsolatedBusiness(id)) return { allowed:false, reason:"isolated business excluded", identity:null };
  const identity = BRAND_IDENTITY_MAP.find((b) => b.businessId === id) ?? null;
  if (!identity) return { allowed:false, reason:"business not owner-validated in canonical DNA registry", identity:null };
  if (identity.status === "paused" && purpose !== "read")
    return { allowed:false, reason:"business paused until owner unpause", identity };
  return { allowed:true, reason:"canonical DNA identity resolved", identity };
}

/* ------------------------------------------------------------------ *
 * QA72 P1 strict runtime schemas for POST /v1/enterprise/omni18/evaluate.
 * Unknown keys are rejected (.strict), enums/bounds/non-empty verifier and
 * scorer IDs are enforced at the boundary, and a smuggled capUsd is stripped
 * before validation so it can never raise the USD 5/day ceiling. The gates
 * above re-check the same invariants for direct (non-HTTP) callers.
 * ------------------------------------------------------------------ */
const nonEmpty = z.string().trim().min(1).max(500);
const actorId = z.string().trim().min(1).max(120);
const stringList = z.array(nonEmpty).max(200);
const score = z.number().finite().min(0).max(100);
const count = z.number().int().min(0).max(1_000_000);
const money = z.number().finite().min(0).max(1_000_000);

export const PhaseEvidenceInputSchema = z.object({
  phaseId: z.number().int().min(1).max(18),
  branch: nonEmpty, commitSha: z.string().regex(/^[0-9a-f]{7,40}$/i),
  filesChanged: stringList.min(1), reusedModules: stringList.min(1),
  migrations: stringList, testsPassed: count, testsFailed: count,
  evidenceRefs: stringList.min(1), blockers: stringList, rollback: nonEmpty,
  producerId: actorId, verifierId: actorId,
  claimedState: z.enum(["implemented", "tested", "integrated", "sandbox_verified", "live_verified"]),
  externalReadbackRef: nonEmpty.optional(), synthetic: z.boolean(),
}).strict();

export const BrandWorkspacesInputSchema = z.object({
  brands: z.array(z.object({
    id: actorId, validated: z.boolean(), paused: z.boolean(),
    existingIdPreserved: z.boolean(),
  }).strict()).max(64),
  // Fixed at 12: a caller-supplied lower target is a validation error.
  target: z.literal(OMNI18_BRAND_TARGET).optional(),
}).strict();

export const DigitalProductFactoryInputSchema = z.object({
  businessId: actorId, marketEvidenceRefs: stringList.min(1),
  originalOrLicensed: z.boolean(),
  packageSha256: z.string().regex(/^[0-9a-f]{64}$/i),
  producerId: actorId, qaVerifierId: actorId, qaScore: score,
  criticalDefects: count, priceVerified: z.boolean(), funnelExact: z.boolean(),
  fulfillmentReadback: z.boolean(), refundAndSupportReady: z.boolean(),
  trafficRequested: z.boolean(),
}).strict();

export const YoutubeMediaFactoryInputSchema = z.object({
  businessId: actorId,
  format: z.enum(["short", "long", "documentary", "educational", "character", "cinematic"]),
  rightsVerified: z.boolean(), storyPlan: z.boolean(), startEndFrames: z.boolean(),
  stillScore: score, criticalDefects: count, producerId: actorId, scorerId: actorId,
  voiceLocked: z.boolean(), estimateApproved: z.boolean(), exactBatchApproved: z.boolean(),
  oauthReadback: z.boolean(), analyticsReadback: z.boolean(),
  monetizationVerified: z.boolean(), publishRequested: z.boolean(),
}).strict();

const UnifiedExecutionObjectSchema = z.object({
  authority: z.literal("NEXUS"), producerId: actorId, verifierId: actorId,
  durableState: z.boolean(), scopedPermission: z.boolean(),
  authenticatedWorker: z.boolean(), idempotencyKey: nonEmpty,
  retryAttempts: count, maxRetries: z.number().int().min(0).max(3),
  evidenceRef: nonEmpty, rollback: nonEmpty,
  estimatedCostUsd: money.nullable(), spentTodayUsd: money, reservedUsd: money,
  prepaidBalanceUsd: money, autoTopUp: z.boolean(),
}).strict();
/** capUsd is stripped (never honored, never an error) before strict checks. */
export const UnifiedExecutionInputSchema = z.preprocess((value) => {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const copy = { ...(value as Record<string, unknown>) };
    delete copy.capUsd;
    return copy;
  }
  return value;
}, UnifiedExecutionObjectSchema);

const evaluateBranch = <G extends string, S extends z.ZodTypeAny>(gate: G, input: S) =>
  z.object({ gate: z.literal(gate), business: actorId.optional(), input }).strict();

export const Omni18EvaluateBodySchema = z.discriminatedUnion("gate", [
  evaluateBranch("phase_evidence", PhaseEvidenceInputSchema),
  evaluateBranch("brand_workspaces", BrandWorkspacesInputSchema),
  evaluateBranch("digital_product_factory", DigitalProductFactoryInputSchema),
  evaluateBranch("youtube_media_factory", YoutubeMediaFactoryInputSchema),
  evaluateBranch("unified_execution", UnifiedExecutionInputSchema),
]);
export type Omni18EvaluateBody = z.infer<typeof Omni18EvaluateBodySchema>;
