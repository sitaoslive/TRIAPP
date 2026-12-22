import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import {
  ConflictError,
  NotFoundError,
  PolicyBlockedError,
  ValidationError,
} from "../../errors/app-error.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type CustomerJourneyState =
  | "anonymous_visitor"
  | "identified_lead"
  | "qualified_lead"
  | "engaged_prospect"
  | "appointment_scheduled"
  | "proposal_delivered"
  | "checkout_initiated"
  | "payment_pending"
  | "payment_confirmed"
  | "fulfillment_pending"
  | "product_delivered"
  | "active_customer"
  | "support_requested"
  | "renewal_pending"
  | "retained_customer"
  | "refunded_customer"
  | "churned_customer";

const PAID_JOURNEY_STATES = new Set<CustomerJourneyState>([
  "payment_confirmed",
  "fulfillment_pending",
  "product_delivered",
  "active_customer",
  "retained_customer",
]);

export function normalizeEmail(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned || !cleaned.includes("@") || !cleaned.includes(".")) {
    throw new ValidationError(`Invalid email address: "${raw}"`);
  }
  return cleaned;
}

export function normalizePhone(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  const digits = raw.replace(/[^\d+]/g, "");
  return digits.length >= 7 ? digits : null;
}

/**
 * APEX OMNI × TRINITY HQ × TRI — Part II Unified Commercial Operating System
 * (Sections 5, 6, 7, 8, 9, 10, 24, 70).
 * Reuses canonical DatabaseClient, WorkspaceService, and EventOutboxService with zero duplication.
 */
export class UnifiedCommercialOsService {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly outbox: EventOutboxService;
  private readonly allowFixturePublication: boolean;

  public constructor(deps: {
    db: DatabaseClient;
    workspaces: WorkspaceService;
    outbox: EventOutboxService;
    allowFixturePublication?: boolean;
  }) {
    this.db = deps.db;
    this.workspaces = deps.workspaces;
    this.outbox = deps.outbox;
    this.allowFixturePublication = deps.allowFixturePublication === true;
  }

  /**
   * Section 5: Customer 360 Profile Upsert with Email/Phone Normalization
   * and Safe Ambiguous-Name Merge Protection (never auto-merges by name alone).
   */
  public async upsertCustomerProfile(params: {
    workspaceId: string;
    actorUserId: string;
    email: string;
    phone?: string;
    fullName: string;
    acquisitionSource?: string;
    consentStatus?: "pending" | "granted" | "revoked" | "opted_out";
    externalGhlContactId?: string;
    now?: Date;
  }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const email = normalizeEmail(params.email);
    const phone = normalizePhone(params.phone);
    const fullName = params.fullName.trim();
    if (!fullName) {
      throw new ValidationError("fullName is required");
    }
    const nowIso = (params.now ?? new Date()).toISOString();

    const existing = await this.db.query<{ id: string }>(
      "SELECT id FROM customer_profiles WHERE workspace_id = $1 AND normalized_email = $2",
      [params.workspaceId, email],
    );
    if (existing.rows[0]) {
      await this.db.query(
        `UPDATE customer_profiles
         SET full_name = $1,
             normalized_phone = COALESCE($2, normalized_phone),
             consent_status = COALESCE($3, consent_status),
             external_ghl_contact_id = COALESCE($4, external_ghl_contact_id),
             updated_at = $5
         WHERE id = $6`,
        [
          fullName,
          phone,
          params.consentStatus ?? null,
          params.externalGhlContactId?.trim() ?? null,
          nowIso,
          existing.rows[0].id,
        ],
      );
      return {
        customerId: existing.rows[0].id,
        normalizedEmail: email,
        deduplicated: true,
        ambiguousMergeFlagged: false,
      };
    }

    // Check for same-name different-email customer: flag for review, NEVER auto-merge!
    const sameNameRes = await this.db.query<{ id: string }>(
      "SELECT id FROM customer_profiles WHERE workspace_id = $1 AND lower(full_name) = lower($2) LIMIT 1",
      [params.workspaceId, fullName],
    );
    const ambiguousMergeFlagged = sameNameRes.rows.length > 0;

    const id = randomUUID();
    await this.db.query(
      `INSERT INTO customer_profiles
        (id, workspace_id, normalized_email, normalized_phone, full_name, acquisition_source,
         consent_status, journey_state, external_ghl_contact_id, ambiguous_merge_flagged, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'identified_lead', $8, $9, $10, $11)`,
      [
        id,
        params.workspaceId,
        email,
        phone,
        fullName,
        params.acquisitionSource?.trim() || "direct",
        params.consentStatus ?? "pending",
        params.externalGhlContactId?.trim() ?? null,
        ambiguousMergeFlagged,
        nowIso,
        nowIso,
      ],
    );

    return {
      customerId: id,
      normalizedEmail: email,
      deduplicated: false,
      ambiguousMergeFlagged,
    };
  }

