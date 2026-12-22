import { describe, expect, it } from "vitest";
import {
  AttributionCore,
  ghlAttributionState,
} from "../src/modules/revenue-engine/attribution-core.js";
import {
  MarketplaceSandboxAdapter,
  MockMarketplaceTransport,
  reconcilePayout,
  validateListingPrep,
  type ListingDraft,
} from "../src/modules/revenue-engine/marketplace-sandbox.js";
import {
  MockStorefrontTransport,
  StorefrontSandbox,
  type SandboxWebhookEvent,
} from "../src/modules/revenue-engine/storefront-sandbox.js";
import { fixedClock } from "../src/modules/revenue-engine/types.js";

/**
 * Layer 12 commerce sandboxes: marketplace + storefront + attribution.
 * Everything is sandbox/mock with obviously-fake fixture secrets; no live
 * transport is touched, no real revenue (baseline USD 0, production NO-GO).
 */

const NOW_ISO = "2026-12-22T12:00:00.000Z";
const NOW_EPOCH = Math.floor(new Date(NOW_ISO).getTime() / 1000);
const FAKE_WEBHOOK_SECRET = "fake-test-fixture-webhook-secret-not-real";

const draft = (overrides: Partial<ListingDraft> = {}): ListingDraft => ({
  marketplaceId: "etsy",
  title: "Sandbox Planner Printable Pack",
  tags: ["planner", "printable"],
  price: { amountMinor: 1200, currency: "USD" },
  files: [{ name: "planner.pdf", sizeBytes: 2048 }],
  aiGenerated: true,
  aiDisclosure: "Cover art generated with AI assistance and reviewed by the seller.",
  ...overrides,
});

