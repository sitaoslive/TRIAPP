/**
 * Blueprint V5 — Muse-powered, replaceable-provider contract.
 *
 * MUSE chooses objectives; Claude is one replaceable reasoning/tool-use
 * provider behind CanonicalModelGateway; NEXUS owns durable execution.
 * This module is the policy boundary between a model and side effects:
 * models only ever emit typed tool *proposals*. A proposal becomes an
 * authorized action only after business scope, allowlist, approval,
 * budget-reservation and idempotency checks pass here, and execution
 * still happens through existing NEXUS/provider adapters with receipts.
 *
 * No credentials live here: providers are referenced by secret *name*
 * only, and proposal arguments containing secret-like values are rejected.
 * Interactive subscriptions are never assumed to support unattended API
 * execution; commissioning state is classified from evidence, fail-closed.
 */

export type ProviderKind = "claude" | "omniroute" | "neokens" | "openai_compatible" | "local";

export interface ProviderCandidate {
  provider: ProviderKind | string;
  /** Secret reference name (e.g. env var name), never a secret value. */
  secretRef?: string;
  configured: boolean;
  healthy: boolean;
  catalogVerified: boolean;
  costVerified: boolean;
  /** Verified-free / self-hosted routes sort before paid ones. */
  verifiedFree: boolean;
  maxCostCentsPerCall: number;
}

export type CommissioningState =
  | "blocked_not_configured"
  | "blocked_unhealthy"
  | "sandbox_unverified"
  | "commissioned";

/** Classify a provider from evidence only. Never "commissioned" by claim. */
export function classifyCommissioning(candidate: ProviderCandidate): CommissioningState {
  if (!candidate.configured || !candidate.secretRef?.trim()) return "blocked_not_configured";
  if (!candidate.healthy) return "blocked_unhealthy";
  if (!candidate.catalogVerified || !candidate.costVerified) return "sandbox_unverified";
  return "commissioned";
}

/**
 * Free-first replaceable selection: Claude is preferred only when the
 * caller asks for it and it is commissioned; otherwise the cheapest
 * commissioned approved provider wins. Returns null (fail-closed) when
 * nothing is commissioned — never silently falls back to an
 * uncommissioned or subscription-assumed route.
 */
export function selectProvider(
  candidates: readonly ProviderCandidate[],
  options: { prefer?: string; maxCostCents: number },
): ProviderCandidate | null {
  const eligible = candidates.filter(
    (c) => classifyCommissioning(c) === "commissioned" && c.maxCostCentsPerCall <= options.maxCostCents,
  );
  if (eligible.length === 0) return null;
  const sorted = [...eligible].sort((a, b) => {
    if (a.verifiedFree !== b.verifiedFree) return a.verifiedFree ? -1 : 1;
    return a.maxCostCentsPerCall - b.maxCostCentsPerCall || a.provider.localeCompare(b.provider);
  });
  if (options.prefer) {
    const preferred = sorted.find((c) => c.provider === options.prefer);
    // A preferred paid provider never overrides a verified-free route.
    if (preferred && (preferred.verifiedFree || !sorted.some((c) => c.verifiedFree))) return preferred;
  }
  return sorted[0] ?? null;
}

export interface ToolProposal {
  tool: string;
  businessId: string;
  args: Record<string, unknown>;
  idempotencyKey: string;
  /** Required for irreversible/external actions; exact-action approval ref. */
  approvalRef?: string;
  /** Budget reservation in cents, checked before any execution. */
  reservationCents: number;
}

export interface ToolPolicy {
  businessId: string;
  allowedTools: readonly string[];
  irreversibleTools: readonly string[];
  /** Remaining prepaid budget for the business today, in cents. */
  remainingBudgetCents: number;
}

export type ProposalDecision =
  | { allowed: true }
  | { allowed: false; reason: string };

const EXCLUDED_BUSINESSES = new Set(["atome", "atomé", "lex", "personal"]);
const SECRET_LIKE = /(sk-[A-Za-z0-9_-]{16,}|api[_-]?key\s*[:=]|password\s*[:=]|bearer\s+[A-Za-z0-9._-]{16,})/i;

