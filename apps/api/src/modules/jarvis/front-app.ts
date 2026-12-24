import { createHash } from "node:crypto";
import { ValidationError } from "../../errors/app-error.js";
import { dailyBriefing, moneyDashboard, routeJarvisMessage } from "./command-center.js";
import { wiringStatus } from "./wiring-registry.js";
import { bridgeStatus, type BridgeQueueStatus } from "./bridge-queue.js";

/**
 * Jarvis front-app v2 — Show-me work feed, proactive cards, governed
 * advisory fallback, web-push subscription intake and an honest
 * spec-vs-proven score. Enhance-only over command-center: no new
 * orchestrator, no fake live data. Verified revenue stays USD 0 until
 * settled payments prove otherwise; push sending stays uncommissioned
 * until owner VAPID keys exist (subscription intake stores hash only,
 * mirroring the FCM push-token registry policy). V6: VAPID-gated
 * subscribe path (public key served to the owner PWA only when a valid
 * key pair is configured), durable bridge status passed through, and
 * the cinematic eclipse/route-thread shell.
 */

export interface WorkFeedItem {
  id: string;
  title: string;
  detail: string;
  status: "live" | "scheduled" | "blocked" | "sandbox_verified";
  href: string | null;
  evidence: string;
}

export const WORK_FEED: WorkFeedItem[] = [
  { id: "store", title: "Store — TRINITY TO START $13",
    detail: "Store checkout live, delivery proven in test ($61 stack, 3 ZIPs in buyer inbox).",
    status: "live", href: "https://start.trinityai.studio/store",
    evidence: "store_test_order_delivery_proven" },
  { id: "map", title: "Free MAP lead magnet",
    detail: "MAP landing + PDF delivery live. Keyword DM waits on agency Automation.",
    status: "live", href: "https://start.trinityai.studio/trinity-map",
    evidence: "map_landing_pdf_delivery_proven" },
  { id: "posts", title: "Social posts Dec 24–26",
    detail: "Validation batch scheduled FB/IG/LinkedIn noon Bogota, MAP + store links.",
    status: "scheduled", href: null, evidence: "social_planner_scheduled_readback" },
  { id: "studio", title: "Studio WOW Reel $497",
    detail: "Native booking calendar works; trinityai.studio/book page fix pending Lovable.",
    status: "blocked", href: "https://trinityai.studio",
    evidence: "native_calendar_slots_verified_site_book_broken" },
  { id: "automation", title: "Agency Automation",
    detail: "Ticket TKT-048853 open. Unlocks MAP DM + funnel membership auto-grant.",
    status: "blocked", href: null, evidence: "support_ticket_submitted_no_reply_yet" },
  { id: "triapp", title: "TRIAPP commerce + SUPREME",
    detail: "Merged and staging-deployed, database up. Production NO-GO until Dani GO.",
    status: "sandbox_verified", href: null, evidence: "ci_green_staging_health_ready_db_up" },
];

export interface ProactiveCard {
  id: string;
  priority: "critical" | "important" | "info";
  title: string;
  detail: string;
  action: string;
}

export function proactiveCards(period: "morning" | "evening" = "morning"): ProactiveCard[] {
  const briefing = dailyBriefing(period);
  const money = moneyDashboard();
  return [
    { id: "first-sale", priority: "critical",
      title: "First sale is the bottleneck",
      detail: `Verified revenue $${money.verifiedRevenueUsd.toFixed(2)}. Store and MAP are live; qualified traffic decides.`,
      action: "show_me" },
    { id: "blockers", priority: "important",
      title: "Blocked lanes, named",
      detail: briefing.blockers.join(", ").replace(/_/g, " "),
      action: "approvals" },
    { id: "next-step", priority: "important",
      title: "One next step",
      detail: briefing.topMoneyAction.replace(/_/g, " "),
      action: "talk" },
    { id: "gates", priority: "info",
      title: "Your gates hold",
      detail: "Nothing publishes, sends or spends without your exact tap. Spend cap $5/day.",
      action: "approvals" },
  ];
}

export interface AdvisoryReply {
  intent: string;
  summary: string;
  suggestions: string[];
  executedDeterministically: true;
  bridge: "governed_advisory_fallback";
  liveClaudeBridge: false;
}

/** Deterministic conversational fallback when no free model is commissioned.
 * Advisory only: never executes side effects, never invents revenue. */
