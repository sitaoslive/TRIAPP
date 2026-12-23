/**
 * Jarvis command center — governed bridge contract + money dashboard +
 * proactive question queue + connected-functions registry + briefing.
 * Sandbox logic only: no live Muse bridge, no fake typing, spend/publish/
 * send always exact one-tap approvals. Verified revenue USD 0 baseline.
 */
export type BridgeRoute = "deterministic" | "nexus_mission_for_claude" | "approval_required";

const DETERMINISTIC = [/profit|pérdida|ganancia|revenue|ingreso/i, /agent|agente/i,
  /briefing|resumen/i, /opportunit|oportunidad/i, /pause|pausa|emergency|emergencia/i,
  /balance|saldo/i, /status|estado/i];
const SIDE_EFFECT = /publish|publica|post|envía|send|spend|gasta|buy|compra|pay|paga|launch|lanza/i;

export function routeJarvisMessage(text: string) {
  const t = text.trim();
  if (!t) return { route: "deterministic" as BridgeRoute, reason: "empty_message_rejected",
    fakeTyping: false, executesOnChatTextAlone: false };
  if (SIDE_EFFECT.test(t)) return { route: "approval_required" as BridgeRoute,
    reason: "spend_publish_send_requires_exact_one_tap_approval",
    fakeTyping: false, executesOnChatTextAlone: false };
  if (DETERMINISTIC.some((r) => r.test(t))) return { route: "deterministic" as BridgeRoute,
    reason: "free_instant_router", fakeTyping: false, executesOnChatTextAlone: false };
  return { route: "nexus_mission_for_claude" as BridgeRoute,
    reason: "free_form_becomes_governed_mission_never_unbounded_llm_from_phone",
    fakeTyping: false, executesOnChatTextAlone: false,
    readback: ["messageId", "missionId", "state"] };
}

export function moneyDashboard(input: {
  verifiedSettledCents?: number; testModeCents?: number; spendTodayCents?: number;
} = {}) {
  const verified = input.verifiedSettledCents ?? 0;
  return {
    verifiedRevenueUsd: verified / 100,
    revenueCountsOnly: "verified_settled",
    testModeSeparatedUsd: (input.testModeCents ?? 0) / 100,
    spendTodayUsd: (input.spendTodayCents ?? 0) / 100,
    dailyCapUsd: 5, prepaidOnly: true, organicFirst: true,
    funnels: [
      { id: "trinity-to-start", qa: 92, mode: "test", sellable: false },
      { id: "petwise", qa: null, mode: "test", sellable: false, completeness: 61 },
      { id: "custom-checkout", qa: 90, mode: "test", sellable: false },
    ],
    affiliates: [
      { id: "highlevel", commission: "40% recurring", state: "active_verified" },
      { id: "beehiiv", commission: "50% 12mo", state: "active_verified" },
      { id: "systeme-io", commission: "60% recurring", state: "blocked_owner_confirm" },
      { id: "hotmart", commission: "varies", state: "blocked_owner_registration" },
    ],
    prospects: { outreach: "consented_only", doNotContactExcluded: true },
    objective: { profitMonthlyUsd: 500000, illustrativeGrossUsd: 769231,
      note: "arithmetic_at_65pct_assumed_margin_not_forecast" },
    productionGo: false, liveVerifiedPct: 0,
  };
}

export interface OwnerQuestion {
  id: string; category: string; why: string; options: string[];
  recommended: string; consequenceOfNoAnswer: string; ownerOnly: boolean;
}

export function batchQuestions(qs: OwnerQuestion[], maxPerDay = 5) {
  const seen = new Set<string>(); const kept: OwnerQuestion[] = []; const dropped: string[] = [];
  for (const q of qs) {
    if (!q.ownerOnly) { dropped.push(`${q.id}:claude_can_verify_itself`); continue; }
    if (seen.has(q.category)) { dropped.push(`${q.id}:duplicate_category`); continue; }
    if (kept.length >= maxPerDay) { dropped.push(`${q.id}:daily_cap`); continue; }
    seen.add(q.category); kept.push(q);
  }
  return { digest: kept, dropped, quietHoursRespected: true, spam: false };
}

export const CONNECTED_FUNCTIONS = [
  { id: "ghl-crm", gate: "connected", failClosed: true },
  { id: "ghl-social-planner", gate: "connected", failClosed: true, publish: "exact_batch_approval" },
  { id: "stripe", gate: "sandbox_test_only", failClosed: true, live: false },
  { id: "apify", gate: "sandbox", failClosed: true, outreach: "do_not_contact_until_lawful_basis" },
  { id: "youtube", gate: "blocked_owner", failClosed: true },
  { id: "affiliates", gate: "partial", failClosed: true },
  { id: "render-staging", gate: "connected", failClosed: true },
  { id: "contabo-staging", gate: "connected_private", failClosed: true },
  { id: "supabase-staging", gate: "blocked_owner", failClosed: true, loginCertified: false },
  { id: "push-ringing", gate: "blocked_provider", failClosed: true, refs: ["BT-08", "BT-21"] },
  { id: "claude-bridge", gate: "sandbox_contract", failClosed: true, live: false },
] as const;

export const JARVIS_WORKFORCE = ["NEXUS", "SENTINEL", "FINANCE", "HERMES", "VENTURES"].map((id) => ({
  id, state: "sandbox_governed", outbound: false, spendCapUsdPerDay: 5,
}));

export function dailyBriefing(period: "morning" | "evening") {
  const d = moneyDashboard();
  return { period, verifiedRevenueUsd: d.verifiedRevenueUsd,
    topMoneyAction: "certify_first_payment_to_delivery_loop",
    approvalsWaiting: "exact_batch_only", blockers: [
      "staging_db_login_uncertified", "push_ringing_BT-08_BT-21",
      "petwise_final_media_legal", "owner_identity_steps_affiliates"],
    productionGo: false, liveVerifiedPct: 0 };
}
