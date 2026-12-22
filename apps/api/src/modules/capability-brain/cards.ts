/**
 * Layer 13 — Capability Brain: capability cards registry (sandbox).
 *
 * Enhance-only over existing surfaces (reused, not duplicated):
 *  - integrations/external-adapters.ts (Apify allowlist, Stripe adapter)
 *  - cinema/providers.ts (direct LTX adapter)
 *  - integrations/ghl-adapter.ts + ghl-sync-registry.ts (P0 trust layer)
 *  - providers/qwen4.ts (exact Qwen4 id) + model-routing.ts (free-first)
 *  - capabilities/capability-store.ts + registry-audit.ts (existing store;
 *    these cards are the planner-facing knowledge layer over it, not a
 *    second store of record)
 *  - revenue-engine/marketplace-sandbox.ts (Etsy/Gumroad/Shopify sandbox)
 *
 * A card says how/when/why a tool may be used. Unknown price BLOCKS use.
 * No card is "known" until golden-task eval + commissioning both pass.
 * Verification state is honest: nothing here is live_verified.
 * Production NO-GO, revenue USD 0, live-verified 0%.
 */
import { ValidationError } from "../../errors/app-error.js";
import { QWEN4_MODEL_ID, isExactQwen4ModelId } from "../providers/qwen4.js";

export type ApprovalLevel = "none" | "owner_one_tap" | "owner_explicit";
export type VerificationState = "not_configured" | "sandbox_verified" | "live_verified";
export type CapabilityActionKind =
  | "research" | "generate_media" | "crm_prepare" | "checkout_prepare"
  | "publish" | "outbound" | "spend" | "reasoning" | "notify_owner";

export interface CapabilityCard {
  id: string;
  provider: string;
  purpose: string;
  triggersUse: readonly string[];
  triggersNotUse: readonly string[];
  inputs: readonly string[];
  outputs: readonly string[];
  preconditions: readonly string[];
  /** Null = price unknown = use is blocked (fail-closed). */
  costEstimateCentsPerUse: number | null;
  budgetSource: string;
  approvalLevel: ApprovalLevel;
  consentCompliance: string;
  successEvidence: readonly string[];
  fallbackChain: readonly string[];
  rateLimits: string;
  verificationState: VerificationState;
  /** ISO date of last verification, or null when never verified. */
  verificationDate: string | null;
  nextActionOwner: "owner" | "agent" | "none";
  actionKinds: readonly CapabilityActionKind[];
  credentialNames: readonly string[];
}

const card = (c: CapabilityCard): CapabilityCard => c;

