import { buildBrainRegistry } from "../capabilities/brain-registry.js";
import { HANDLER_DEPTH_AUDIT } from "../nexus/job-gates.js";
import { CORE_AGENT_MANIFESTS } from "./agent-registry.js";

/**
 * Agent orchestra (2026-12-23): individual TRIAPP agents working for
 * Muse APEX OMNI — one conductor, no side channels, no new orchestrator.
 * Enhances existing registries (core manifests, 25 brains, NEXUS job
 * gates, handler-depth audit); adds intelligence/access least-privilege,
 * typed handoffs that cannot widen authorization, SENTINEL veto,
 * FINANCE governor, HERMES consent gate. Sandbox only: 0 live-verified
 * brains, handler depth honest (durable_review = inspect/report with
 * durable evidence, external action NOT taken), production NO-GO.
 */

export interface OrchestraAgent {
  id: string; role: string; intelligence: string;
  reads: readonly string[]; writes: readonly string[]; never: readonly string[];
  handoffToClaude: string; gate: string; state: "sandbox_governed";
  liveVerified: false;
}

const agent = (a: Omit<OrchestraAgent, "state" | "liveVerified">): OrchestraAgent =>
  ({ ...a, state: "sandbox_governed", liveVerified: false });

export const ORCHESTRA: readonly OrchestraAgent[] = [
  agent({ id: "APEX", role: "executive brain: plans, selects capabilities by goal+evidence+cost",
    intelligence: "planner scores goal/evidence/cost/outcome; daily plan reconciles directives into one queue; pricing market-payable check",
    reads: ["portfolio", "ledger", "loop_states"], writes: ["mission_intents_to_nexus"],
    never: ["provider_keys", "publish", "spend"],
    handoffToClaude: "proposed missions + one owner decision; Muse approves/reorders, red-teams customer-facing",
    gate: "autonomy_charter_owner_approval_for_unattended" }),
  agent({ id: "NEXUS", role: "single execution authority: leases, idempotency, budget, kill-switch, DLQ",
    intelligence: "capability-gated handlers, stall detection, per-job evidence bundle required for done",
    reads: ["approvals", "transports", "budget"], writes: ["adapter_execution_with_readback"],
    never: ["widening_authorization", "credential_values"],
    handoffToClaude: "blocked-job digest with exact commissioning action per job",
    gate: "transport_commissioning_plus_readback_before_live" }),
  agent({ id: "SENTINEL", role: "deterministic verifier: budget/consent/license/quality gates AI cannot override",
    intelligence: "mechanical checks (accent<=5%, contrast, safe zones, price parity, uniqueness); veto only",
    reads: ["artifacts", "ledgers"], writes: ["veto", "defect_reports_p0_p4"],
    never: ["business_execution", "weakening_itself"],
    handoffToClaude: "ranked defects; Muse independent scorer until calibration on >=20 real artifacts",
    gate: "none_to_strengthen" }),
  agent({ id: "HERMES", role: "comms + memory dispatch, suppression, threads; outbound OFF by default",
    intelligence: "consent ledger truth, reply triage drafts, sensitive->owner, scoped memory provenance",
    reads: ["consent_ledger", "threads"], writes: ["reply_only_drafts_in_lane"],
    never: ["outbound_blast", "unconsented_import", "subgrowth_account"],
    handoffToClaude: "triage queue + drafts; Muse approves sensitive/exact batches",
    gate: "outbound_real_people_exact_batch_owner" }),
  agent({ id: "FINANCE", role: "ledger + USD 5/day prepaid governor, revenue truth USD 0 until settled",
    intelligence: "daily P&L readback, estimate-first spend ledger, unknown price != 0, anomaly alerts",
    reads: ["stripe_ghl_affiliate_readback"], writes: ["ledger", "alerts"],
    never: ["initiating_payments", "auto_topup"],
    handoffToClaude: "morning money line revenue/spend/cap/refunds verbatim",
    gate: "stripe_live_spend_beyond_cap_paid_plans_owner" }),
  agent({ id: "VENTURES", role: "offers, scoring, IP, marketplace after first certified loop",
    intelligence: "build-once-monetize-multiple; partnership = contract+attribution+verified payment",
    reads: ["offer_ladder", "venture_scores"], writes: ["scoring_registry_sandbox"],
    never: ["live_storefront_before_gates", "counsel_unreviewed_launch"],
    handoffToClaude: "market/pricing checks + exact-batch creative by Muse",
    gate: "counsel_pricing_first_loop_certification" }),
  agent({ id: "QUANT", role: "paper-only isolated research; simulated gains never revenue",
    intelligence: "paper scorecards, SENTINEL validates every simulated order",
    reads: ["market_data"], writes: ["paper_orders"],
    never: ["live_orders", "leverage_margin_shorts_options_futures_unapproved_crypto"],
    handoffToClaude: "paper results labelled simulation in morning report",
    gate: "live_trading_explicit_owner_authorization_plus_certification" }),
  agent({ id: "OMNIROUTE", role: "free-first model routing; Qwen4 exact, never substituted",
    intelligence: "per-task scorecards, demote failing free routes, deterministic code before model call",
    reads: ["task", "scorecards"], writes: ["model_calls_free_first"],
    never: ["silent_paid_fallback", "qwen4_substitution", "silent_neokens"],
    handoffToClaude: "routing/cost digest; Muse approves paid route/new provider",
    gate: "paid_inference_new_api_upgrade_owner" }),
  agent({ id: "TRI_SITA", role: "owner Jarvis surface on Samsung; briefings, voice kill-switch",
    intelligence: "mission theatre, decision-worthy briefings only, honest offline/queued states",
    reads: ["owner_state"], writes: ["briefing_cards", "stop_command"],
    never: ["showing_unverified_as_done"],
    handoffToClaude: "owner pane; Muse prepares the one decision shown",
    gate: "samsung_nc02_login_certification_signing" }),
  agent({ id: "ENGINEERING", role: "bounded sandbox development: patch -> gates -> draft PR only",
    intelligence: "isolated worktree lease, no egress/secrets, replayable runs, PR janitor",
    reads: ["repo", "mission_queue"], writes: ["draft_pr_ci_green_only"],
    never: ["self_merge", "deploy", "workflow_files_app_lacks_permission"],
    handoffToClaude: "Muse directs layers, verifies counts, merges on green",
    gate: "production_deploy_never_without_go" }),
];