  /**
   * Section 6: Durable 17-State Customer Journey State Machine.
   * Strictly blocks paid/active states unless a verified paid order exists in `orders`.
   */
  public async transitionCustomerJourney(params: {
    workspaceId: string;
    actorUserId: string;
    customerId: string;
    targetState: CustomerJourneyState;
    verifiedOrderId?: string;
    now?: Date;
  }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const custRes = await this.db.query<{ id: string; journey_state: string }>(
      "SELECT id, journey_state FROM customer_profiles WHERE id = $1 AND workspace_id = $2",
      [params.customerId, params.workspaceId],
    );
    const cust = custRes.rows[0];
    if (!cust) {
      throw new NotFoundError(`Customer profile not found: ${params.customerId}`);
    }

    if (PAID_JOURNEY_STATES.has(params.targetState)) {
      if (!params.verifiedOrderId?.trim()) {
        throw new PolicyBlockedError(
          `Cannot transition customer to "${params.targetState}" without a verified paid orderId (Section 6)`,
          "APPROVAL_REQUIRED",
          403,
        );
      }
      const orderRes = await this.db.query<{ status: string }>(
        "SELECT status FROM orders WHERE id = $1 AND workspace_id = $2",
        [params.verifiedOrderId, params.workspaceId],
      );
      const order = orderRes.rows[0];
      if (!order || !["payment_verified", "fulfilled"].includes(order.status)) {
        throw new PolicyBlockedError(
          `Order "${params.verifiedOrderId}" is not payment_verified; paid access blocked`,
          "APPROVAL_REQUIRED",
          403,
        );
      }
    }

    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      "UPDATE customer_profiles SET journey_state = $1, updated_at = $2 WHERE id = $3 AND workspace_id = $4",
      [params.targetState, nowIso, params.customerId, params.workspaceId],
    );

    await this.outbox.enqueue({
      workspaceId: params.workspaceId,
      eventType: `customer.journey.${params.targetState}`,
      payload: {
        customerId: params.customerId,
        previousState: cust.journey_state,
        newState: params.targetState,
        verifiedOrderId: params.verifiedOrderId ?? null,
      },
    });