export const CAPABILITY_CARDS: readonly CapabilityCard[] = [
  card({
    id: "apify.research", provider: "apify",
    purpose: "Allowlisted public market/niche research via approved Apify actors",
    triggersUse: ["niche research", "competitor public listing scan", "keyword demand scan"],
    triggersNotUse: ["scraping private or login-walled data", "personal data harvesting", "bypassing site terms"],
    inputs: ["approved actor id", "public query", "max items", "cost cap cents"],
    outputs: ["dataset rows with provenance", "cost record"],
    preconditions: ["actor on APPROVED_APIFY_ACTORS allowlist", "budget reservation within USD 5/day cap"],
    costEstimateCentsPerUse: 50, budgetSource: "owner prepaid USD 5/day cap (test policy)",
    approvalLevel: "owner_one_tap",
    consentCompliance: "public sources only; no personal data; respect source terms and robots",
    successEvidence: ["dataset readback ref", "provenance recorded", "cost recorded"],
    fallbackChain: ["manual research brief", "defer mission"],
    rateLimits: "allowlist maxItems/maxCostCentsPerRun per actor policy",
    verificationState: "not_configured", verificationDate: null, nextActionOwner: "owner",
    actionKinds: ["research", "spend"], credentialNames: ["APIFY_API_TOKEN"],
  }),
  card({
    id: "ltx.promo_video", provider: "ltx",
    purpose: "Direct LTX short promo/social/YouTube video generation",
    triggersUse: ["promo clip for an approved offer", "social short from approved script"],
    triggersNotUse: ["unapproved claims or likeness", "publishing without approval", "fal.ai routing (forbidden)"],
    inputs: ["approved script", "duration seconds 1-20", "brand tokens"],
    outputs: ["video asset bytes", "QA report (duration/resolution/audio)"],
    preconditions: ["script approved", "brand clearance not blocked", "budget reservation"],
    costEstimateCentsPerUse: null, budgetSource: "unknown until LTX price verified; blocked meanwhile",
    approvalLevel: "owner_one_tap",
    consentCompliance: "no real-person likeness without consent; AI disclosure where platform requires",
    successEvidence: ["asset stored with hash", "QA pass", "cost recorded"],
    fallbackChain: ["procedural creative (Layer 12)", "static image card"],
    rateLimits: "provider quota unknown until commissioning readback",
    verificationState: "not_configured", verificationDate: null, nextActionOwner: "owner",
    actionKinds: ["generate_media", "spend"], credentialNames: ["LTX_API_KEY"],
  }),
  card({
    id: "ghl.crm", provider: "ghl",
    purpose: "GoHighLevel CRM in one subaccount with per-business isolation: contacts, opportunities, calendars, conversations (drafts), workflows, social planner drafts, payments shapes, tasks/notes",
    triggersUse: ["campaign preparation", "consented contact upsert", "pipeline stage tracking"],
    triggersNotUse: ["outbound send without approval+consent", "cross-business record access", "caller-asserted verification"],
    inputs: ["business id", "consented contact fields", "campaign ref"],
    outputs: ["readback-verified record refs", "attribution chain"],
    preconditions: ["P0 trust layer: signed webhook, configured location, unique bindings", "consent + suppression check"],
    costEstimateCentsPerUse: 0, budgetSource: "existing GHL subscription; no per-use spend in sandbox",
    approvalLevel: "owner_one_tap",
    consentCompliance: "permission-based only; suppression honored before any outreach-shaped action; outbound off by default",
    successEvidence: ["readback after mutation matches", "unique binding recorded", "attribution chain complete"],
    fallbackChain: ["sandbox GHL surface (this layer)", "manual GHL UI by owner"],
    rateLimits: "GHL API limits unverified live; sandbox mock only",
    verificationState: "sandbox_verified", verificationDate: "2026-12-22", nextActionOwner: "owner",
    actionKinds: ["crm_prepare"], credentialNames: ["GHL_API_KEY", "GHL_LOCATION_ID"],
  }),
  card({
    id: "stripe.checkout", provider: "stripe",
    purpose: "Checkout preparation and payment settlement evidence (processor is source of truth)",
    triggersUse: ["prepare checkout for approved offer", "verify settlement via signed webhook"],
    triggersNotUse: ["live charge without owner approval", "treating sandbox payment as revenue"],
    inputs: ["approved offer", "price minor units", "idempotency key"],
    outputs: ["checkout session ref", "signed webhook receipt"],
    preconditions: ["offer approved", "price known", "test mode until live commissioning"],
    costEstimateCentsPerUse: 0, budgetSource: "processor fees on real sales only; none in sandbox",
    approvalLevel: "owner_explicit",
    consentCompliance: "buyer-initiated payment only; refunds per policy",
    successEvidence: ["signed webhook verified", "entitlement readback", "replay rejected"],
    fallbackChain: ["marketplace checkout", "manual invoice shape"],
    rateLimits: "Stripe API limits; idempotency keys mandatory",
    verificationState: "sandbox_verified", verificationDate: "2026-12-22", nextActionOwner: "owner",
    actionKinds: ["checkout_prepare"], credentialNames: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"],
  }),
  card({
    id: "marketplace.etsy", provider: "etsy",
    purpose: "Etsy listing preparation for digital products (sandbox adapter, Layer 12)",
    triggersUse: ["prepare listing draft for approved product"],
    triggersNotUse: ["publishing without approval", "IP-uncleared designs"],
    inputs: ["approved product package", "listing draft", "brand clearance state"],
    outputs: ["listing draft ref", "fee estimate"],
    preconditions: ["brand clearance not blocked for public use", "AI disclosure where required"],
    costEstimateCentsPerUse: null, budgetSource: "listing fee unverified in sandbox; blocked for live",
    approvalLevel: "owner_explicit",
    consentCompliance: "marketplace policies; no trademarked terms",
    successEvidence: ["draft readback", "fee recorded"],
    fallbackChain: ["gumroad draft", "shopify draft"],
    rateLimits: "marketplace API limits unverified live",
    verificationState: "sandbox_verified", verificationDate: "2026-12-22", nextActionOwner: "owner",
    actionKinds: ["publish"], credentialNames: ["ETSY_API_KEY"],
  }),
  card({
    id: "marketplace.gumroad", provider: "gumroad",
    purpose: "Gumroad product draft preparation (sandbox adapter, Layer 12)",
    triggersUse: ["prepare product draft for approved digital product"],
    triggersNotUse: ["publishing without approval"],
    inputs: ["approved product package", "price minor units"],
    outputs: ["product draft ref"],
    preconditions: ["price known", "refund policy set"],
    costEstimateCentsPerUse: 0, budgetSource: "revenue-share fees on real sales only",
    approvalLevel: "owner_explicit",
    consentCompliance: "platform terms; honest product claims",
    successEvidence: ["draft readback"],
    fallbackChain: ["etsy draft", "shopify draft"],
    rateLimits: "platform limits unverified live",
    verificationState: "sandbox_verified", verificationDate: "2026-12-22", nextActionOwner: "owner",
    actionKinds: ["publish"], credentialNames: ["GUMROAD_ACCESS_TOKEN"],
  }),
  card({
    id: "marketplace.shopify", provider: "shopify",
    purpose: "Shopify storefront draft preparation (sandbox adapter, Layer 12)",
    triggersUse: ["prepare storefront product draft"],
    triggersNotUse: ["publishing without approval", "live charge without approval"],
    inputs: ["approved product package", "price minor units"],
    outputs: ["product draft ref"],
    preconditions: ["store configured by owner", "price known"],
    costEstimateCentsPerUse: null, budgetSource: "plan/transaction costs unverified; blocked for live",
    approvalLevel: "owner_explicit",
    consentCompliance: "platform terms; consumer law for target market",
    successEvidence: ["draft readback"],
    fallbackChain: ["gumroad draft", "etsy draft"],
    rateLimits: "platform limits unverified live",
    verificationState: "sandbox_verified", verificationDate: "2026-12-22", nextActionOwner: "owner",
    actionKinds: ["publish", "checkout_prepare"], credentialNames: ["SHOPIFY_ACCESS_TOKEN"],
  }),
  card({
    id: "omniroute.qwen4", provider: "omniroute",
    purpose: `Complex reasoning via exact ${QWEN4_MODEL_ID} through OmniRoute, free-first`,
    triggersUse: ["complex analysis", "long-context reasoning within verified-free route"],
    triggersNotUse: ["trivial tasks (use deterministic/Tier C)", "paid inference without approval", "any model substitution labelled Qwen4"],
    inputs: ["task brief", "context budget"],
    outputs: ["analysis with cost record"],
    preconditions: ["exact model id", "verified-free route or self-hosted within budget", "revision pinned"],
    costEstimateCentsPerUse: null, budgetSource: "free route unconfirmed; unknown price blocks paid use",
    approvalLevel: "owner_explicit",
    consentCompliance: "no reserved personal/legal data in prompts",
    successEvidence: ["exact model probe ref", "free route confirmed", "cost recorded"],
    fallbackChain: ["deterministic engine", "queue for owner"],
    rateLimits: "route quota unknown until commissioning",
    verificationState: "not_configured", verificationDate: null, nextActionOwner: "owner",
    actionKinds: ["reasoning", "spend"], credentialNames: ["OMNIROUTE_API_KEY"],
  }),
  card({
    id: "youtube.publish", provider: "youtube",
    purpose: "YouTube upload preparation (private first) for approved videos",
    triggersUse: ["prepare private upload of QA-passed video"],
    triggersNotUse: ["public publish without approval", "copyrighted material"],
    inputs: ["QA-passed asset", "title/description draft", "AI disclosure flag"],
    outputs: ["private video id readback", "analytics readback shape"],
    preconditions: ["asset QA pass", "owner approval for public visibility"],
    costEstimateCentsPerUse: 0, budgetSource: "no per-upload fee; production cost counted at generation",
    approvalLevel: "owner_explicit",
    consentCompliance: "platform policies; synthetic-media disclosure",
    successEvidence: ["processed id readback", "visibility state readback"],
    fallbackChain: ["social planner draft", "hold asset"],
    rateLimits: "YouTube quota units unverified live",
    verificationState: "not_configured", verificationDate: null, nextActionOwner: "owner",
    actionKinds: ["publish"], credentialNames: ["YOUTUBE_OAUTH_TOKEN"],
  }),
  card({
    id: "telegram.notify", provider: "telegram",
    purpose: "Owner notifications and consented community membership shapes",
    triggersUse: ["notify owner of approval request", "membership readback for consented members"],
    triggersNotUse: ["spam or unsolicited outreach", "messaging non-consented contacts"],
    inputs: ["owner chat ref", "message draft"],
    outputs: ["delivery receipt shape"],
    preconditions: ["recipient consented or is the owner", "outbound approval for non-owner"],
    costEstimateCentsPerUse: 0, budgetSource: "no per-message fee in sandbox",
    approvalLevel: "owner_one_tap",
    consentCompliance: "permission-based only; suppression honored",
    successEvidence: ["membership/delivery readback"],
    fallbackChain: ["in-app approval queue", "daily briefing"],
    rateLimits: "Telegram bot limits unverified live",
    verificationState: "not_configured", verificationDate: null, nextActionOwner: "owner",
    actionKinds: ["notify_owner", "outbound"], credentialNames: ["TELEGRAM_BOT_TOKEN"],
  }),
];