describe("marketplace listing prep validation", () => {
  it("accepts a well-formed Etsy-shaped draft with AI disclosure", () => {
    const result = validateListingPrep(draft());
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it("blocks undisclosed AI content, bad price, missing files, duplicate tags", () => {
    const result = validateListingPrep(
      draft({
        aiDisclosure: "",
        price: { amountMinor: 0, currency: "USD" },
        files: [],
        tags: ["Planner", "planner"],
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.issues.join(" ")).toMatch(/aiDisclosure/);
    expect(result.issues.join(" ")).toMatch(/price\.amountMinor/);
    expect(result.issues.join(" ")).toMatch(/deliverable file/);
    expect(result.issues.join(" ")).toMatch(/duplicate tag/);
  });

  it("enforces per-channel shape (Etsy tag cap) and file extensions", () => {
    const tooManyTags = validateListingPrep(
      draft({ tags: Array.from({ length: 14 }, (_, i) => `tag${i}`) }),
    );
    expect(tooManyTags.ok).toBe(false);
    expect(tooManyTags.issues.join(" ")).toMatch(/too many tags/);
    const badFile = validateListingPrep(draft({ files: [{ name: "malware.exe", sizeBytes: 10 }] }));
    expect(badFile.issues.join(" ")).toMatch(/unsupported extension/);
    // Same 14 tags fit the Shopify-shaped cap.
    expect(
      validateListingPrep(
        draft({ marketplaceId: "shopify", tags: Array.from({ length: 14 }, (_, i) => `tag${i}`) }),
      ).ok,
    ).toBe(true);
  });
});

describe("marketplace sandbox publish", () => {
  it.each(["etsy", "gumroad", "shopify"] as const)(
    "mock-publishes %s to the sandbox store only",
    async (marketplaceId) => {
      const transport = new MockMarketplaceTransport();
      const adapter = new MarketplaceSandboxAdapter({ marketplaceId, transport });
      const result = await adapter.publish(draft({ marketplaceId }));
      expect(result.state).toBe("published_sandbox");
      if (result.state === "published_sandbox") {
        expect(result.externalId).toContain("sandbox_");
        expect(result.status).toBe("sandbox_published_not_live");
        expect(result.realRevenueBaselineMinor).toBe(0);
      }
      expect(transport.calls).toBe(1);
      expect(adapter.channelState()).toBe("sandbox_only");
    },
  );

  it.each(["kdp", "payhip", "framer"] as const)(
    "%s remains guided_manual: publish returns manual_required, transport untouched",
    async (marketplaceId) => {
      const transport = new MockMarketplaceTransport();
      const adapter = new MarketplaceSandboxAdapter({ marketplaceId, transport });
      const result = await adapter.publish(draft({ marketplaceId }));
      expect(result.state).toBe("manual_required");
      expect(result.transportTouched).toBe(false);
      expect(transport.calls).toBe(0);
      expect(adapter.channelState()).toBe("manual_required");
    },
  );

  it("live publish blocked without credentials/approval, transport untouched", async () => {
    const transport = new MockMarketplaceTransport();
    const adapter = new MarketplaceSandboxAdapter({ marketplaceId: "etsy", mode: "live", transport });
    const result = await adapter.publish(draft());
    expect(result.state).toBe("blocked_live");
    if (result.state === "blocked_live") {
      expect(result.reason).toMatch(/missing credentials/);
      expect(result.reason).toMatch(/owner approval/);
    }
    expect(transport.calls).toBe(0);
  });

  it("live publish still blocked even with credential names + owner approval (no live transport wired)", async () => {
    const transport = new MockMarketplaceTransport();
    const adapter = new MarketplaceSandboxAdapter({
      marketplaceId: "gumroad",
      mode: "live",
      transport,
      presentCredentialKeys: ["GUMROAD_ACCESS_TOKEN"],
      ownerApprovedLive: true,
    });
    const result = await adapter.publish(draft({ marketplaceId: "gumroad" }));
    expect(result.state).toBe("blocked_live");
    expect(transport.calls).toBe(0);
  });

  it("invalid draft publishes nothing", async () => {
    const transport = new MockMarketplaceTransport();
    const adapter = new MarketplaceSandboxAdapter({ marketplaceId: "shopify", transport });
    const result = await adapter.publish(draft({ marketplaceId: "shopify", title: "x" }));
    expect(result.state).toBe("invalid");
    expect(transport.calls).toBe(0);
  });
});

describe("marketplace order/refund import + payout reconciliation", () => {
  it("imports orders/refunds with dedup and rejection, minor units", () => {
    const adapter = new MarketplaceSandboxAdapter({ marketplaceId: "gumroad" });
    const orders = adapter.importOrders([
      { externalId: "ord_1", gross: { amountMinor: 1200, currency: "USD" } },
      { externalId: "ord_2", gross: { amountMinor: 800, currency: "USD" } },
      { externalId: "ord_1", gross: { amountMinor: 1200, currency: "USD" } },
      { externalId: "ord_bad", gross: { amountMinor: -5, currency: "USD" } },
      { externalId: "ord_eur", gross: { amountMinor: 100, currency: "EUR" } },
    ]);
    expect(orders.imported).toHaveLength(2);
    expect(orders.duplicateExternalIds).toEqual(["ord_1"]);
    expect(orders.rejected.map((r) => r.externalId).sort()).toEqual(["ord_bad", "ord_eur"]);
    expect(orders.totalMinor).toBe(2000);
    expect(orders.realRevenueBaselineMinor).toBe(0);

    const refunds = adapter.importRefunds([
      { externalId: "ref_1", orderExternalId: "ord_2", amount: { amountMinor: 300, currency: "USD" } },
      { externalId: "ref_1", orderExternalId: "ord_2", amount: { amountMinor: 300, currency: "USD" } },
    ]);
    expect(refunds.imported).toHaveLength(1);
    expect(refunds.totalMinor).toBe(300);
    expect(adapter.importedTotals()).toEqual({
      ordersMinor: 2000,
      refundsMinor: 300,
      orderCount: 2,
      refundCount: 1,
    });
  });

  it("reconciles gross - fees - refunds = payout; mismatch flagged", () => {
    const matched = reconcilePayout({
      gross: { amountMinor: 2000, currency: "USD" },
      fees: { amountMinor: 200, currency: "USD" },
      refunds: { amountMinor: 300, currency: "USD" },
      payout: { amountMinor: 1500, currency: "USD" },
    });
    expect(matched.status).toBe("matched");
    expect(matched.mismatchMinor).toBe(0);

    const mismatched = reconcilePayout({
      gross: { amountMinor: 2000, currency: "USD" },
      fees: { amountMinor: 200, currency: "USD" },
      refunds: { amountMinor: 300, currency: "USD" },
      payout: { amountMinor: 1499, currency: "USD" },
    });
    expect(mismatched.status).toBe("mismatch_flagged");
    expect(mismatched.expectedPayoutMinor).toBe(1500);
    expect(mismatched.mismatchMinor).toBe(-1);
  });

  it("reconciles from imported records and rejects currency mixing", () => {
    const adapter = new MarketplaceSandboxAdapter({ marketplaceId: "etsy" });
    adapter.importOrders([{ externalId: "o1", gross: { amountMinor: 2000, currency: "USD" } }]);
    adapter.importRefunds([
      { externalId: "r1", orderExternalId: "o1", amount: { amountMinor: 300, currency: "USD" } },
    ]);
    const ok = adapter.reconcileImportedPayout({
      fees: { amountMinor: 200, currency: "USD" },
      payout: { amountMinor: 1500, currency: "USD" },
    });
    expect(ok.status).toBe("matched");
    expect(() =>
      reconcilePayout({
        gross: { amountMinor: 1, currency: "USD" },
        fees: { amountMinor: 0, currency: "EUR" },
        refunds: { amountMinor: 0, currency: "USD" },
        payout: { amountMinor: 1, currency: "USD" },
      }),
    ).toThrow(/currency mismatch/);
  });
});

// ---------------------------------------------------------------------------
// Storefront sandbox
// ---------------------------------------------------------------------------

const makeStorefront = (overrides: Partial<ConstructorParameters<typeof StorefrontSandbox>[0]> = {}) =>
  new StorefrontSandbox({
    webhookSecretFixture: FAKE_WEBHOOK_SECRET,
    clock: fixedClock(NOW_ISO),
    ...overrides,
  });

async function paidStorefront() {
  const transport = new MockStorefrontTransport();
  const store = makeStorefront({ transport });
  const checkout = await store.createCheckout({
    orderId: "order_1",
    customerRef: "cust_sandbox_1",
    productId: "prod_planner",
    amount: { amountMinor: 1200, currency: "USD" },
    idempotencyKey: "checkout-key-1",
  });
  if (checkout.state !== "session_created") throw new Error("expected session_created");
  const event: SandboxWebhookEvent = {
    eventId: "evt_sandbox_1",
    type: "checkout.session.completed",
    sessionId: checkout.sessionId,
    amountMinor: 1200,
    currency: "USD",
    livemode: false,
  };
  const payload = JSON.stringify(event);
  const result = store.handleWebhook({ payload, signatureHeader: store.signWebhook(payload) });
  return { store, transport, checkout, event, payload, result };
}

describe("storefront sandbox checkout + webhook + entitlement", () => {
  it("E2E: checkout -> signed webhook -> entitlement -> signed download", async () => {
    const { store, result } = await paidStorefront();
    expect(result.state).toBe("processed");
    expect(result.order?.state).toBe("paid");
    expect(result.entitlement?.status).toBe("active");
    expect(result.realRevenueBaselineMinor).toBe(0);

    const { token, expiresAt } = store.issueDownloadToken(result.entitlement!.entitlementId);
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(new Date(NOW_ISO).getTime());
    expect(store.verifyDownloadToken(token)).toEqual({
      ok: true,
      entitlementId: result.entitlement!.entitlementId,
      productId: "prod_planner",
    });
    expect(store.sandboxSummary().netSandboxMinorByCurrency).toEqual({ USD: 1200 });
  });

  it("checkout creation dedupes on idempotency key; conflicting reuse throws", async () => {
    const transport = new MockStorefrontTransport();
    const store = makeStorefront({ transport });
    const input = {
      orderId: "order_1",
      customerRef: "cust_1",
      productId: "prod_1",
      amount: { amountMinor: 500, currency: "USD" },
      idempotencyKey: "key-1",
    };
    const first = await store.createCheckout(input);
    const second = await store.createCheckout(input);
    expect(first.state).toBe("session_created");
    expect(second.state).toBe("deduplicated");
    expect(transport.calls).toBe(1);
    await expect(
      store.createCheckout({ ...input, amount: { amountMinor: 999, currency: "USD" } }),
    ).rejects.toThrow(/different checkout payload/);
  });

  it("bad webhook signature rejected with no state change", async () => {
    const { store, checkout } = await (async () => {
      const transport = new MockStorefrontTransport();
      const s = makeStorefront({ transport });
      const c = await s.createCheckout({
        orderId: "order_1",
        customerRef: "cust_1",
        productId: "prod_1",
        amount: { amountMinor: 1200, currency: "USD" },
        idempotencyKey: "k1",
      });
      if (c.state !== "session_created") throw new Error("setup");
      return { store: s, checkout: c };
    })();
    const payload = JSON.stringify({
      eventId: "evt_bad",
      type: "checkout.session.completed",
      sessionId: checkout.sessionId,
      amountMinor: 1200,
      currency: "USD",
      livemode: false,
    } satisfies SandboxWebhookEvent);
    expect(() =>
      store.handleWebhook({ payload, signatureHeader: `t=${NOW_EPOCH},v1=${"0".repeat(64)}` }),
    ).toThrow(/signature verification failed/);
    expect(store.getOrder("order_1")?.state).toBe("pending_payment");
  });

  it("stale webhook timestamp rejected as replay; replayed event deduped", async () => {
    const { store, payload } = await paidStorefront();
    // Same event, fresh signature: deduplicated, no second entitlement.
    const replay = store.handleWebhook({ payload, signatureHeader: store.signWebhook(payload) });
    expect(replay.state).toBe("deduplicated");
    expect(store.sandboxSummary().netSandboxMinorByCurrency).toEqual({ USD: 1200 });

    // Correctly signed but outside the replay window: rejected.
    const staleHeader = store.signWebhook(payload, NOW_EPOCH - 10_000);
    expect(() => store.handleWebhook({ payload, signatureHeader: staleHeader })).toThrow(
      /replay window/,
    );
  });

  it("webhook idempotency-key dedup and amount mismatch rejection", async () => {
    const { store, checkout } = await paidStorefront();
    const refundPayload = JSON.stringify({
      eventId: "evt_refund_1",
      type: "charge.refunded",
      sessionId: checkout.sessionId,
      amountMinor: 1200,
      currency: "USD",
      livemode: false,
    } satisfies SandboxWebhookEvent);
    const first = store.handleWebhook({
      payload: refundPayload,
      signatureHeader: store.signWebhook(refundPayload),
      idempotencyKey: "wh-key-1",
    });
    expect(first.state).toBe("processed");
    const again = store.handleWebhook({
      payload: JSON.stringify({ ...JSON.parse(refundPayload), eventId: "evt_refund_2" }),
      signatureHeader: store.signWebhook(
        JSON.stringify({ ...JSON.parse(refundPayload), eventId: "evt_refund_2" }),
      ),
      idempotencyKey: "wh-key-1",
    });
    expect(again.state).toBe("deduplicated");
    expect(store.getOrder("order_1")?.refundedMinor).toBe(1200);
  });

  it("expired download token refused; tampered token refused", async () => {
    const { store, result } = await paidStorefront();
    const { token } = store.issueDownloadToken(result.entitlement!.entitlementId);
    const later = new Date(new Date(NOW_ISO).getTime() + 2 * 3600 * 1000);
    expect(store.verifyDownloadToken(token, later)).toEqual({ ok: false, reason: "expired" });
    expect(store.verifyDownloadToken(`${token.slice(0, -2)}ff`)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(store.verifyDownloadToken("not-a-token")).toEqual({ ok: false, reason: "malformed" });
  });

  it("full refund revokes entitlement and blocks download", async () => {
    const { store, checkout, result } = await paidStorefront();
    const { token } = store.issueDownloadToken(result.entitlement!.entitlementId);
    const payload = JSON.stringify({
      eventId: "evt_refund_full",
      type: "charge.refunded",
      sessionId: checkout.sessionId,
      amountMinor: 1200,
      currency: "USD",
      livemode: false,
    } satisfies SandboxWebhookEvent);
    const refund = store.handleWebhook({ payload, signatureHeader: store.signWebhook(payload) });
    expect(refund.order?.state).toBe("refunded");
    expect(refund.entitlement?.status).toBe("revoked");
    expect(store.getEntitlement(result.entitlement!.entitlementId)?.status).toBe("revoked");
    expect(store.verifyDownloadToken(token)).toEqual({
      ok: false,
      reason: "entitlement_not_active",
    });
    expect(() => store.issueDownloadToken(result.entitlement!.entitlementId)).toThrow(/revoked/);
    expect(store.sandboxSummary().netSandboxMinorByCurrency).toEqual({ USD: 0 });
  });

  it("chargeback suspends entitlement", async () => {
    const { store, checkout, result } = await paidStorefront();
    const payload = JSON.stringify({
      eventId: "evt_dispute_1",
      type: "charge.dispute.created",
      sessionId: checkout.sessionId,
      amountMinor: 1200,
      currency: "USD",
      livemode: false,
    } satisfies SandboxWebhookEvent);
    const dispute = store.handleWebhook({ payload, signatureHeader: store.signWebhook(payload) });
    expect(dispute.order?.state).toBe("chargeback");
    expect(dispute.entitlement?.status).toBe("suspended_chargeback");
    expect(store.getEntitlement(result.entitlement!.entitlementId)?.status).toBe(
      "suspended_chargeback",
    );
  });

  it("ambiguous POST => reconciliation_required, no retry under same or new key", async () => {
    const transport = new MockStorefrontTransport({ behavior: "ambiguous" });
    const store = makeStorefront({ transport });
    const input = {
      orderId: "order_amb",
      customerRef: "cust_1",
      productId: "prod_1",
      amount: { amountMinor: 700, currency: "USD" },
      idempotencyKey: "amb-key-1",
    };
    const first = await store.createCheckout(input);
    expect(first.state).toBe("reconciliation_required");
    expect(transport.calls).toBe(1);

    const sameKey = await store.createCheckout(input);
    expect(sameKey.state).toBe("reconciliation_required");
    const newKey = await store.createCheckout({ ...input, idempotencyKey: "amb-key-2" });
    expect(newKey.state).toBe("reconciliation_required");
    if (newKey.state === "reconciliation_required") {
      expect(newKey.retryPolicy).toBe("never_retry_new_key_reconcile_first");
    }
    expect(transport.calls).toBe(1); // never retried
  });

  it("live mode blocked before transport; live-shaped key blocked; fixture secret enforced", async () => {
    const transport = new MockStorefrontTransport();
    const liveStore = makeStorefront({ transport, mode: "live" });
    const blocked = await liveStore.createCheckout({
      orderId: "o_live",
      customerRef: "c",
      productId: "p",
      amount: { amountMinor: 100, currency: "USD" },
      idempotencyKey: "live-1",
    });
    expect(blocked.state).toBe("blocked_live");
    expect(transport.calls).toBe(0);

    const liveKey = ["sk", "live", "x".repeat(24)].join("_");
    const keyStore = makeStorefront({ transport, processorKey: liveKey, ownerApprovedLive: true });
    const blockedByKey = await keyStore.createCheckout({
      orderId: "o_live2",
      customerRef: "c",
      productId: "p",
      amount: { amountMinor: 100, currency: "USD" },
      idempotencyKey: "live-2",
    });
    expect(blockedByKey.state).toBe("blocked_live");
    expect(transport.calls).toBe(0);

    expect(
      () => new StorefrontSandbox({ webhookSecretFixture: "a-real-looking-secret-value-123456" }),
    ).toThrow(/obviously-fake/);
  });

  it("livemode webhook event blocked", async () => {
    const { store, checkout } = await paidStorefront();
    const payload = JSON.stringify({
      eventId: "evt_live",
      type: "charge.refunded",
      sessionId: checkout.sessionId,
      amountMinor: 1200,
      currency: "USD",
      livemode: true,
    } satisfies SandboxWebhookEvent);
    const result = store.handleWebhook({ payload, signatureHeader: store.signWebhook(payload) });
    expect(result.state).toBe("blocked_live");
    expect(store.getOrder("order_1")?.state).toBe("paid");
  });
});

// ---------------------------------------------------------------------------
// Attribution core
// ---------------------------------------------------------------------------

describe("attribution core (consent, suppression, models)", () => {
  const utm = (campaign: string) => ({ source: "newsletter", medium: "email", campaign });

  it("no consent => aggregate only, contact dropped, no personal attribution", () => {
    const core = new AttributionCore({ clock: fixedClock(NOW_ISO) });
    const touch = core.recordTouch({
      contactRef: "person@example.invalid",
      consent: false,
      utm: utm("launch"),
    });
    expect(touch.contactRef).toBeNull();
    expect(touch.personalAttribution).toBe(false);
    const attribution = core.attributeOrder({
      orderId: "ord_1",
      contactRef: "person@example.invalid",
      consent: false,
      amount: { amountMinor: 1200, currency: "USD" },
      model: "last_touch",
    });
    expect(attribution.kind).toBe("unattributed_no_consent");
    expect(attribution.campaign).toBeNull();
    const revenue = core.campaignRevenue("launch");
    expect(revenue.aggregateTouches).toBe(1);
    expect(revenue.personalTouches).toBe(0);
    expect(revenue.attributedOrders).toBe(0);
    expect(revenue.realRevenueBaselineMinor).toBe(0);
  });

  it("first-touch and last-touch models attribute campaign revenue in minor units", () => {
    const core = new AttributionCore({ clock: fixedClock(NOW_ISO) });
    core.recordTouch({
      contactRef: "buyer@example.invalid",
      consent: true,
      utm: utm("first_campaign"),
      occurredAt: "2026-12-20T00:00:00.000Z",
    });
    core.recordTouch({
      contactRef: "buyer@example.invalid",
      consent: true,
      utm: utm("last_campaign"),
      occurredAt: "2026-12-21T00:00:00.000Z",
    });
    const first = core.attributeOrder({
      orderId: "ord_first",
      contactRef: "buyer@example.invalid",
      consent: true,
      amount: { amountMinor: 1000, currency: "USD" },
      model: "first_touch",
    });
    const last = core.attributeOrder({
      orderId: "ord_last",
      contactRef: "buyer@example.invalid",
      consent: true,
      amount: { amountMinor: 2500, currency: "USD" },
      model: "last_touch",
    });
    expect(first.campaign).toBe("first_campaign");
    expect(last.campaign).toBe("last_campaign");
    expect(core.campaignRevenue("first_campaign").revenueMinorByCurrency).toEqual({ USD: 1000 });
    expect(core.campaignRevenue("last_campaign").revenueMinorByCurrency).toEqual({ USD: 2500 });

    // Re-attribution dedupes: no double revenue.
    const again = core.attributeOrder({
      orderId: "ord_last",
      contactRef: "buyer@example.invalid",
      consent: true,
      amount: { amountMinor: 2500, currency: "USD" },
      model: "last_touch",
    });
    expect(again.deduplicated).toBe(true);
    expect(core.campaignRevenue("last_campaign").attributedOrders).toBe(1);
  });

  it("suppressed contact: touch drops personal data and outreach blocked first", () => {
    const core = new AttributionCore({
      clock: fixedClock(NOW_ISO),
      suppressionList: ["opted-out@example.invalid"],
    });
    const touch = core.recordTouch({
      contactRef: "Opted-Out@example.invalid",
      consent: true,
      utm: utm("launch"),
    });
    expect(touch.suppressed).toBe(true);
    expect(touch.contactRef).toBeNull();

    const attempt = core.attemptOutreach({
      contactRef: "opted-out@example.invalid",
      campaign: "launch",
      channel: "email",
    });
    expect(attempt.state).toBe("blocked");
    expect(attempt.sent).toBe(false);
    expect(attempt.reason).toBe("suppressed");
  });

  it("outbound disabled by default; even enabled flag cannot send (no transport)", () => {
    const core = new AttributionCore({ clock: fixedClock(NOW_ISO) });
    expect(
      core.attemptOutreach({ contactRef: "a@example.invalid", campaign: "c", channel: "email" })
        .reason,
    ).toBe("outbound_disabled");
    const enabled = new AttributionCore({ clock: fixedClock(NOW_ISO), outboundEnabled: true });
    const attempt = enabled.attemptOutreach({
      contactRef: "a@example.invalid",
      campaign: "c",
      channel: "email",
    });
    expect(attempt.sent).toBe(false);
    expect(attempt.reason).toBe("no_outbound_transport_wired");
  });

  it("GHL wiring sandbox-wired in Layer 13, live blocked", () => {
    expect(ghlAttributionState().state).toBe("sandbox_wired_live_blocked");
    expect(ghlAttributionState().outboundEnabled).toBe(false);
    expect(new AttributionCore().ghlAttributionState().state).toBe("sandbox_wired_live_blocked");
  });
});