export function advisoryReply(text: string): AdvisoryReply {
  const t = text.trim().toLowerCase();
  const routing = routeJarvisMessage(text);
  const money = moneyDashboard();
  const base = { executedDeterministically: true as const,
    bridge: "governed_advisory_fallback" as const, liveClaudeBridge: false as const };
  if (routing.route === "approval_required") {
    return { ...base, intent: "approval_required",
      summary: "That publishes, sends or spends — I won't do it from chat text alone. It needs your exact one-tap approval with the precise batch, cost and accounts shown first.",
      suggestions: ["Show me the exact batch", "What is blocked?", "Money status"] };
  }
  if (/money|revenue|profit|earn|sale|dinero|venta/.test(t)) {
    return { ...base, intent: "money",
      summary: `Verified revenue is $${money.verifiedRevenueUsd.toFixed(2)} — settled payments only, test orders never count. Store $13 and free MAP are live; the missing piece is qualified traffic, then agency Automation for DM + auto-grant.`,
      suggestions: ["Show me the work", "What is blocked?", "Next step to first sale"] };
  }
  if (/show|gallery|work|post|hero|muestra/.test(t)) {
    return { ...base, intent: "show_me",
      summary: "Open Show me: store and MAP live, posts scheduled Dec 24–26, studio booking native-verified, Automation ticket open. Each card names its evidence — nothing is dressed up as live that isn't.",
      suggestions: ["Money status", "What is blocked?"] };
  }
  if (/block|stuck|missing|broken|falta/.test(t)) {
    return { ...base, intent: "blocked",
      summary: "Blocked, honestly: agency Automation (MAP DM + auto-grant), heroes below flagship 92, trinityai.studio/book page, push sender (needs your VAPID keys), 24/7 host commissioning, and your Samsung install proof. Everything else in the chain is built and staging-verified.",
      suggestions: ["Next step to first sale", "Show me the work"] };
  }
  if (/next|step|today|priority|hoy/.test(t)) {
    return { ...base, intent: "next_step",
      summary: "Next step: traffic to the live store/MAP — scheduled posts land Dec 24–26, LinkedIn is updating, client watch checks orders every 2h. First verified $13 sale closes the loop; then we scale what the evidence supports.",
      suggestions: ["Money status", "Show me the work", "What is blocked?"] };
  }
  if (/voice|talk|speak|voz/.test(t)) {
    return { ...base, intent: "voice",
      summary: "Use the mic button in Talk to Muse — your Samsung browser transcribes on-device where supported, and replies can be read aloud with the speaker toggle. Wake-word ringing stays blocked until push is commissioned.",
      suggestions: ["Money status", "Next step to first sale"] };
  }
  if (/push|notif|alert|ring/.test(t)) {
    return { ...base, intent: "push",
      summary: "Tap Enable alerts on Today: with VAPID keys configured the app subscribes this device and registers it (hash only stored); without keys it says so plainly. Sending stays off until the encrypted endpoint store + sender are commissioned — I won't fake a ring.",
      suggestions: ["What is blocked?", "Show me the work"] };
  }
  return { ...base, intent: "advisory",
    summary: "I'm Trinity, running governed and honest: verified revenue $0.00, store + MAP live, posts scheduled, production NO-GO until your GO. Ask me about money, blockers, or say show me the work. Free-form model conversation activates when a verified-free provider is commissioned — until then I answer deterministically and never invent.",
    suggestions: ["Money status", "Show me the work", "What is blocked?", "Next step to first sale"] };
}

export interface PushSubscriptionIntake {
  status: "registered_hash_only";
  endpointHash: string;
  endpointLast4: string;
  senderCommissioned: false;
  nextStep: string;
}

/** Validate a Web Push subscription; store nothing raw. Sender requires
 * owner VAPID keys + encrypted-at-rest endpoint store. */
export function intakePushSubscription(input: {
  endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown };
}): PushSubscriptionIntake {
  const endpoint = typeof input.endpoint === "string" ? input.endpoint.trim() : "";
  let url: URL;
  try { url = new URL(endpoint); } catch {
    throw new ValidationError("push subscription endpoint must be a valid URL");
  }
  if (url.protocol !== "https:") {
    throw new ValidationError("push subscription endpoint must be https");
  }
  const p256dh = typeof input.keys?.p256dh === "string" ? input.keys.p256dh : "";
  const auth = typeof input.keys?.auth === "string" ? input.keys.auth : "";
  if (p256dh.length < 20 || auth.length < 8) {
    throw new ValidationError("push subscription keys p256dh/auth are required");
  }
  return {
    status: "registered_hash_only",
    endpointHash: createHash("sha256").update(endpoint).digest("hex"),
    endpointLast4: endpoint.slice(-4),
    senderCommissioned: false,
    nextStep: "owner_vapid_keys_then_encrypted_endpoint_store",
  };
}

