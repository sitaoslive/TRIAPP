// Priorities 6-15 unified control plane (2026-12-25).
// One deterministic gate layer over existing modules: APEX/Hermes/OmniRoute,
// autonomous engineering, JARVIS, Creative/social, commercial, 12 businesses,
// Contabo/production and GitHub certification. It never executes side
// effects; it decides fail-closed and names the exact owner gate. Existing
// engines (financial governor, NEXUS, cinema, commerce-readiness) stay the
// executors — this module is the SENTINEL-style independent check on top.
import { z } from "zod";

export type PriorityStatus = "verified" | "partial" | "blocked";

export interface PriorityRecord {
  id: number;
  name: string;
  severity: "critical" | "high";
  status: PriorityStatus;
  evidence: string;
  blocker: string;
  ownerGate?: string;
  nextAction: string;
}

/** Honest registry as of main c123226 (2026-12-25); revenue USD 0, production NO-GO. */
export const PRIORITIES_6_15: PriorityRecord[] = [
  { id: 6, name: "APEX executive intelligence", severity: "high", status: "partial",
    evidence: "apex-executive-engine + enterprise missions merged; staging ready/DB up 2026-12-25",
    blocker: "no live model transport commissioned with cost readback",
    ownerGate: "secret drawer + provider authorization",
    nextAction: "commission one free-first lane, record cost readback" },
  { id: 7, name: "OmniRoute and Hermes", severity: "high", status: "partial",
    evidence: "hermes-router/session + model-routing + qwen4 exact-id guard in main",
    blocker: "Qwen4 revision/endpoint unverified; paid fallback correctly off",
    ownerGate: "pinned revision + authorized endpoint",
    nextAction: "pin Qwen/Qwen4-35B-A3B revision, verify free route" },
  { id: 8, name: "Autonomous software engineering", severity: "high", status: "partial",
    evidence: "NEXUS leases/fencing/DLQ + mission pause/resume/cancel/recover (#123) + Skill Factory (#125)",
    blocker: "no unattended soak proof; producer!=scorer enforced by gate below",
    nextAction: "24h soak on staging with recovery drill" },
  { id: 9, name: "JARVIS and native TRI", severity: "high", status: "partial",
    evidence: "Jarvis V7.1 creative panel (#127) + reconnect fix (#128); /jarvis/ 200 staging",
    blocker: "Samsung physical acceptance NC-02 pending; no DNS/Tunnel/VAPID",
    ownerGate: "Samsung wow verdict",
    nextAction: "owner recheck on device, then tunnel decision" },
  { id: 10, name: "Creative Studio", severity: "high", status: "partial",
    evidence: "cinema pipeline + image/video production gate in main; best MAP hero N1 92/100",
    blocker: "no hero >96 flagship; publisher dispatch gated below",
    ownerGate: "exact batch approval",
    nextAction: "fix sent heroes until independent >96 with zero criticals" },
  { id: 11, name: "Social media automation", severity: "high", status: "partial",
    evidence: "GHL Social Planner adapter approval-gated/idempotent; MAP-only posts scheduled",
    blocker: "dispatch must pass creative gate + exact batch (enforced below)",
    ownerGate: "exact batch approval per publish",
    nextAction: "wire dispatch only through creativeSocialGate" },
  { id: 12, name: "Commercial infrastructure", severity: "high", status: "partial",
    evidence: "genuine-customer proof + provider/gateway reconciliation (#122); Stripe live USD 0",
    blocker: "TO START uncertified (independent QA 81/100 NO-GO), no traffic, no genuine customer yet",
    ownerGate: "certification + traffic decision",
    nextAction: "fix TO START, independent re-score, attachment readback" },
  { id: 13, name: "All 12 business integrations", severity: "high", status: "blocked",
    evidence: "8 canonical business lanes in main (5 active, 3 paused); no unvalidated brand created",
    blocker: "4 target brands unvalidated; Atomé/LEX/personal permanently isolated",
    ownerGate: "brand validation per business",
    nextAction: "owner validates each target brand before creation/activation" },
  { id: 14, name: "Contabo and production infrastructure", severity: "critical", status: "blocked",
    evidence: "Render staging live/ready; Contabo verified 2026-12-22 then host-key failure",
    blocker: "SSH host-key unverified — never blind-accept; Render Free sleeps",
    ownerGate: "out-of-band fingerprint + renewal 2027-01-20 decision",
    nextAction: "verify fingerprint out-of-band, pin deliberately, backup check" },
  { id: 15, name: "GitHub reconciliation and certification", severity: "critical", status: "partial",
    evidence: "main c123226 staging-deployed exact; open PRs 0 after #141; full regression green",
    blocker: "no branch protection/tag verified; production NO-GO",
    ownerGate: "branch protection + production GO",
    nextAction: "protect main, tag only after certification gates pass" },
];