    return {
      customerId: params.customerId,
      previousState: cust.journey_state,
      newState: params.targetState,
    };
  }

  public async getCustomer360(workspaceId: string, actorUserId: string, customerId: string) {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const custRes = await this.db.query<{
      id: string;
      normalized_email: string;
      normalized_phone: string | null;
      full_name: string;
      acquisition_source: string;
      consent_status: string;
      journey_state: string;
      external_ghl_contact_id: string | null;
      ambiguous_merge_flagged: boolean | number;
      updated_at: string;
    }>(
      `SELECT id, normalized_email, normalized_phone, full_name, acquisition_source,
              consent_status, journey_state, external_ghl_contact_id, ambiguous_merge_flagged, updated_at
       FROM customer_profiles WHERE id = $1 AND workspace_id = $2`,
      [customerId, workspaceId],
    );
    const c = custRes.rows[0];
    if (!c) {
      throw new NotFoundError(`Customer profile not found: ${customerId}`);
    }

    const [ordersRes, convRes] = await Promise.all([
      this.db.query<{ id: string; amount_cents: number; status: string }>(
        "SELECT id, amount_cents, status FROM orders WHERE workspace_id = $1 AND lower(customer_ref) = $2",
        [workspaceId, c.normalized_email],
      ),
      this.db.query<{ id: string; channel: string; intent: string; urgency: string; assigned_agent_id: string | null; unread: boolean | number }>(
        "SELECT id, channel, intent, urgency, assigned_agent_id, unread FROM customer_conversations WHERE workspace_id = $1 AND customer_id = $2 ORDER BY updated_at DESC",
        [workspaceId, customerId],
      ),
    ]);

    const verifiedOrders = ordersRes.rows.filter((o) =>
      ["payment_verified", "fulfilled"].includes(o.status),
    );
    const lifetimeValueCents = verifiedOrders.reduce((acc, o) => acc + Number(o.amount_cents), 0);

    return {
      profile: {
        id: c.id,
        email: c.normalized_email,
        phone: c.normalized_phone,
        fullName: c.full_name,
        acquisitionSource: c.acquisition_source,
        consentStatus: c.consent_status,
        journeyState: c.journey_state,
        externalGhlContactId: c.external_ghl_contact_id,
        ambiguousMergeFlagged: Boolean(c.ambiguous_merge_flagged),
        updatedAt: c.updated_at,
      },
      verifiedOrdersCount: verifiedOrders.length,
      lifetimeValueCents,
      conversations: convRes.rows.map((r) => ({
        id: r.id,
        channel: r.channel,
        intent: r.intent,
        urgency: r.urgency,
        assignedAgentId: r.assigned_agent_id,
        unread: Boolean(r.unread),
      })),
    };
  }

  /**
   * Section 7: Universal Customer Inbox + Single-Agent Conversation Ownership Lock.
   */
  public async ingestConversationMessage(params: {
    workspaceId: string;
    actorUserId: string;
    customerId: string;
    channel: "ghl_email" | "ghl_sms" | "ghl_whatsapp" | "inbound_form" | "tri_portal";
    messageText: string;
    now?: Date;
  }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const lower = params.messageText.toLowerCase();
    const intent = lower.includes("refund") || lower.includes("reembolso")
      ? "refund_request"
      : lower.includes("buy") || lower.includes("price") || lower.includes("comprar")
        ? "purchase_intent"
        : lower.includes("help") || lower.includes("broken") || lower.includes("error")
          ? "technical_support"
          : lower.includes("agency") || lower.includes("campaign")
            ? "high_ticket_opportunity"
            : "general_inquiry";
    const urgency = intent === "refund_request" || lower.includes("urgent") ? "critical" : "medium";
    const sentiment = intent === "refund_request" ? "negative" : intent === "purchase_intent" ? "positive" : "neutral";
    const approvalStatus = intent === "refund_request" ? "escalated" : "pending";

    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO customer_conversations
        (id, workspace_id, customer_id, channel, latest_message, intent, sentiment, urgency,
         assigned_agent_id, draft_reply, approval_status, unread, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, NULL, $9, TRUE, $10)`,
      [
        id,
        params.workspaceId,
        params.customerId,
        params.channel,
        params.messageText.trim(),
        intent,
        sentiment,
        urgency,
        approvalStatus,
        nowIso,
      ],
    );
    return { conversationId: id, intent, sentiment, urgency, approvalStatus };
  }

  public async claimConversationOwnership(params: {
    workspaceId: string;
    actorUserId: string;
    conversationId: string;
    agentId: string;
    draftReply: string;
    now?: Date;
  }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const res = await this.db.query<{ assigned_agent_id: string | null }>(
      "SELECT assigned_agent_id FROM customer_conversations WHERE id = $1 AND workspace_id = $2",
      [params.conversationId, params.workspaceId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError(`Conversation not found: ${params.conversationId}`);
    }
    if (row.assigned_agent_id && row.assigned_agent_id !== params.agentId) {
      throw new ConflictError(
        `Conversation "${params.conversationId}" is already locked by agent "${row.assigned_agent_id}"; simultaneous replies forbidden (Section 7)`,
      );
    }

    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `UPDATE customer_conversations
       SET assigned_agent_id = $1, draft_reply = $2, unread = FALSE, updated_at = $3
       WHERE id = $4 AND workspace_id = $5`,
      [params.agentId, params.draftReply.trim(), nowIso, params.conversationId, params.workspaceId],
    );
    return { conversationId: params.conversationId, assignedAgentId: params.agentId, locked: true };
  }

  public async listUniversalInbox(
    workspaceId: string,
    actorUserId: string,
    unreadOnly = false,
  ) {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const res = await this.db.query<{
      id: string;
      customer_id: string;
      channel: string;
      latest_message: string;
      intent: string;
      sentiment: string;
      urgency: string;
      assigned_agent_id: string | null;
      approval_status: string;
      unread: boolean | number;
      updated_at: string;
    }>(
      `SELECT id, customer_id, channel, latest_message, intent, sentiment, urgency,
              assigned_agent_id, approval_status, unread, updated_at
       FROM customer_conversations
       WHERE workspace_id = $1
       ORDER BY updated_at DESC`,
      [workspaceId],
    );
    return res.rows
      .filter((r) => !unreadOnly || Boolean(r.unread))
      .map((r) => ({
        id: r.id,
        customerId: r.customer_id,
        channel: r.channel,
        latestMessage: r.latest_message,
        intent: r.intent,
        sentiment: r.sentiment,
        urgency: r.urgency,
        assignedAgentId: r.assigned_agent_id,
        approvalStatus: r.approval_status,
        unread: Boolean(r.unread),
        updatedAt: r.updated_at,
      }));
  }

  /**
   * Sections 8, 9 & 10: Intelligent Funnel Factory & Bottleneck Optimizer.
   * Strictly forbids publishing incomplete or unverified funnels.
   */
  public async createFunnel(params: {
    workspaceId: string;
    actorUserId: string;
    name: string;
    offerCode: string;
    funnelUrl: string;
    checkoutConfigured: boolean;
    fulfillmentConnected: boolean;
    mobileVerified: boolean;
    sandboxCheckoutVerified: boolean;
    visitorsCount?: number;
    checkoutInitiations?: number;
    completedPurchases?: number;
    paymentFailures?: number;
    now?: Date;
  }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO commercial_funnels
        (id, workspace_id, name, offer_code, funnel_url, checkout_configured, fulfillment_connected,
         mobile_verified, sandbox_checkout_verified, published, visitors_count, checkout_initiations,
         completed_purchases, payment_failures, version, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE, $10, $11, $12, $13, 1, $14, $15)`,
      [
        id,
        params.workspaceId,
        params.name.trim(),
        params.offerCode.trim(),
        params.funnelUrl.trim(),
        this.allowFixturePublication && params.checkoutConfigured,
        this.allowFixturePublication && params.fulfillmentConnected,
        this.allowFixturePublication && params.mobileVerified,
        this.allowFixturePublication && params.sandboxCheckoutVerified,
        this.allowFixturePublication ? (params.visitorsCount ?? 0) : 0,
        this.allowFixturePublication ? (params.checkoutInitiations ?? 0) : 0,
        this.allowFixturePublication ? (params.completedPurchases ?? 0) : 0,
        this.allowFixturePublication ? (params.paymentFailures ?? 0) : 0,
        nowIso,
        nowIso,
      ],
    );
    return { funnelId: id, published: false };
  }

  public async publishFunnel(workspaceId: string, actorUserId: string, funnelId: string) {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "owner");
    if (!this.allowFixturePublication) throw new PolicyBlockedError(
      "Native funnel publication requires independent provider and commercial runtime evidence.",
      "APPROVAL_REQUIRED", 403,
    );
    const res = await this.db.query<{
      checkout_configured: boolean | number;
      fulfillment_connected: boolean | number;
      mobile_verified: boolean | number;
      sandbox_checkout_verified: boolean | number;
    }>(
      `SELECT checkout_configured, fulfillment_connected, mobile_verified, sandbox_checkout_verified
       FROM commercial_funnels WHERE id = $1 AND workspace_id = $2`,
      [funnelId, workspaceId],
    );
    const f = res.rows[0];
    if (!f) {
      throw new NotFoundError(`Funnel not found: ${funnelId}`);
    }
    const missingChecks: string[] = [];
    if (!Boolean(f.checkout_configured)) missingChecks.push("checkoutConfigured");
    if (!Boolean(f.fulfillment_connected)) missingChecks.push("fulfillmentConnected");
    if (!Boolean(f.mobile_verified)) missingChecks.push("mobileVerified");
    if (!Boolean(f.sandbox_checkout_verified)) missingChecks.push("sandboxCheckoutVerified");
    if (missingChecks.length > 0) {
      throw new PolicyBlockedError(
        `Cannot publish incomplete funnel; missing verifications: ${missingChecks.join(", ")} (Section 9)`,
        "APPROVAL_REQUIRED",
        403,
      );
    }

    const nowIso = new Date().toISOString();
    await this.db.query(
      "UPDATE commercial_funnels SET published = TRUE, updated_at = $1 WHERE id = $2 AND workspace_id = $3",
      [nowIso, funnelId, workspaceId],
    );
    return { funnelId, published: true, publishedAtUtc: nowIso, simulated: true, runtimeVerified: false };
  }

  public async analyzeFunnelBottleneck(workspaceId: string, actorUserId: string, funnelId: string) {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const res = await this.db.query<{
      name: string;
      visitors_count: number;
      checkout_initiations: number;
      completed_purchases: number;
      payment_failures: number;
    }>(
      `SELECT name, visitors_count, checkout_initiations, completed_purchases, payment_failures
       FROM commercial_funnels WHERE id = $1 AND workspace_id = $2`,
      [funnelId, workspaceId],
    );
    const f = res.rows[0];
    if (!f) {
      throw new NotFoundError(`Funnel not found: ${funnelId}`);
    }
    // Historical caller-supplied metrics cannot be certified by this service.
    const visitors = this.allowFixturePublication ? Number(f.visitors_count) : 0;
    const checkouts = this.allowFixturePublication ? Number(f.checkout_initiations) : 0;
    const purchases = this.allowFixturePublication ? Number(f.completed_purchases) : 0;
    const failures = this.allowFixturePublication ? Number(f.payment_failures) : 0;

    const landingToCheckoutPct = visitors > 0 ? Math.round((checkouts / visitors) * 10000) / 100 : 0;
    const checkoutToPurchasePct = checkouts > 0 ? Math.round((purchases / checkouts) * 10000) / 100 : 0;
    const paymentFailurePct = checkouts > 0 ? Math.round((failures / checkouts) * 10000) / 100 : 0;

    const largestBottleneck =
      visitors === 0
        ? "insufficient_traffic"
        : paymentFailurePct >= 15
          ? "payment_failure_rate"
          : landingToCheckoutPct < 10
            ? "landing_to_checkout_drop"
            : checkoutToPurchasePct < 40
              ? "checkout_abandonment"
              : "healthy_conversion";

    return {
      funnelId,
      name: f.name,
      visitors,
      checkouts,
      purchases,
      landingToCheckoutPct,
      checkoutToPurchasePct,
      paymentFailurePct,
      largestBottleneck,
      sufficientSampleForExperiment: this.allowFixturePublication && visitors >= 30,
      metricsVerified: false,
      metricsSource: this.allowFixturePublication ? "synthetic_fixture" : "unverified_no_provider_evidence",
    };
  }

  /**
   * Section 24: Content-to-Revenue Attribution (Zero Double-Counting).
   */
  public async recordContentAttribution(params: {
    workspaceId: string;
    actorUserId: string;
    orderId: string;
    contentId: string;
    campaignId: string;
    platform: string;
    attributionModel: "first_touch" | "last_touch" | "assisted" | "direct" | "unknown";
    now?: Date;
  }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const orderRes = await this.db.query<{ amount_cents: number; status: string }>(
      "SELECT amount_cents, status FROM orders WHERE id = $1 AND workspace_id = $2",
      [params.orderId, params.workspaceId],
    );
    const order = orderRes.rows[0];
    if (!order || !["payment_verified", "fulfilled"].includes(order.status)) {
      throw new PolicyBlockedError(
        `Content attribution blocked: order "${params.orderId}" is not payment_verified (Section 24)`,
        "APPROVAL_REQUIRED",
        403,
      );
    }

    const existing = await this.db.query<{ id: string }>(
      `SELECT id FROM content_attributions
       WHERE workspace_id = $1 AND order_id = $2 AND attribution_model = $3`,
      [params.workspaceId, params.orderId, params.attributionModel],
    );
    if (existing.rows[0]) {
      return {
        attributionId: existing.rows[0].id,
        deduplicated: true,
        verifiedRevenueCents: Number(order.amount_cents),
      };
    }

    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO content_attributions
        (id, workspace_id, order_id, content_id, campaign_id, platform, attribution_model, verified_revenue_cents, recorded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        params.workspaceId,
        params.orderId,
        params.contentId.trim(),
        params.campaignId.trim(),
        params.platform.trim(),
        params.attributionModel,
        Number(order.amount_cents),
        nowIso,
      ],
    );
    return {
      attributionId: id,
      deduplicated: false,
      verifiedRevenueCents: Number(order.amount_cents),
    };
  }

  /**
   * Section 70: Workspace-Scoped Authorized Global Search & Command Palette.
   * Never leaks cross-workspace records or unauthorized private data.
   */
  public async globalSearch(workspaceId: string, actorUserId: string, query: string) {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const pattern = `%${query.trim().toLowerCase()}%`;
    const [customers, prospects, funnels, goals] = await Promise.all([
      this.db.query<{ id: string; full_name: string; normalized_email: string; journey_state: string }>(
        `SELECT id, full_name, normalized_email, journey_state FROM customer_profiles
         WHERE workspace_id = $1 AND (lower(full_name) LIKE $2 OR lower(normalized_email) LIKE $2) LIMIT 10`,
        [workspaceId, pattern],
      ),
      this.db.query<{ id: string; business_name: string; canonical_domain: string; stage: string }>(
        `SELECT id, business_name, canonical_domain, stage FROM prospect_businesses
         WHERE workspace_id = $1 AND (lower(business_name) LIKE $2 OR lower(canonical_domain) LIKE $2) LIMIT 10`,
        [workspaceId, pattern],
      ),
      this.db.query<{ id: string; name: string; offer_code: string; published: boolean | number }>(
        `SELECT id, name, offer_code, published FROM commercial_funnels
         WHERE workspace_id = $1 AND (lower(name) LIKE $2 OR lower(offer_code) LIKE $2) LIMIT 10`,
        [workspaceId, pattern],
      ),
      this.db.query<{ id: string; business_objective: string; status: string }>(
        `SELECT id, business_objective, status FROM persistent_goals
         WHERE workspace_id = $1 AND lower(business_objective) LIKE $2 LIMIT 10`,
        [workspaceId, pattern],
      ),
    ]);

    return {
      workspaceId,
      query: query.trim(),
      customers: customers.rows,
      prospects: prospects.rows,
      funnels: funnels.rows.map((f) => ({ ...f, published: Boolean(f.published) })),
      goals: goals.rows,
      totalMatches:
        customers.rows.length + prospects.rows.length + funnels.rows.length + goals.rows.length,
    };
  }
}