export interface Handoff {
  mission: string; business: string; authorizationVerbatim: string;
  constraints: readonly string[]; evidenceRequired: readonly string[];
  stopConditions: readonly string[]; budgetReservationCents: number;
  expiryIso: string; requestedActions: readonly string[];
}

const FORBIDDEN_WIDENING = ["publish", "spend_beyond_cap", "stripe_live", "outbound_real_people",
  "delete_data", "production_deploy", "live_trading", "identity_bank_2fa_consent", "lex_access"];

/** Typed handoff validator: a handoff can never widen authorization. */
export function validateOrchestraHandoff(h: Handoff, nowIso: string) {
  const problems: string[] = [];
  if (!h.mission.trim()) problems.push("mission_missing");
  if (!h.business.trim()) problems.push("business_missing_one_asset_one_business");
  if (!h.authorizationVerbatim.trim()) problems.push("authorization_verbatim_missing");
  if (!h.evidenceRequired.length) problems.push("evidence_required_missing");
  if (!h.stopConditions.length) problems.push("stop_conditions_missing");
  if (h.budgetReservationCents > 500) problems.push("budget_over_usd5_day_cap_finance_governor");
  if (h.budgetReservationCents < 0) problems.push("budget_negative");
  if (Date.parse(h.expiryIso) <= Date.parse(nowIso)) problems.push("handoff_expired");
  for (const a of h.requestedActions)
    if (FORBIDDEN_WIDENING.includes(a)) problems.push(`widening_forbidden:${a}`);
  return { valid: problems.length === 0, problems, widensAuthorization: false,
    conductor: "claude_apex_omni", executionAuthority: "nexus_only" };
}