export interface GateVerdict { allowed: boolean; reasons: string[]; ownerGate?: string }
const deny = (reasons: string[], ownerGate?: string): GateVerdict =>
  ({ allowed: false, reasons, ...(ownerGate ? { ownerGate } : {}) });
const allow = (): GateVerdict => ({ allowed: true, reasons: [] });

/** Canonical isolation check: fold every non-alphanumeric run to one
 * separator, strip edge separators, and prefix-deny isolated worlds so
 * "LEX_SUPREME_COLOMBIA", " Atomé Design ", "lex.supreme", "lex--foo"
 * and "personal-foo" cannot slip past. */
export const normalizeBusinessId = (id: unknown): string =>
  typeof id === "string"
    ? id.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    : "";
export const isIsolatedBusiness = (id: string): boolean => {
  const normalized = normalizeBusinessId(id);
  return ["atome", "lex", "personal"].some((prefix) =>
    normalized === prefix || normalized.startsWith(`${prefix}-`));
};
const nonEmptyId = (id: unknown): id is string =>
  typeof id === "string" && id.trim().length > 0;
const sameActor = (a: unknown, b: unknown): boolean =>
  !nonEmptyId(a) || !nonEmptyId(b) || normalizeBusinessId(a) === normalizeBusinessId(b);
const stringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every(nonEmptyId);

/** Provider charging: $5/day prepaid cap, unknown cost is never zero. */
export function providerChargeGate(input: {
  estimatedCostUsd: number | null; spentTodayUsd: number; reservedUsd: number;
  prepaidBalanceUsd: number; autoTopUp: boolean; capUsd?: number | undefined;
}): GateVerdict {
  const cap = input.capUsd ?? 5;
  const reasons: string[] = [];
  // QA72 P1: a caller-supplied cap can only lower the authorized USD 5/day
  // ceiling, never raise it; negative/non-finite amounts cannot offset spend.
  if (!Number.isFinite(cap) || cap < 0 || cap > 5)
    reasons.push("capUsd cannot exceed the authorized USD 5/day ceiling");
  for (const [name, value] of [["spentTodayUsd", input.spentTodayUsd],
    ["reservedUsd", input.reservedUsd], ["prepaidBalanceUsd", input.prepaidBalanceUsd]] as const)
    if (!Number.isFinite(value) || value < 0) reasons.push(`${name} must be finite and non-negative`);
  if (input.estimatedCostUsd === null || !Number.isFinite(input.estimatedCostUsd) || input.estimatedCostUsd < 0)
    reasons.push("unknown provider cost fails closed (never zero)");
  if (input.autoTopUp) reasons.push("auto top-up violates prepaid-only policy");
  const total = input.spentTodayUsd + input.reservedUsd + (input.estimatedCostUsd ?? 0);
  if (Number.isFinite(cap) && total > cap) reasons.push(`daily total ${total.toFixed(2)} exceeds cap ${cap.toFixed(2)}`);
  if ((input.estimatedCostUsd ?? 0) > input.prepaidBalanceUsd)
    reasons.push("estimated cost exceeds prepaid balance");
  return reasons.length ? deny(reasons, "spend above cap / paid plan") : allow();
}