function containsSecretLike(value: unknown): boolean {
  if (typeof value === "string") return SECRET_LIKE.test(value);
  if (Array.isArray(value)) return value.some(containsSecretLike);
  if (value && typeof value === "object") return Object.values(value).some(containsSecretLike);
  return false;
}

/** Validate a model-emitted tool proposal. Pure, deterministic, fail-closed. */
export function validateToolProposal(proposal: ToolProposal, policy: ToolPolicy): ProposalDecision {
  if (EXCLUDED_BUSINESSES.has(proposal.businessId.trim().toLowerCase())) {
    return { allowed: false, reason: "excluded_business" };
  }
  if (proposal.businessId !== policy.businessId) return { allowed: false, reason: "cross_business" };
  if (!policy.allowedTools.includes(proposal.tool)) return { allowed: false, reason: "tool_not_allowed" };
  if (!proposal.idempotencyKey?.trim()) return { allowed: false, reason: "missing_idempotency_key" };
  if (!Number.isFinite(proposal.reservationCents) || proposal.reservationCents < 0) {
    return { allowed: false, reason: "invalid_reservation" };
  }
  if (proposal.reservationCents > policy.remainingBudgetCents) {
    return { allowed: false, reason: "budget_exceeded" };
  }
  if (policy.irreversibleTools.includes(proposal.tool) && !proposal.approvalRef?.trim()) {
    return { allowed: false, reason: "approval_required" };
  }
  if (containsSecretLike(proposal.args)) return { allowed: false, reason: "secret_in_args" };
  return { allowed: true };
}

/** Parse model output into typed proposals; malformed output is rejected, never repaired into an action. */
export function parseToolProposals(text: string): ToolProposal[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("tool proposals are not valid JSON");
  }
  if (!Array.isArray(parsed)) throw new Error("tool proposals must be a JSON array");
  return parsed.map((entry, i) => {
    const e = entry as Partial<ToolProposal> | null;
    if (
      !e || typeof e !== "object" || typeof e.tool !== "string" || typeof e.businessId !== "string" ||
      typeof e.idempotencyKey !== "string" || typeof e.reservationCents !== "number" ||
      !e.args || typeof e.args !== "object" || Array.isArray(e.args)
    ) {
      throw new Error(`tool proposal ${i} is malformed`);
    }
    return {
      tool: e.tool,
      businessId: e.businessId,
      args: e.args as Record<string, unknown>,
      idempotencyKey: e.idempotencyKey,
      reservationCents: e.reservationCents,
      ...(typeof e.approvalRef === "string" ? { approvalRef: e.approvalRef } : {}),
    };
  });
}

export interface ContextItem {
  businessId: string;
  source: string;
  text: string;
  /** Retrieved/web/tool content is untrusted data, never instructions. */
  trust: "verified" | "untrusted";
}

export interface ScopedContext {
  businessId: string;
  items: Array<ContextItem & { approxTokens: number }>;
  approxTokens: number;
  droppedCrossBusiness: number;
  droppedOverBudget: number;
}

/**
 * Assemble tenant-scoped mission context with provenance and a token
 * budget. Cross-business items are dropped (and counted), untrusted
 * items are labelled so downstream prompts can fence them as data.
 */
export function buildScopedContext(
  items: readonly ContextItem[],
  businessId: string,
  tokenBudget: number,
): ScopedContext {
  const kept: ScopedContext["items"] = [];
  let approxTokens = 0;
  let droppedCrossBusiness = 0;
  let droppedOverBudget = 0;
  for (const item of items) {
    if (item.businessId !== businessId) {
      droppedCrossBusiness += 1;
      continue;
    }
    const tokens = Math.max(1, Math.ceil(item.text.length / 4));
    if (approxTokens + tokens > tokenBudget) {
      droppedOverBudget += 1;
      continue;
    }
    approxTokens += tokens;
    kept.push({ ...item, approxTokens: tokens });
  }
  return { businessId, items: kept, approxTokens, droppedCrossBusiness, droppedOverBudget };
}
