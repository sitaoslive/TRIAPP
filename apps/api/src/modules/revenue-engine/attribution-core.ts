import { ValidationError } from "../../errors/app-error.js";
import {
  assertCurrency,
  assertMinorInteger,
  assertNonEmpty,
  cloneRecord,
  parseIsoDate,
  sequentialIdGenerator,
  systemClock,
  type EngineClock,
  type IdGenerator,
  type Money,
} from "./types.js";

/**
 * Layer 12 — provider-agnostic attribution core (sandbox).
 *
 * Consent-first: a touch without consent is recorded AGGREGATE-ONLY (the
 * contact reference is dropped, never stored), so it can count toward
 * campaign volume but can never produce personal attribution or outreach.
 * Suppression is checked before any outreach-shaped action, and outbound
 * is disabled by default — in fact no outbound transport is wired here at
 * all, so every outreach attempt is blocked with an explicit reason.
 * Revenue attribution is integer minor units labeled sandbox; the real
 * revenue baseline remains USD 0.
 *
 * GoHighLevel wiring (Layer 13): campaign -> contact -> opportunity ->
 * payment attribution is wired in SANDBOX via capability-brain/
 * ghl-sandbox.ts on the P0 trust layer (PR #45 superseded by #51).
 * ghlAttributionState() reports sandbox_wired_live_blocked: live GHL
 * attribution remains blocked until credentials + owner approval +
 * live readback. This core itself still makes no GHL calls.
 */

export const ATTRIBUTION_REVENUE_KIND = "sandbox_simulated_never_real" as const;
const REAL_REVENUE_BASELINE_MINOR = 0;

export interface UtmParams {
  source: string;
  medium: string;
  campaign: string;
  content?: string;
  term?: string;
}

export interface AttributionTouch {
  touchId: string;
  /** Null whenever consent is absent or the contact is suppressed. */
  contactRef: string | null;
  personalAttribution: boolean;
  consent: boolean;
  suppressed: boolean;
  utm: Required<Omit<UtmParams, "content" | "term">> & { content: string | null; term: string | null };
  occurredAt: string;
  revenueKind: typeof ATTRIBUTION_REVENUE_KIND;
}

export type AttributionModel = "first_touch" | "last_touch";

export interface OrderAttribution {
  orderId: string;
  model: AttributionModel;
  kind: "personal_touch" | "aggregate_unattributed" | "unattributed_no_consent";
  campaign: string | null;
  source: string | null;
  medium: string | null;
  touchId: string | null;
  amountMinor: number;
  currency: string;
  deduplicated: boolean;
  revenueKind: typeof ATTRIBUTION_REVENUE_KIND;
  realRevenueBaselineMinor: number;
}

export interface OutreachAttemptResult {
  state: "blocked";
  sent: false;
  reason: "suppressed" | "outbound_disabled" | "no_outbound_transport_wired";
  contactRef: string;
  campaign: string;
  revenueKind: typeof ATTRIBUTION_REVENUE_KIND;
}

export interface GhlAttributionState {
  state: "sandbox_wired_live_blocked";
  outboundEnabled: false;
  reason: string;
}

/** Sandbox-wired in Layer 13; live still blocked, never claimed connected. */
export function ghlAttributionState(): GhlAttributionState {
  return {
    state: "sandbox_wired_live_blocked",
    outboundEnabled: false,
    reason:
      "GoHighLevel attribution wired in sandbox (capability-brain/ghl-sandbox.ts); live attribution blocked until credentials, owner approval and live readback; no live GHL calls made or claimed",
  };
}

function normalizeContactRef(contactRef: string): string {
  return assertNonEmpty(contactRef, "contactRef").toLowerCase();
}

export class AttributionCore {
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;
  private readonly outboundEnabled: boolean;
  private readonly suppression = new Map<string, string>();
  private readonly touches: AttributionTouch[] = [];
  private readonly attributionsByOrder = new Map<string, OrderAttribution>();

  public constructor(options?: {
    clock?: EngineClock;
    ids?: IdGenerator;
    /** Default false. Even true cannot send: no transport is wired here. */
    outboundEnabled?: boolean;
    suppressionList?: string[];
  }) {
    this.clock = options?.clock ?? systemClock;
    this.ids = options?.ids ?? sequentialIdGenerator();
    this.outboundEnabled = options?.outboundEnabled ?? false;
    for (const entry of options?.suppressionList ?? []) {
      this.suppression.set(normalizeContactRef(entry), "seeded_suppression_list");
    }
  }

  public suppress(contactRef: string, reason = "opted_out"): void {
    this.suppression.set(normalizeContactRef(contactRef), assertNonEmpty(reason, "reason"));
  }

  public isSuppressed(contactRef: string): boolean {
    return this.suppression.has(normalizeContactRef(contactRef));
  }

  /**
   * Record a UTM/campaign touch. Without consent (or when suppressed) the
   * contact reference is dropped and only aggregate campaign volume grows.
   */
  public recordTouch(input: {
    contactRef?: string;
    consent: boolean;
    utm: UtmParams;
    occurredAt?: string;
  }): AttributionTouch {
    const utm = {
      source: assertNonEmpty(input.utm.source, "utm.source"),
      medium: assertNonEmpty(input.utm.medium, "utm.medium"),
      campaign: assertNonEmpty(input.utm.campaign, "utm.campaign"),
      content: input.utm.content?.trim() || null,
      term: input.utm.term?.trim() || null,
    };
    const occurredAt = input.occurredAt
      ? parseIsoDate(input.occurredAt, "occurredAt").toISOString()
      : this.clock.now().toISOString();

    let contactRef: string | null = null;
    let suppressed = false;
    if (input.contactRef !== undefined && input.contactRef.trim() !== "") {
      const normalized = normalizeContactRef(input.contactRef);
      suppressed = this.suppression.has(normalized);
      if (input.consent && !suppressed) contactRef = normalized;
    } else if (input.consent) {
      throw new ValidationError("consented personal touch requires a contactRef");
    }

    const touch: AttributionTouch = {
      touchId: this.ids.next("touch_sandbox"),
      contactRef,
      personalAttribution: contactRef !== null,
      consent: input.consent,
      suppressed,
      utm,
      occurredAt,
      revenueKind: ATTRIBUTION_REVENUE_KIND,
    };
    this.touches.push(touch);
    return cloneRecord(touch);
  }