/** SENTINEL settlement verification: independent, synthetic never revenue. */
export function sentinelSettlementGate(input: {
  producerId: string; verifierId: string; claimedUsd: number; settledUsd: number;
  synthetic: boolean; duplicateIds: string[]; mismatchedIds: string[];
}): GateVerdict {
  const reasons: string[] = [];
  if (sameActor(input.producerId, input.verifierId))
    reasons.push("SENTINEL verifier must differ from producer");
  if (!Number.isFinite(input.claimedUsd) || input.claimedUsd < 0 ||
      !Number.isFinite(input.settledUsd) || input.settledUsd < 0)
    reasons.push("claimed/settled USD must be finite and non-negative");
  if (typeof input.synthetic !== "boolean") reasons.push("synthetic must be boolean");
  if (!stringArray(input.duplicateIds) || !stringArray(input.mismatchedIds))
    reasons.push("duplicate/mismatched ids must be string arrays");
  if (input.synthetic) reasons.push("synthetic/test settlement is never revenue");
  if (input.claimedUsd > input.settledUsd)
    reasons.push("claimed revenue capped at reconciled settlement");
  if (Array.isArray(input.duplicateIds) && input.duplicateIds.length) reasons.push(`duplicate settlement ids: ${input.duplicateIds.join(",")}`);
  if (Array.isArray(input.mismatchedIds) && input.mismatchedIds.length) reasons.push(`mismatched settlement ids: ${input.mismatchedIds.join(",")}`);
  return reasons.length ? deny(reasons) : allow();
}

/** NEXUS recovery: reclaim only expired leases, fencing token must advance. */
export function nexusRecoveryGate(input: {
  leaseExpiresAtMs: number; nowMs: number; attempts: number; maxAttempts: number;
  currentFencingToken: number; proposedFencingToken: number; heartbeatAgeMs: number;
}): GateVerdict {
  const reasons: string[] = [];
  if (![input.leaseExpiresAtMs, input.nowMs, input.attempts, input.maxAttempts,
    input.currentFencingToken, input.proposedFencingToken, input.heartbeatAgeMs]
    .every((n) => Number.isFinite(n)))
    reasons.push("recovery evidence must be finite numbers");
  if (!Number.isInteger(input.attempts) || input.attempts < 0 ||
      !Number.isInteger(input.maxAttempts) || input.maxAttempts < 1)
    reasons.push("attempt bounds must be non-negative integers with maxAttempts >= 1");
  if (input.leaseExpiresAtMs > input.nowMs) reasons.push("lease still valid; recovery would double-execute");
  if (input.attempts >= input.maxAttempts) reasons.push("attempts exhausted; route to DLQ, not retry");
  if (input.proposedFencingToken <= input.currentFencingToken)
    reasons.push("fencing token must strictly advance");
  if (input.heartbeatAgeMs < 0) reasons.push("negative heartbeat age is invalid evidence");
  return reasons.length ? deny(reasons) : allow();
}

/** APEX -> Hermes/OmniRoute dispatch: free-first, exact Qwen4, isolation. */
export function apexHermesDispatchGate(input: {
  businessId: string; modelId: string; routeCost: "free" | "included" | "paid";
  paidFallbackAuthorized: boolean; agentId: string; skillIds: string[];
  registeredAgentIds: string[]; registeredSkillIds: string[];
}): GateVerdict {
  const reasons: string[] = [];
  if (!nonEmptyId(input.businessId) || !nonEmptyId(input.modelId) || !nonEmptyId(input.agentId))
    reasons.push("business/model/agent ids must be non-empty");
  if (!["free", "included", "paid"].includes(input.routeCost) ||
      typeof input.paidFallbackAuthorized !== "boolean")
    reasons.push("route cost/paid authorization evidence invalid");
  if (!stringArray(input.skillIds) || !stringArray(input.registeredAgentIds) ||
      !stringArray(input.registeredSkillIds))
    reasons.push("agent/skill registries must be string arrays");
  if (isIsolatedBusiness(input.businessId))
    reasons.push("isolated business (Atomé/LEX/personal) never enters Trinity dispatch");
  if (typeof input.modelId === "string" && /qwen/i.test(input.modelId) && input.modelId !== "Qwen/Qwen4-35B-A3B")
    reasons.push("Qwen substitution rejected; exact Qwen/Qwen4-35B-A3B only");
  if (input.routeCost === "paid" && !input.paidFallbackAuthorized)
    reasons.push("paid inference requires explicit owner authorization (free-first)");
  if (Array.isArray(input.registeredAgentIds) && !input.registeredAgentIds.includes(input.agentId))
    reasons.push("unregistered agent; consolidate into agent registry first");
  const skillIds = Array.isArray(input.skillIds) ? input.skillIds : [];
  const dupes = skillIds.filter((s, i) => skillIds.indexOf(s) !== i);
  if (dupes.length) reasons.push(`duplicate skills in dispatch: ${[...new Set(dupes)].join(",")}`);
  const unknown = skillIds.filter((s) => !(Array.isArray(input.registeredSkillIds) && input.registeredSkillIds.includes(s)));
  if (unknown.length) reasons.push(`unregistered skills: ${unknown.join(",")}`);
  return reasons.length ? deny(reasons, "paid inference / provider authorization") : allow();
}