export class CapabilityCardRegistry {
  private readonly cards = new Map<string, CapabilityCard>();
  private readonly evalPassed = new Set<string>();
  private readonly commissioningPassed = new Set<string>();

  public constructor(cards: readonly CapabilityCard[] = CAPABILITY_CARDS) {
    for (const c of cards) this.register(c);
  }

  public register(c: CapabilityCard): void {
    validateCard(c);
    if (this.cards.has(c.id)) throw new ValidationError(`duplicate capability card ${c.id}`);
    this.cards.set(c.id, structuredClone(c));
  }

  public get(id: string): CapabilityCard {
    const c = this.cards.get(id);
    if (!c) throw new ValidationError(`unknown capability card ${id}`);
    return structuredClone(c);
  }

  public list(): CapabilityCard[] {
    return [...this.cards.values()].map((c) => structuredClone(c));
  }

  public forAction(kind: CapabilityActionKind): CapabilityCard[] {
    return this.list().filter((c) => c.actionKinds.includes(kind));
  }

  /** Eval/commissioning results are recorded, never assumed. */
  public recordEvalResult(id: string, passed: boolean): void {
    this.get(id);
    if (passed) this.evalPassed.add(id); else this.evalPassed.delete(id);
  }
  public recordCommissioningResult(id: string, passed: boolean): void {
    this.get(id);
    if (passed) this.commissioningPassed.add(id); else this.commissioningPassed.delete(id);
  }

