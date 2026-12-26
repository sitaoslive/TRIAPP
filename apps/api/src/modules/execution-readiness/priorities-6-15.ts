// Priorities 6-15 unified control plane (2026-12-25).
// One deterministic gate layer over existing modules: APEX/Hermes/OmniRoute,
// autonomous engineering, JARVIS, Creative/social, commercial, 12 businesses,
// Contabo/production and GitHub certification. It never executes side
// effects; it decides fail-closed and names the exact owner gate. Existing
// engines (financial governor, NEXUS, cinema, commerce-readiness) stay the
// executors — this module is the SENTINEL-style independent check on top.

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

/** Honest registry at main 8c73e2d; revenue USD 0, production NO-GO. */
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
    evidence: "cinema pipeline + creative QA in main; MAP heroes v3 scored 0/3 >=92",
    blocker: "no hero >=92 validation / >96 flagship; publisher dispatch gated below",
    ownerGate: "exact batch approval",
    nextAction: "redo heroes until independent >=92" },
  { id: 11, name: "Social media automation", severity: "high", status: "partial",
    evidence: "GHL Social Planner adapter approval-gated/idempotent; MAP-only posts scheduled",
    blocker: "dispatch must pass creative gate + exact batch (enforced below)",
    ownerGate: "exact batch approval per publish",
    nextAction: "wire dispatch only through creativeSocialGate" },
  { id: 12, name: "Commercial infrastructure", severity: "high", status: "partial",
    evidence: "genuine-customer proof + provider/gateway reconciliation (#122); Stripe live USD 0",
    blocker: "TO START uncertified (QA 61/100), no traffic, no genuine customer yet",
    ownerGate: "certification + traffic decision",
    nextAction: "fix TO START, independent re-score, attachment readback" },
  { id: 13, name: "All 12 business integrations", severity: "high", status: "blocked",
    evidence: "8 businesses with 17-file DNA in main; 12-brand portfolio draft PR #113",
    blocker: "4 brands unvalidated; Atomé/LEX/personal permanently isolated",
    ownerGate: "brand validation per business",
    nextAction: "rescope #113, merge only validated brands CI-green" },
  { id: 14, name: "Contabo and production infrastructure", severity: "critical", status: "blocked",
    evidence: "Render staging live/ready; Contabo verified 2026-12-22 then host-key failure",
    blocker: "SSH host-key unverified — never blind-accept; Render Free sleeps",
    ownerGate: "out-of-band fingerprint + renewal 2027-01-20 decision",
    nextAction: "verify fingerprint out-of-band, pin deliberately, backup check" },
  { id: 15, name: "GitHub reconciliation and certification", severity: "critical", status: "partial",
    evidence: "main 8c73e2d CI-green merges through #128; open #113/#129 + dependabot",
    blocker: "no branch protection/tag verified; stale dependabot; production NO-GO",
    ownerGate: "branch protection + production GO",
    nextAction: "close superseded, regenerate dependabot, protect main" },
];

export interface GateVerdict { allowed: boolean; reasons: string[]; ownerGate?: string }
const deny = (reasons: string[], ownerGate?: string): GateVerdict =>
  ({ allowed: false, reasons, ...(ownerGate ? { ownerGate } : {}) });
const allow = (): GateVerdict => ({ allowed: true, reasons: [] });

const ISOLATED = new Set(["atome", "atome-design", "atomé", "atomé-design", "lex", "lex-supreme-colombia", "personal", "personal-hq"]);
/** Canonical isolation check (QA72 P1): normalize case/space/underscore
 * variants so "LEX_SUPREME_COLOMBIA" or " Atomé Design " cannot slip past. */
export const isIsolatedBusiness = (id: string): boolean =>
  typeof id === "string" && ISOLATED.has(id.trim().toLowerCase().replace(/[\s_]+/g, "-"));