/** Creative/social publish gate: >=92 / flagship >96, exact batch, MAP-only. */
export function creativeSocialGate(input: {
  businessId: string; qaScore: number; flagship: boolean; criticalDefects: number;
  producerId: string; scorerId: string; exactBatchApproved: boolean;
  caption: string; productCertified: boolean;
}): GateVerdict {
  const reasons: string[] = [];
  if (!nonEmptyId(input.businessId) || typeof input.caption !== "string")
    reasons.push("business id and caption evidence required");
  if (!Number.isFinite(input.qaScore) || input.qaScore < 0 || input.qaScore > 100)
    reasons.push("QA score must be finite and within 0..100");
  if (!Number.isInteger(input.criticalDefects) || input.criticalDefects < 0)
    reasons.push("critical defects must be a non-negative integer");
  if (typeof input.flagship !== "boolean" || typeof input.exactBatchApproved !== "boolean" ||
      typeof input.productCertified !== "boolean")
    reasons.push("flagship/batch/product-certification evidence must be boolean");
  if (isIsolatedBusiness(input.businessId)) reasons.push("isolated business cannot publish via Trinity social");
  const canonicalBusinesses = new Set([
    "trinity-studio", "trinity-to-start", "trinity-action-lab",
    "affiliate-highlevel", "affiliate-beehiiv", "petwise",
    "telegram-course", "the-unqualified",
  ]);
  if (!canonicalBusinesses.has(normalizeBusinessId(input.businessId)))
    reasons.push("business not owner-validated in canonical registry");
  const floor = input.flagship ? 97 : 92; // Dani flagship law: strictly above 96
  if (input.qaScore < floor) reasons.push(`QA ${input.qaScore} below ${floor} floor`);
  if (input.criticalDefects > 0) reasons.push("critical defects block publish");
  if (sameActor(input.producerId, input.scorerId))
    reasons.push("independent scorer required (producer != scorer)");
  if (!input.exactBatchApproved) reasons.push("exact batch approval required");
  if (normalizeBusinessId(input.businessId) === "trinity-to-start" && !input.productCertified
      && typeof input.caption === "string" && /(\$\s?\d|buy|checkout|store|shop now|order now)/i.test(input.caption))
    reasons.push("uncertified TO START is MAP-only: no price/store/buy CTA, no traffic");
  return reasons.length ? deny(reasons, "exact batch approval") : allow();
}

/** 12-business integration gate: only validated, non-paused, non-isolated. */
export function businessIntegrationGate(input: {
  businessId: string; validatedBusinessIds: string[]; pausedBusinessIds: string[];
}): GateVerdict {
  if (isIsolatedBusiness(input.businessId))
    return deny(["isolated business stays independent"], "owner isolation rule");
  if (!nonEmptyId(input.businessId) || !stringArray(input.validatedBusinessIds) ||
      !stringArray(input.pausedBusinessIds))
    return deny(["business integration evidence invalid"], "brand validation");
  if (input.pausedBusinessIds.map(normalizeBusinessId).includes(normalizeBusinessId(input.businessId)))
    return deny(["business TITAN-paused until first verified sale"], "unpause decision");
  if (!input.validatedBusinessIds.map(normalizeBusinessId).includes(normalizeBusinessId(input.businessId)))
    return deny(["business not validated in main (draft brands do not integrate)"], "brand validation");
  return allow();
}