  /** "Known" requires eval pass AND commissioning pass. Nothing else counts. */
  public isKnown(id: string): boolean {
    this.get(id);
    return this.evalPassed.has(id) && this.commissioningPassed.has(id);
  }

  public knownReport(): { id: string; known: boolean; evalPassed: boolean; commissioningPassed: boolean; verificationState: VerificationState }[] {
    return this.list().map((c) => ({
      id: c.id, known: this.isKnown(c.id),
      evalPassed: this.evalPassed.has(c.id),
      commissioningPassed: this.commissioningPassed.has(c.id),
      verificationState: c.verificationState,
    }));
  }
}

export function validateCard(c: CapabilityCard): void {
  const req = (v: string, f: string): void => {
    if (!v?.trim()) throw new ValidationError(`capability card ${c.id ?? "?"}: ${f} is required`);
  };
  req(c.id, "id"); req(c.provider, "provider"); req(c.purpose, "purpose");
  req(c.budgetSource, "budgetSource"); req(c.consentCompliance, "consentCompliance");
  req(c.rateLimits, "rateLimits");
  for (const [f, arr] of Object.entries({
    triggersUse: c.triggersUse, triggersNotUse: c.triggersNotUse, inputs: c.inputs,
    outputs: c.outputs, preconditions: c.preconditions, successEvidence: c.successEvidence,
    fallbackChain: c.fallbackChain, actionKinds: c.actionKinds, credentialNames: c.credentialNames,
  })) {
    if (!Array.isArray(arr) || arr.length === 0) {
      throw new ValidationError(`capability card ${c.id}: ${f} must be non-empty`);
    }
  }
  if (c.costEstimateCentsPerUse !== null &&
      (!Number.isInteger(c.costEstimateCentsPerUse) || c.costEstimateCentsPerUse < 0)) {
    throw new ValidationError(`capability card ${c.id}: costEstimateCentsPerUse must be null (unknown) or non-negative integer cents`);
  }
  if (c.verificationState === "live_verified" && !c.verificationDate) {
    throw new ValidationError(`capability card ${c.id}: live_verified requires a verification date (fake live state rejected)`);
  }
  if (c.id === "omniroute.qwen4" && !c.purpose.includes(QWEN4_MODEL_ID)) {
    throw new ValidationError("omniroute.qwen4 card must name the exact Qwen4 model id; substitution rejected");
  }
  if (c.provider === "omniroute" && c.purpose.includes("Qwen") && !isExactQwen4ModelId(QWEN4_MODEL_ID)) {
    throw new ValidationError("Qwen4 identity check failed");
  }
}