/** Provider charging: $5/day prepaid cap, unknown cost is never zero. */
export function providerChargeGate(input: {
  estimatedCostUsd: number | null; spentTodayUsd: number; reservedUsd: number;
  prepaidBalanceUsd: number; autoTopUp: boolean; capUsd?: number;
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
  if (!input.verifierId || input.verifierId === input.producerId)
    reasons.push("SENTINEL verifier must differ from producer");
  if (input.synthetic) reasons.push("synthetic/test settlement is never revenue");
  if (input.claimedUsd > input.settledUsd)
    reasons.push("claimed revenue capped at reconciled settlement");
  if (input.duplicateIds.length) reasons.push(`duplicate settlement ids: ${input.duplicateIds.join(",")}`);
  if (input.mismatchedIds.length) reasons.push(`mismatched settlement ids: ${input.mismatchedIds.join(",")}`);
  return reasons.length ? deny(reasons) : allow();
}

/** NEXUS recovery: reclaim only expired leases, fencing token must advance. */
export function nexusRecoveryGate(input: {
  leaseExpiresAtMs: number; nowMs: number; attempts: number; maxAttempts: number;
  currentFencingToken: number; proposedFencingToken: number; heartbeatAgeMs: number;
}): GateVerdict {
  const reasons: string[] = [];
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
  if (isIsolatedBusiness(input.businessId))
    reasons.push("isolated business (Atomé/LEX/personal) never enters Trinity dispatch");
  if (/qwen/i.test(input.modelId) && input.modelId !== "Qwen/Qwen4-35B-A3B")
    reasons.push("Qwen substitution rejected; exact Qwen/Qwen4-35B-A3B only");
  if (input.routeCost === "paid" && !input.paidFallbackAuthorized)
    reasons.push("paid inference requires explicit owner authorization (free-first)");
  if (!input.registeredAgentIds.includes(input.agentId))
    reasons.push("unregistered agent; consolidate into agent registry first");
  const dupes = input.skillIds.filter((s, i) => input.skillIds.indexOf(s) !== i);
  if (dupes.length) reasons.push(`duplicate skills in dispatch: ${[...new Set(dupes)].join(",")}`);
  const unknown = input.skillIds.filter((s) => !input.registeredSkillIds.includes(s));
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
  if (isIsolatedBusiness(input.businessId)) reasons.push("isolated business cannot publish via Trinity social");
  const floor = input.flagship ? 97 : 92; // Dani flagship law: strictly above 96
  if (input.qaScore < floor) reasons.push(`QA ${input.qaScore} below ${floor} floor`);
  if (input.criticalDefects > 0) reasons.push("critical defects block publish");
  if (!input.scorerId || input.scorerId === input.producerId)
    reasons.push("independent scorer required (producer != scorer)");
  if (!input.exactBatchApproved) reasons.push("exact batch approval required");
  if (input.businessId === "trinity-to-start" && !input.productCertified
      && /(\$\s?\d|buy|checkout|store|shop now|order now)/i.test(input.caption))
    reasons.push("uncertified TO START is MAP-only: no price/store/buy CTA, no traffic");
  return reasons.length ? deny(reasons, "exact batch approval") : allow();
}

/** 12-business integration gate: only validated, non-paused, non-isolated. */
export function businessIntegrationGate(input: {
  businessId: string; validatedBusinessIds: string[]; pausedBusinessIds: string[];
}): GateVerdict {
  if (isIsolatedBusiness(input.businessId))
    return deny(["isolated business stays independent"], "owner isolation rule");
  if (input.pausedBusinessIds.includes(input.businessId))
    return deny(["business TITAN-paused until first verified sale"], "unpause decision");
  if (!input.validatedBusinessIds.includes(input.businessId))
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
  if (!input.contaboHostKeyVerifiedOutOfBand)
    reasons.push("Contabo host-key unverified; never blind-accept");
  if (!input.ciGreenExactHead) reasons.push("CI must be green on exact head");
  if (!input.stagingSmokePassed) reasons.push("staging smoke on exact commit required");
  if (!input.branchProtectionVerified) reasons.push("branch protection unverified");
  if (!input.releaseTag) reasons.push("no release tag");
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