export interface VapidConfig {
  publicKey?: string | undefined;
  privateKey?: string | undefined;
  subject?: string | undefined;
}

export interface PushConfig {
  /** True only with a valid VAPID public key AND a private key present. */
  configured: boolean;
  /** Served to the authenticated owner PWA for pushManager.subscribe. */
  publicKey: string | null;
  subscribe: "ready" | "blocked";
  senderCommissioned: false;
  blocker: string;
  nextStep: string;
}

/** VAPID gate: a public key must decode to a 65-byte uncompressed
 *  P-256 point (0x04 prefix); anything else is rejected honestly
 *  instead of failing obscurely in the browser subscribe call. */
export function pushConfig(vapid: VapidConfig = {}): PushConfig {
  const publicKey = vapid.publicKey?.trim() || undefined;
  const hasPrivate = Boolean(vapid.privateKey?.trim());
  let validPublic = false;
  if (publicKey) {
    try {
      const raw = Buffer.from(publicKey, "base64url");
      validPublic = raw.length === 65 && raw[0] === 0x04;
    } catch { validPublic = false; }
  }
  const configured = validPublic && hasPrivate;
  return {
    configured,
    publicKey: configured ? publicKey! : null,
    subscribe: configured ? "ready" : "blocked",
    senderCommissioned: false,
    blocker: configured
      ? "encrypted_endpoint_store_then_sender"
      : publicKey && !validPublic
        ? "invalid_vapid_public_key"
        : "owner_vapid_keys",
    nextStep: configured
      ? "subscribe_device_then_encrypted_endpoint_store_and_sender"
      : "owner_sets_trinity_vapid_public_private_subject",
  };
}

export interface JarvisScoreLine {
  area: string; spec: number; proven: number; state: string;
}

/** Spec vs proven, scored honestly. 100/100 spec is the target shape;
 * proven only counts sandbox/staging evidence, never Samsung/live claims. */
export function jarvisScore(): { spec: number; proven: number; lines: JarvisScoreLine[] } {
  const lines: JarvisScoreLine[] = [
    { area: "installable_pwa_shell", spec: 10, proven: 9, state: "samsung_installed_v5_retest_pending" },
    { area: "today_money_approvals_wired", spec: 15, proven: 14, state: "real_routes_503_fallback_ghl_read_model_remember_device" },
    { area: "show_me_work_feed", spec: 10, proven: 8, state: "evidence_named_cards" },
    { area: "conversational_advisory", spec: 15, proven: 9, state: "deterministic_fallback_free_model_uncommissioned" },
    { area: "voice_in_out_browser", spec: 10, proven: 7, state: "web_speech_apis_device_dependent" },
    { area: "push_alerts", spec: 10, proven: 5, state: "vapid_gated_subscribe_sender_still_blocked" },
    { area: "proactive_cards", spec: 10, proven: 8, state: "briefing_driven_no_fake_urgency" },
    { area: "offline_accessibility_design", spec: 10, proven: 9, state: "v6_cinematic_eclipse_route_thread_samsung_verdict_pending" },
    { area: "health_keep_warm_24_7", spec: 10, proven: 6, state: "keep_warm_cron_free_tier_still_sleeps" },
  ];
  return {
    spec: lines.reduce((a, l) => a + l.spec, 0),
    proven: lines.reduce((a, l) => a + l.proven, 0),
    lines,
  };
}

export function frontAppPayload(
  period: "morning" | "evening" = "morning",
  opts: { bridge?: BridgeQueueStatus; vapid?: VapidConfig } = {},
) {
  const push = pushConfig(opts.vapid);
  return {
    version: "2.2.0",
    workFeed: WORK_FEED,
    proactiveCards: proactiveCards(period),
    money: { verifiedRevenueUsd: 0, countsOnly: "verified_settled",
      leads: "awaiting_first_map_lead", orders: "awaiting_first_order",
      ghlReadModel: "/v1/jarvis/ghl-read-model" },
    push: { ...push, intake: "/v1/jarvis/push-subscription",
      config: "/v1/jarvis/push-config" },
    voice: { input: "web_speech_recognition_device_dependent",
      output: "speech_synthesis_toggle", wakeWord: "blocked_push_ringing" },
    score: jarvisScore(),
    wiring: wiringStatus(),
    bridge: opts.bridge ?? bridgeStatus(),
    productionGo: false,
  };
}
