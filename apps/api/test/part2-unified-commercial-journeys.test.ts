import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { UnifiedCommercialOsService } from "../src/modules/commerce/unified-commercial-os.js";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const TEST_SECRET = "test-secret-for-trinity-part2-unified-commercial-journeys-32ch";
const STRIPE_WH_SECRET = "whsec_test_part2_commercial_journeys_12345";

function signStripe(rawBody: string, secret: string): string {
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", secret).update(`${ts}.${rawBody}`, "utf8").digest("hex");
  return `t=${ts},v1=${sig}`;
}

describe("Part II — Unified Commercial OS (Customer 360, 17-State Journey, Universal Inbox, Funnel Factory, Attribution & Global Search)", () => {
  const closeables: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const close of closeables.splice(0)) {
      await close();
    }
  });

  it("certifies Customer 360, ambiguous merge safety, paid journey gate, single-agent inbox lock, funnel publish gate, zero-double-count attribution & cross-workspace search isolation", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const app = buildApiApplication({
      config: loadConfig({
        NODE_ENV: "test",
        PORT: "0",
        TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET,
        STRIPE_WEBHOOK_SECRET: STRIPE_WH_SECRET,
      }),
      db,
      logger: createLogger("error"),
    });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    const address = app.server.address();
    if (!address || typeof address === "string") {
      throw new Error("Failed to bind server");
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;
    closeables.push(async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    });

    const tokenOwner = app.services.auth.signToken("owner-daniela");
    const headers = {
      authorization: `Bearer ${tokenOwner}`,
      "content-type": "application/json",
    };

    const wsA = (
      await app.services.workspaces.createWorkspace({
        slug: "trinity-to-start",
        name: "Trinity To Start",
        ownerUserId: "owner-daniela",
      })
    ).workspace;
    const wsB = (
      await app.services.workspaces.createWorkspace({
        slug: "petwise",
        name: "PETWISE",
        ownerUserId: "owner-daniela",
      })
    ).workspace;

    const strict = new UnifiedCommercialOsService({ db, workspaces: app.services.workspaces, outbox: app.services.outbox });
    const unverified = await strict.createFunnel({workspaceId:wsA.id, actorUserId:"owner-daniela",
      name:"Unverified fixture",offerCode:"FALSE",funnelUrl:"https://example.invalid",
      checkoutConfigured:true,fulfillmentConnected:true,mobileVerified:true,sandboxCheckoutVerified:true,
      completedPurchases:500,visitorsCount:1000});
    await expect(strict.publishFunnel(wsA.id,"owner-daniela",unverified.funnelId)).rejects.toThrow(/independent provider/);
    const unverifiedAnalysis = await strict.analyzeFunnelBottleneck(wsA.id,"owner-daniela",unverified.funnelId);
    expect(unverifiedAnalysis.metricsVerified).toBe(false);
    expect(unverifiedAnalysis.purchases).toBe(0);

    // 1. Customer 360 Profile Upsert + Normalization + Ambiguous Name Protection (Section 5)
    const c1Res = await fetch(`${baseUrl}/v1/customers/profiles`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        email: "  Maria.Gomez@Example.COM ",
        phone: "+57 (300) 555-0199",
        fullName: "Maria Gomez",
        acquisitionSource: "instagram_reel_01",
        consentStatus: "granted",
      }),
    });
    expect(c1Res.status).toBe(201);
    const c1 = ((await c1Res.json()) as { customer: { customerId: string; normalizedEmail: string } }).customer;
    expect(c1.normalizedEmail).toBe("maria.gomez@example.com");

    // Same name, different email -> MUST flag ambiguousMergeFlagged, never auto-merge
    const c2Res = await fetch(`${baseUrl}/v1/customers/profiles`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        email: "maria.other@example.com",
        fullName: "Maria Gomez",
      }),
    });
    expect(c2Res.status).toBe(201);
    const c2 = ((await c2Res.json()) as { customer: { ambiguousMergeFlagged: boolean } }).customer;
    expect(c2.ambiguousMergeFlagged).toBe(true);

    // 2. Customer Journey Gate: cannot enter payment_confirmed / active_customer without verified paid order (Section 6)
    const unpaidTransition = await fetch(`${baseUrl}/v1/customers/journey/transition`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        customerId: c1.customerId,
        targetState: "active_customer",
      }),
    });
    expect(unpaidTransition.status).toBe(403);

    // Create product & verified paid order via signed Stripe webhook
    const prod = await app.services.commerce.registerProduct({
      workspaceId: wsA.id,
      code: "TRINITY_TO_START",
      name: "Trinity To Start",
      priceCents: 1300,
      stripePriceId: "price_test_tts_13",
      checkoutEnabled: true,
    });
    const order = await app.services.commerce.createOrder({
      workspaceId: wsA.id,
      productId: prod.id,
      customerRef: "maria.gomez@example.com",
    });

    // Unpaid content attribution MUST fail closed (403)
    const unpaidAttr = await fetch(`${baseUrl}/v1/attribution/content`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        orderId: order.id,
        contentId: "reel_001",
        campaignId: "camp_launch",
        platform: "instagram",
        attributionModel: "first_touch",
      }),
    });
    expect(unpaidAttr.status).toBe(403);

    const stripeRaw = JSON.stringify({
      id: "evt_part2_paid_1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_part2_1",
          payment_intent: "pi_part2_1",
          payment_status: "paid",
          amount_total: 1300,
          currency: "usd",
          metadata: { workspaceId: wsA.id, orderId: order.id },
        },
      },
    });
    const whRes = await fetch(`${baseUrl}/v1/commerce/webhooks/stripe`, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": signStripe(stripeRaw, STRIPE_WH_SECRET) },
      body: stripeRaw,
    });
    expect(whRes.status).toBe(200);

    // Now journey transition to active_customer succeeds & Customer 360 shows verified LTV = 1300¢
    const paidTransition = await fetch(`${baseUrl}/v1/customers/journey/transition`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        customerId: c1.customerId,
        targetState: "active_customer",
        verifiedOrderId: order.id,
      }),
    });
    expect(paidTransition.status).toBe(200);

    // 3. Content-to-Revenue Attribution (idempotent, zero double-counting — Section 24)
    const attr1 = await fetch(`${baseUrl}/v1/attribution/content`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        orderId: order.id,
        contentId: "reel_001",
        campaignId: "camp_launch",
        platform: "instagram",
        attributionModel: "first_touch",
      }),
    });
    expect(attr1.status).toBe(201);
    const attr2 = await fetch(`${baseUrl}/v1/attribution/content`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        orderId: order.id,
        contentId: "reel_001",
        campaignId: "camp_launch",
        platform: "instagram",
        attributionModel: "first_touch",
      }),
    });
    expect(attr2.status).toBe(200);
    expect(((await attr2.json()) as { attribution: { deduplicated: boolean } }).attribution.deduplicated).toBe(true);

    // 4. Universal Inbox + Refund Escalation + Single-Agent Ownership Lock (Section 7)
    const msgRes = await fetch(`${baseUrl}/v1/inbox/messages`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        customerId: c1.customerId,
        channel: "ghl_whatsapp",
        messageText: "Hi, I need a refund or help accessing my download link.",
      }),
    });
    expect(msgRes.status).toBe(201);
    const conv = ((await msgRes.json()) as {
      conversation: { conversationId: string; intent: string; approvalStatus: string };
    }).conversation;
    expect(conv.intent).toBe("refund_request");
    expect(conv.approvalStatus).toBe("escalated");

    // Agent 1 claims conversation -> succeeds
    const claim1 = await fetch(`${baseUrl}/v1/inbox/claim`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        conversationId: conv.conversationId,
        agentId: "agent-customer-success",
        draftReply: "We have verified your order and resent your private download link.",
      }),
    });
    expect(claim1.status).toBe(200);

    // Agent 2 tries to reply simultaneously -> blocked 409 Conflict!
    const claim2 = await fetch(`${baseUrl}/v1/inbox/claim`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        conversationId: conv.conversationId,
        agentId: "agent-sales-conversion",
        draftReply: "Simultaneous conflicting reply",
      }),
    });
    expect(claim2.status).toBe(409);

    // Verify Customer 360 aggregates verified LTV & conversation
    const c360Res = await fetch(
      `${baseUrl}/v1/customers/360?workspaceId=${wsA.id}&customerId=${c1.customerId}`,
      { headers },
    );
    expect(c360Res.status).toBe(200);
    const { customer360 } = (await c360Res.json()) as {
      customer360: { verifiedOrdersCount: number; lifetimeValueCents: number; conversations: unknown[] };
    };
    expect(customer360.verifiedOrdersCount).toBe(1);
    expect(customer360.lifetimeValueCents).toBe(1300);
    expect(customer360.conversations.length).toBe(1);

    // 5. Intelligent Funnel Factory: Incomplete publish blocked (403), verified publish allowed (200) & bottleneck analysis (Sections 8–10)
    const badFunnelRes = await fetch(`${baseUrl}/v1/funnels`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        name: "Incomplete Draft Funnel",
        offerCode: "TRINITY_TO_START",
        funnelUrl: "https://trinityai.studio/start-draft",
        checkoutConfigured: true,
        fulfillmentConnected: true,
        mobileVerified: true,
        sandboxCheckoutVerified: false,
      }),
    });
    const badFunnelId = ((await badFunnelRes.json()) as { funnel: { funnelId: string } }).funnel.funnelId;
    const blockPub = await fetch(`${baseUrl}/v1/funnels/publish`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId: wsA.id, funnelId: badFunnelId }),
    });
    expect(blockPub.status).toBe(403);

    const goodFunnelRes = await fetch(`${baseUrl}/v1/funnels`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        name: "Trinity To Start Launch Funnel",
        offerCode: "TRINITY_TO_START",
        funnelUrl: "https://trinityai.studio/start",
        checkoutConfigured: true,
        fulfillmentConnected: true,
        mobileVerified: true,
        sandboxCheckoutVerified: true,
        visitorsCount: 200,
        checkoutInitiations: 40,
        completedPurchases: 10,
        paymentFailures: 2,
      }),
    });
    const goodFunnelId = ((await goodFunnelRes.json()) as { funnel: { funnelId: string } }).funnel.funnelId;
    const okPub = await fetch(`${baseUrl}/v1/funnels/publish`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId: wsA.id, funnelId: goodFunnelId }),
    });
    expect(okPub.status).toBe(200);

    const bottleneckRes = await fetch(
      `${baseUrl}/v1/funnels/bottleneck?workspaceId=${wsA.id}&funnelId=${goodFunnelId}`,
      { headers },
    );
    expect(bottleneckRes.status).toBe(200);
    const { analysis } = (await bottleneckRes.json()) as {
      analysis: { largestBottleneck: string; sufficientSampleForExperiment: boolean };
    };
    expect(analysis.largestBottleneck).toBe("checkout_abandonment");
    expect(analysis.sufficientSampleForExperiment).toBe(true);

    // 6. Authorized Global Search + Cross-Workspace Isolation (Section 70 & Journey K)
    const searchWsA = await fetch(`${baseUrl}/v1/search/global`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId: wsA.id, query: "Maria" }),
    });
    expect(searchWsA.status).toBe(200);
    expect(((await searchWsA.json()) as { results: { totalMatches: number } }).results.totalMatches).toBeGreaterThanOrEqual(2);

    const searchWsB = await fetch(`${baseUrl}/v1/search/global`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId: wsB.id, query: "Maria" }),
    });
    expect(searchWsB.status).toBe(200);
    expect(((await searchWsB.json()) as { results: { totalMatches: number } }).results.totalMatches).toBe(0);

    // 7. Part II Section 22: Advanced Carousel Factory — Single-Slide Regeneration (without touching other slides)
    const campRes = await fetch(`${baseUrl}/v1/cinema/campaigns`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        title: "Trinity Studio Launch Carousel",
        commercialObjective: "Drive verified Trinity To Start sales",
        budgetCapCents: 200,
      }),
    });
    expect(campRes.status).toBe(201);
    const campaignId = ((await campRes.json()) as { campaign: { id: string } }).campaign.id;

    const carouselRes = await fetch(`${baseUrl}/v1/cinema/carousels`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        campaignId,
        title: "5 Reasons Autonomous Workflows Win",
        version: 1,
        slides: [
          { index: 1, headline: "Hook Slide", body: "Stop wasting 20 hours a week." },
          { index: 2, headline: "Old Slide 2", body: "Needs sharper commercial framing." },
          { index: 3, headline: "CTA Slide", body: "Start with Trinity To Start ($13)." },
        ],
      }),
    });
    expect(carouselRes.status).toBe(201);
    const carouselId = ((await carouselRes.json()) as { carousel: { id: string } }).carousel.id;

    const regenRes = await fetch(`${baseUrl}/v1/cinema/carousels/regenerate-slide`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        carouselId,
        slideIndex: 2,
        headline: "Verified Revenue First",
        body: "Every workflow ties directly to settled Stripe revenue.",
      }),
    });
    expect(regenRes.status).toBe(200);
    const regenBody = (await regenRes.json()) as {
      carousel: {
        version: number;
        regeneratedSlideIndex: number;
        untouchedSlideCount: number;
        slides: Array<{ index: number; headline: string; body: string }>;
      };
    };
    expect(regenBody.carousel.version).toBe(2);
    expect(regenBody.carousel.regeneratedSlideIndex).toBe(2);
    expect(regenBody.carousel.untouchedSlideCount).toBe(2);
    expect(regenBody.carousel.slides[0]?.headline).toBe("Hook Slide");
    expect(regenBody.carousel.slides[1]?.headline).toBe("Verified Revenue First");
    expect(regenBody.carousel.slides[2]?.headline).toBe("CTA Slide");

    const invalidSlideRes = await fetch(`${baseUrl}/v1/cinema/carousels/regenerate-slide`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        carouselId,
        slideIndex: 99,
        headline: "Missing",
        body: "Missing",
      }),
    });
    expect(invalidSlideRes.status).toBe(404);

    // 8. Part II Section 15: GHL & Trinity Native Workflow Conflict, Duplicate-Trigger & Loop Graph Analyzer
    const conflictGraphRes = await fetch(`${baseUrl}/v1/ghl/workflows/analyze`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        workflows: [
          {
            id: "ghl-wf-welcome",
            name: "GHL Welcome Email",
            source: "ghl",
            triggerEvent: "contact.created",
            outboundChannels: ["email"],
            nextWorkflowIds: ["trinity-wf-followup"],
          },
          {
            id: "trinity-wf-followup",
            name: "Trinity Native Followup",
            source: "trinity_native",
            triggerEvent: "contact.created",
            outboundChannels: ["email", "sms"],
            nextWorkflowIds: ["ghl-wf-welcome"],
          },
        ],
      }),
    });
    expect(conflictGraphRes.status).toBe(200);
    const conflictAnalysis = (await conflictGraphRes.json()) as {
      analysis: {
        safeToActivate: boolean;
        duplicateTriggers: Array<{ triggerEvent: string; crossSystemConflict: boolean }>;
        messagingCollisions: Array<{ channel: string }>;
        circularLoops: string[][];
      };
    };
    expect(conflictAnalysis.analysis.safeToActivate).toBe(false);
    expect(conflictAnalysis.analysis.duplicateTriggers[0]?.crossSystemConflict).toBe(true);
    expect(conflictAnalysis.analysis.messagingCollisions[0]?.channel).toBe("email");
    expect(conflictAnalysis.analysis.circularLoops.length).toBe(1);

    const cleanGraphRes = await fetch(`${baseUrl}/v1/ghl/workflows/analyze`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        workflows: [
          {
            id: "trinity-wf-lead",
            name: "Lead Qualification",
            source: "trinity_native",
            triggerEvent: "lead.captured",
            outboundChannels: ["email"],
            nextWorkflowIds: ["trinity-wf-fulfillment"],
          },
          {
            id: "trinity-wf-fulfillment",
            name: "Verified Payment Fulfillment",
            source: "trinity_native",
            triggerEvent: "payment.verified",
            outboundChannels: ["whatsapp"],
            nextWorkflowIds: [],
          },
        ],
      }),
    });
    expect(cleanGraphRes.status).toBe(200);
    expect(
      ((await cleanGraphRes.json()) as { analysis: { safeToActivate: boolean } }).analysis.safeToActivate,
    ).toBe(true);

    // 9. Edge-case 3-node circular loop (A -> B -> C -> A) & same-system duplicate trigger
    const threeCycleRes = await fetch(`${baseUrl}/v1/ghl/workflows/analyze`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA.id,
        workflows: [
          { id: "wf-a", name: "A", source: "ghl", triggerEvent: "deal.won", outboundChannels: [], nextWorkflowIds: ["wf-b", "unknown-ext"] },
          { id: "wf-b", name: "B", source: "ghl", triggerEvent: "deal.won", outboundChannels: [], nextWorkflowIds: ["wf-c"] },
          { id: "wf-c", name: "C", source: "ghl", triggerEvent: "invoice.paid", outboundChannels: [], nextWorkflowIds: ["wf-a"] },
        ],
      }),
    });
    expect(threeCycleRes.status).toBe(200);
    const threeCycle = (await threeCycleRes.json()) as {
      analysis: {
        safeToActivate: boolean;
        duplicateTriggers: Array<{ crossSystemConflict: boolean }>;
        circularLoops: string[][];
      };
    };
    expect(threeCycle.analysis.safeToActivate).toBe(false);
    expect(threeCycle.analysis.duplicateTriggers[0]?.crossSystemConflict).toBe(false);
    expect(threeCycle.analysis.circularLoops[0]).toHaveLength(4);
  });
});