  /**
   * Attribute an order's revenue (minor units, sandbox-labeled) under a
   * first/last-touch model. No consent or no prior personal touch means
   * aggregate/unattributed — personal attribution is never fabricated.
   * Re-attributing the same order deduplicates (no double revenue).
   */
  public attributeOrder(input: {
    orderId: string;
    contactRef?: string;
    consent: boolean;
    amount: Money;
    model: AttributionModel;
    occurredAt?: string;
  }): OrderAttribution {
    const orderId = assertNonEmpty(input.orderId, "orderId");
    const existing = this.attributionsByOrder.get(orderId);
    if (existing) return { ...cloneRecord(existing), deduplicated: true };

    assertMinorInteger(input.amount.amountMinor, "amount.amountMinor");
    if (input.amount.amountMinor < 0) {
      throw new ValidationError("amount.amountMinor must be >= 0 minor units");
    }
    const currency = assertCurrency(input.amount.currency, "amount.currency");
    if (input.model !== "first_touch" && input.model !== "last_touch") {
      throw new ValidationError(`unknown attribution model: ${String(input.model)}`);
    }
    const occurredAt = input.occurredAt
      ? parseIsoDate(input.occurredAt, "occurredAt")
      : this.clock.now();

    let attribution: OrderAttribution;
    const base = {
      orderId,
      model: input.model,
      amountMinor: input.amount.amountMinor,
      currency,
      deduplicated: false,
      revenueKind: ATTRIBUTION_REVENUE_KIND,
      realRevenueBaselineMinor: REAL_REVENUE_BASELINE_MINOR,
    } as const;

    if (!input.consent || !input.contactRef?.trim()) {
      attribution = {
        ...base,
        kind: input.consent ? "aggregate_unattributed" : "unattributed_no_consent",
        campaign: null,
        source: null,
        medium: null,
        touchId: null,
      };
    } else {
      const contactRef = normalizeContactRef(input.contactRef);
      const personal = this.touches
        .filter(
          (t) =>
            t.personalAttribution &&
            t.contactRef === contactRef &&
            new Date(t.occurredAt).getTime() <= occurredAt.getTime(),
        )
        .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
      const chosen =
        personal.length === 0
          ? undefined
          : input.model === "first_touch"
            ? personal[0]
            : personal[personal.length - 1];
      attribution = chosen
        ? {
            ...base,
            kind: "personal_touch",
            campaign: chosen.utm.campaign,
            source: chosen.utm.source,
            medium: chosen.utm.medium,
            touchId: chosen.touchId,
          }
        : {
            ...base,
            kind: "aggregate_unattributed",
            campaign: null,
            source: null,
            medium: null,
            touchId: null,
          };
    }

    this.attributionsByOrder.set(orderId, attribution);
    return cloneRecord(attribution);
  }

  /** Campaign -> orders -> revenue (minor units per currency, sandbox). */
  public campaignRevenue(campaign: string): {
    campaign: string;
    attributedOrders: number;
    revenueMinorByCurrency: Record<string, number>;
    aggregateTouches: number;
    personalTouches: number;
    revenueKind: typeof ATTRIBUTION_REVENUE_KIND;
    realRevenueBaselineMinor: number;
  } {
    const name = assertNonEmpty(campaign, "campaign");
    const revenueMinorByCurrency: Record<string, number> = {};
    let attributedOrders = 0;
    for (const attribution of this.attributionsByOrder.values()) {
      if (attribution.campaign === name) {
        attributedOrders += 1;
        revenueMinorByCurrency[attribution.currency] =
          (revenueMinorByCurrency[attribution.currency] ?? 0) + attribution.amountMinor;
      }
    }
    const campaignTouches = this.touches.filter((t) => t.utm.campaign === name);
    return {
      campaign: name,
      attributedOrders,
      revenueMinorByCurrency,
      aggregateTouches: campaignTouches.length,
      personalTouches: campaignTouches.filter((t) => t.personalAttribution).length,
      revenueKind: ATTRIBUTION_REVENUE_KIND,
      realRevenueBaselineMinor: REAL_REVENUE_BASELINE_MINOR,
    };
  }

  /**
   * Outreach-shaped action gate. Suppression is checked FIRST; outbound is
   * disabled by default and no transport is wired, so nothing ever sends.
   */
  public attemptOutreach(input: {
    contactRef: string;
    campaign: string;
    channel: string;
  }): OutreachAttemptResult {
    const contactRef = normalizeContactRef(input.contactRef);
    const campaign = assertNonEmpty(input.campaign, "campaign");
    assertNonEmpty(input.channel, "channel");
    const reason: OutreachAttemptResult["reason"] = this.suppression.has(contactRef)
      ? "suppressed"
      : !this.outboundEnabled
        ? "outbound_disabled"
        : "no_outbound_transport_wired";
    return {
      state: "blocked",
      sent: false,
      reason,
      contactRef,
      campaign,
      revenueKind: ATTRIBUTION_REVENUE_KIND,
    };
  }

  public ghlAttributionState(): GhlAttributionState {
    return ghlAttributionState();
  }
}