/** Contabo/production + GitHub certification gate. */
export function certificationGate(input: {
  contaboHostKeyVerifiedOutOfBand: boolean; ciGreenExactHead: boolean;
  stagingSmokePassed: boolean; branchProtectionVerified: boolean;
  releaseTag: string | null; ownerProductionGo: boolean; openP0: number;
}): GateVerdict {
  const reasons: string[] = [];
  if (![input.contaboHostKeyVerifiedOutOfBand, input.ciGreenExactHead,
    input.stagingSmokePassed, input.branchProtectionVerified, input.ownerProductionGo]
    .every((v) => typeof v === "boolean"))
    reasons.push("certification evidence must be boolean, never truthy strings");
  if (!Number.isInteger(input.openP0) || input.openP0 < 0)
    reasons.push("openP0 must be a non-negative integer");
  if (input.releaseTag !== null && !nonEmptyId(input.releaseTag))
    reasons.push("release tag must be non-empty or null");
  if (!input.contaboHostKeyVerifiedOutOfBand)
    reasons.push("Contabo host-key unverified; never blind-accept");
  if (!input.ciGreenExactHead) reasons.push("CI must be green on exact head");
  if (!input.stagingSmokePassed) reasons.push("staging smoke on exact commit required");
  if (!input.branchProtectionVerified) reasons.push("branch protection unverified");
  if (!nonEmptyId(input.releaseTag)) reasons.push("no release tag");
  if (input.openP0 > 0) reasons.push(`${input.openP0} open P0 blockers`);
  if (!input.ownerProductionGo) reasons.push("owner production GO required");
  return reasons.length ? deny(reasons, "production GO") : allow();
}

export function prioritiesSummary(): {
  total: number; verified: number; partial: number; blocked: number;
  productionGo: boolean; revenueUsd: 0; records: PriorityRecord[];
} {
  const count = (s: PriorityStatus) => PRIORITIES_6_15.filter((p) => p.status === s).length;
  return {
    total: PRIORITIES_6_15.length, verified: count("verified"),
    partial: count("partial"), blocked: count("blocked"),
    productionGo: false, revenueUsd: 0, records: PRIORITIES_6_15,
  };
}


/* Strict HTTP boundary: JSON strings are never coerced into gate evidence. */
const id = z.string().trim().min(1).max(200);
const idList = z.array(id).max(500);
const money = z.number().finite().min(0).max(1_000_000);
const branch = <Gate extends string, Input extends z.ZodTypeAny>(gate: Gate, input: Input) =>
  z.object({ gate: z.literal(gate), business: id.optional(), input }).strict();
export const PrioritiesEvaluateBodySchema = z.discriminatedUnion("gate", [
  branch("provider_charge", z.object({
    estimatedCostUsd: money.nullable(), spentTodayUsd: money, reservedUsd: money,
    prepaidBalanceUsd: money, autoTopUp: z.boolean(),
    capUsd: z.number().finite().min(0).max(5).optional(),
  }).strict()),
  branch("sentinel_settlement", z.object({
    producerId: id, verifierId: id, claimedUsd: money, settledUsd: money,
    synthetic: z.boolean(), duplicateIds: idList, mismatchedIds: idList,
  }).strict()),
  branch("nexus_recovery", z.object({
    leaseExpiresAtMs: z.number().finite(), nowMs: z.number().finite(),
    attempts: z.number().int().min(0), maxAttempts: z.number().int().min(1),
    currentFencingToken: z.number().int().min(0),
    proposedFencingToken: z.number().int().min(0),
    heartbeatAgeMs: z.number().finite().min(0),
  }).strict()),
  branch("apex_hermes_dispatch", z.object({
    businessId: id, modelId: id, routeCost: z.enum(["free", "included", "paid"]),
    paidFallbackAuthorized: z.boolean(), agentId: id, skillIds: idList,
    registeredAgentIds: idList, registeredSkillIds: idList,
  }).strict()),
  branch("creative_social", z.object({
    businessId: id, qaScore: z.number().finite().min(0).max(100),
    flagship: z.boolean(), criticalDefects: z.number().int().min(0),
    producerId: id, scorerId: id, exactBatchApproved: z.boolean(),
    caption: z.string().max(10_000), productCertified: z.boolean(),
  }).strict()),
  branch("business_integration", z.object({
    businessId: id, validatedBusinessIds: idList, pausedBusinessIds: idList,
  }).strict()),
  branch("certification", z.object({
    contaboHostKeyVerifiedOutOfBand: z.boolean(), ciGreenExactHead: z.boolean(),
    stagingSmokePassed: z.boolean(), branchProtectionVerified: z.boolean(),
    releaseTag: id.nullable(), ownerProductionGo: z.boolean(),
    openP0: z.number().int().min(0),
  }).strict()),
]);
export type PrioritiesEvaluateBody = z.infer<typeof PrioritiesEvaluateBodySchema>;