/** SENTINEL veto: deterministic, AI cannot override. */
export function sentinelVeto(input: {
  budgetCents: number; consentVerified: boolean; licenseCleared: boolean;
  qualityScore: number | null; criticalDefects: number; killSwitchOn: boolean;
}) {
  const vetoes: string[] = [];
  if (input.killSwitchOn) vetoes.push("kill_switch_on");
  if (input.budgetCents > 500) vetoes.push("over_usd5_day_cap");
  if (!input.consentVerified) vetoes.push("consent_not_verified");
  if (!input.licenseCleared) vetoes.push("license_not_cleared");
  if (input.qualityScore === null || input.qualityScore < 92) vetoes.push("quality_below_92_or_unscored");
  if (input.criticalDefects > 0) vetoes.push("critical_defects_present");
  return { vetoed: vetoes.length > 0, vetoes, overridableByAi: false, executesBusinessAction: false };
}

/** FINANCE governor: prepaid-only USD 5/day, unknown price blocked. */
export function financeGovernor(input: {
  spendTodayCents: number; requestedCents: number | null; prepaidBalanceCents: number;
}) {
  if (input.requestedCents === null)
    return { allowed: false, reason: "unknown_price_is_not_zero", capCentsPerDay: 500, autoTopup: false };
  const total = input.spendTodayCents + input.requestedCents;
  if (total > 500) return { allowed: false, reason: "usd5_day_cap_exceeded", capCentsPerDay: 500, autoTopup: false };
  if (input.requestedCents > input.prepaidBalanceCents)
    return { allowed: false, reason: "prepaid_balance_insufficient_no_auto_topup", capCentsPerDay: 500, autoTopup: false };
  return { allowed: true, reason: "within_prepaid_cap", capCentsPerDay: 500, autoTopup: false,
    headroomCents: 500 - total };
}

/** HERMES consent gate: reply-only, suppression forever, outbound off. */
export function hermesConsentGate(input: {
  consentRef: string | null; suppressed: boolean; exactBatchApproved: boolean;
  direction: "reply" | "outbound";
}) {
  if (input.suppressed) return { allowed: false, reason: "suppressed_forever", outboundOffByDefault: true };
  if (!input.consentRef) return { allowed: false, reason: "no_consent_ref_do_not_contact", outboundOffByDefault: true };
  if (input.direction === "outbound" && !input.exactBatchApproved)
    return { allowed: false, reason: "outbound_requires_exact_batch_approval", outboundOffByDefault: true };
  return { allowed: true, reason: input.direction === "reply" ? "reply_only_in_lane" : "exact_batch_approved",
    outboundOffByDefault: true };
}

/** Honest handler-depth summary: inspect-only named, never inflated. */
export function handlerDepthSummary() {
  const values = Object.values(HANDLER_DEPTH_AUDIT);
  const completes = values.filter((v) => v === "completes_action").length;
  const durableReview = values.filter((v) => v === "durable_review").length;
  return { totalExecutableHandlers: values.length, completesAction: completes,
    durableReviewInspectOnly: durableReview,
    note: "durable_review persists evidence; externalActionTaken=false; not a completed business action",
    liveVerifiedHandlers: 0 };
}

export function orchestraStatus() {
  const brains = buildBrainRegistry();
  return {
    conductor: "claude_apex_omni_outside_triapp",
    executionAuthority: "nexus_single_queue_leases_idempotency",
    agents: ORCHESTRA,
    coreManifests: CORE_AGENT_MANIFESTS.map((m) => m.agentId),
    brains: brains.summary,
    handlers: handlerDepthSummary(),
    laws: ["no_side_channels", "handoff_cannot_widen_authorization",
      "sentinel_veto_not_overridable_by_ai", "finance_usd5_day_prepaid_no_auto_topup",
      "hermes_reply_only_consent_suppression", "quant_paper_only",
      "qwen4_exact_free_first_no_silent_paid", "businesses_separate_lex_never",
      "english_social_stills_only_until_owner_wow"],
    liveVerifiedPct: 0, verifiedRevenueUsd: 0, productionGo: false,
  };
}
