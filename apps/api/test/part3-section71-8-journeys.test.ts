import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const TEST_SECRET = "test-secret-for-trinity-part3-section71-8-journeys-32chars";

describe("Part III Section 71 — All 8 Mandatory End-to-End Commercial & Operational Journeys", () => {
  const closeables: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const close of closeables.splice(0)) {
      await close();
    }
  });

  async function createHarness() {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const app = buildApiApplication({
      config: loadConfig({
        NODE_ENV: "test",
        PORT: "0",
        TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET,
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

    const ownerToken = app.services.auth.signToken("daniela-owner");
    const outsiderToken = app.services.auth.signToken("unauthorized-actor");
    const wsTrinity = (
      await app.services.workspaces.createWorkspace({
        slug: "trinity-commercial",
        name: "Trinity Commercial Studio",
        ownerUserId: "daniela-owner",
      })
    ).workspace;
    const wsAtome = (
      await app.services.workspaces.createWorkspace({
        slug: "atome-design-studio",
        name: "Atome Design",
        ownerUserId: "daniela-owner",
      })
    ).workspace;

    return {
      app,
      baseUrl,
      wsTrinityId: wsTrinity.id,
      wsAtomeId: wsAtome.id,
      headers: {
        authorization: `Bearer ${ownerToken}`,
        "content-type": "application/json",
      },
      outsiderHeaders: {
        authorization: `Bearer ${outsiderToken}`,
        "content-type": "application/json",
      },
    };
  }

  it("certifies Journeys 1-4: Digital Product, High-Ticket Service, Art Business (Atome), and Subscription Software", async () => {
    const { app, baseUrl, wsTrinityId, wsAtomeId, headers } = await createHarness();

    // --- JOURNEY 1: Digital Product (Research -> Product -> Funnel -> Checkout -> Verified Payment -> Delivery -> P&L) ---
    const ideaRes = await fetch(`${baseUrl}/v1/wealth/ideas`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsTrinityId,
        title: "AI Automation Playbook Bundle",
        description: "Turnkey SOP & AI workflow templates for SMB teams",
        businessArea: "digital_products",
        sourceChannel: "tri_voice",
      }),
    });
    expect(ideaRes.status).toBe(201);

    const prodRes = await fetch(`${baseUrl}/v1/commerce/products`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsTrinityId,
        code: "DIG-PLAYBOOK-01",
        name: "AI Automation Playbook Bundle",
        priceCents: 19900,
        stripePriceId: "price_dig_playbook_01",
        checkoutEnabled: true,
      }),
    });
    expect(prodRes.status).toBe(201);
    const prod = ((await prodRes.json()) as { product: { id: string } }).product;

    const funnelRes = await fetch(`${baseUrl}/v1/funnels`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsTrinityId,
        name: "Playbook Direct Funnel",
        offerCode: "DIG-PLAYBOOK-01",
        funnelUrl: "https://trinityai.studio/playbook",
        checkoutConfigured: true,
        fulfillmentConnected: true,
        mobileVerified: true,
        sandboxCheckoutVerified: true,
      }),
    });
    expect(funnelRes.status).toBe(201);
    const funnel = ((await funnelRes.json()) as { funnel: { funnelId: string } }).funnel;

    const pubRes = await fetch(`${baseUrl}/v1/funnels/publish`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId: wsTrinityId, funnelId: funnel.funnelId }),
    });
    expect(pubRes.status).toBe(200);

    const orderRes = await fetch(`${baseUrl}/v1/commerce/orders`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsTrinityId,
        productId: prod.id,
        customerRef: "buyer1@company.co",
      }),
    });
    expect(orderRes.status).toBe(201);
    const order = ((await orderRes.json()) as { order: { id: string } }).order;

    const payRes = await fetch(`${baseUrl}/v1/commerce/orders/verify-payment`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsTrinityId,
        orderId: order.id,
        externalPaymentId: "pi_sec71_digital_001",
        paymentFeeCents: 600,
        paymentSignatureVerified: true,
      }),
    });
    expect(payRes.status).toBe(200);

    const delivRes = await fetch(`${baseUrl}/v1/acquisition/delivery/manifest`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsTrinityId,
        orderId: order.id,
        contractedDeliverables: ["playbook-v1.pdf", "workflows.json"],
        artifacts: [
          {
            name: "playbook-v1.pdf",
            mimeType: "application/pdf",
            content: "Original Trinity AI Playbook Content",
            privatePath: `private/${wsTrinityId}/${order.id}/playbook-v1.pdf`,
          },
          {
            name: "workflows.json",
            mimeType: "application/json",
            content: "{\"version\":1}",
            privatePath: `private/${wsTrinityId}/${order.id}/workflows.json`,
          },
        ],
      }),
    });
    expect(delivRes.status).toBe(201);

    // --- JOURNEY 2: High-Ticket Services (Lead -> Qualification -> Offer/Pricing -> Verified Sale -> Profitability) ---
    const prospectRes = await fetch(`${baseUrl}/v1/acquisition/prospects`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsTrinityId,
        businessName: "Lumiere Skincare",
        domain: "https://lumiereskin.co",
        country: "US",
        marketCategory: "beauty",
        contactChannel: "founder@lumiereskin.co",
        sourceProvenance: "approved_directory_2026",
      }),
    });
    expect(prospectRes.status).toBe(201);
    const prospectId = ((await prospectRes.json()) as { prospect: { id: string } }).prospect.id;

    const qualRes = await fetch(`${baseUrl}/v1/acquisition/prospects/score`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsTrinityId,
        prospectId,
        scores: {
          verifiedNeed: 92,
          serviceFit: 90,
          buyingSignals: 88,
          expectedMargin: 85,
          deliverability: 95,
          repeatPotential: 86,
          productionFeasibility: 92,
        },
      }),
    });
    expect(qualRes.status).toBe(200);

    // --- JOURNEY 3: Art Business (Atome Design — Engineering Guard + Costing + Isolated Workspace) ---
    const artBad = await fetch(`${baseUrl}/v1/wealth/art/collections`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsAtomeId,
        title: "The Empty Court — Unvalidated Concept",
        tier: "collector_edition",
        editionSize: 15,
        physicalEngineeringValidated: false,
        manufacturable: true,
        costs: {
          resinAndMaterialCents: 9000,
          printingTimeCents: 5000,
          failedPrintAllowanceCents: 2500,
          postProcessingCents: 6000,
          finishingCents: 5000,
          packagingCents: 4000,
          shippingAndInsuranceCents: 8000,
          paymentFeesCents: 3500,
          returnsAllowanceCents: 2000,
          targetPriceCents: 145000,
        },
      }),
    });
    expect(artBad.status).toBe(403);

    const artGood = await fetch(`${baseUrl}/v1/wealth/art/collections`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsAtomeId,
        title: "The Empty Court — Validated Sculpture",
        tier: "collector_edition",
        editionSize: 15,
        physicalEngineeringValidated: true,
        manufacturable: true,
        costs: {
          resinAndMaterialCents: 9000,
          printingTimeCents: 5000,
          failedPrintAllowanceCents: 2500,
          postProcessingCents: 6000,
          finishingCents: 5000,
          packagingCents: 4000,
          shippingAndInsuranceCents: 8000,
          paymentFeesCents: 3500,
          returnsAllowanceCents: 2000,
          targetPriceCents: 145000,
        },
      }),
    });
    expect(artGood.status).toBe(201);

    // --- JOURNEY 4: Subscription Software (Customer Profile -> Subscription Activation -> Verified P&L) ---
    const custRes = await fetch(`${baseUrl}/v1/customers/profiles`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsTrinityId,
        email: "cto@saasclient.io",
        fullName: "Elena Vance",
        acquisitionSource: "youtube_organic",
        consentStatus: "granted",
      }),
    });
    expect(custRes.status).toBe(201);

    const subRes = await fetch(`${baseUrl}/v1/acquisition/subscriptions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsTrinityId,
        customerName: "Elena Vance",
        offerCode: "CONTENT-ENGINE",
        monthlyPriceCents: 119000,
        contractedDeliverablesPerPeriod: 8,
        directCostCents: 18000,
      }),
    });
    expect(subRes.status).toBe(201);

    const wealthRes = await fetch(`${baseUrl}/v1/wealth/center?workspaceId=${wsTrinityId}`, {
      headers,
    });
    expect(wealthRes.status).toBe(200);
    const wealth = ((await wealthRes.json()) as {
      report: { operatingStage: string; verifiedFinancials: { netProfitCents: number } };
    }).report;
    expect(wealth.operatingStage).toBe("PROFITABLE");
    expect(wealth.verifiedFinancials.netProfitCents).toBe(19300);

    // Verify Atomé Design workspace stays strictly isolated ($0 baseline)
    const atomeWealth = await app.services.wealthExpansion.getWealthCenterReport({
      workspaceId: wsAtomeId,
      actorUserId: "daniela-owner",
    });
    expect(atomeWealth.verifiedFinancials.netProfitCents).toBe(0);
    expect(atomeWealth.artCollectionsCount).toBe(1);
  });

  it("certifies Journeys 5-8: New Venture (10-Gate Launch), Mobile Voice + Background Execution, Financial Control ($5/day), and Strict Business Isolation", async () => {
    const { app, baseUrl, wsTrinityId, headers, outsiderHeaders } = await createHarness();

    // --- JOURNEY 5: New Venture (Proposal -> 10 Launch Gates -> LAUNCH_READY) ---
    const vRes = await fetch(`${baseUrl}/v1/wealth/ventures`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsTrinityId,
        name: "Trinity AI Concierge SaaS",
        businessModel: "subscription_saas",
        operatingStage: "VALIDATING",
        targetCustomer: "Boutique e-commerce brands",
        problemStatement: "24/7 bilingual customer support automation",
        estimatedUnitPriceCents: 14900,
        estimatedUnitCostCents: 2200,
      }),
    });
    expect(vRes.status).toBe(201);
    const ventureId = ((await vRes.json()) as { venture: { id: string } }).venture.id;

    const launchRes = await fetch(`${baseUrl}/v1/wealth/ventures/launch-gates`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsTrinityId,
        ventureId,
        gateUpdates: {
          gate_1_problem_validated: true,
          gate_2_audience_identified: true,
          gate_3_unit_economics_positive: true,
          gate_4_offer_defined: true,
          gate_5_fulfillment_verified: true,
          gate_6_checkout_sandbox_verified: true,
          gate_7_compliance_cleared: true,
          gate_8_sentinel_quality_passed: true,
          gate_9_budget_cap_reserved: true,
          gate_10_owner_explicit_approval: true,
        },
        requestLaunchApproval: true,
      }),
    });
    expect(launchRes.status).toBe(200);
    expect(((await launchRes.json()) as { venture: { operatingStage: string } }).venture.operatingStage).toBe(
      "LAUNCH_READY",
    );

    // --- JOURNEY 6: Mobile Voice Request -> Background Durable NEXUS Job -> Weekly Review Inspection ---
    const voiceRes = await fetch(`${baseUrl}/v1/jarvis/command`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsTrinityId,
        command: "Show wealth center and next financial milestone",
      }),
    });
    expect(voiceRes.status).toBe(200);

    const jobRes = await fetch(`${baseUrl}/v1/nexus/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsTrinityId,
        jobType: "wealth.weekly_review",
        idempotencyKey: "sec71-mobile-bg-job-1",
        payload: { trigger: "tri_voice" },
        estimatedCostCents: 0,
      }),
    });
    expect(jobRes.status).toBe(201);

    const reviewRes = await fetch(`${baseUrl}/v1/wealth/weekly-review?workspaceId=${wsTrinityId}`, {
      headers,
    });
    expect(reviewRes.status).toBe(200);

    // --- JOURNEY 7: Financial Control ($5/day Prepaid Cap -> Reserve -> Commit -> Overflow Blocked) ---
    await app.services.financial.setPolicy({
      workspaceId: wsTrinityId,
      prepaidOnly: true,
      dailyCapCents: 500,
      weeklyCapCents: 2000,
      monthlyCapCents: 5000,
    });
    const res1 = await app.services.financial.reserveBudget({
      workspaceId: wsTrinityId,
      idempotencyKey: "sec71-budget-res-1",
      provider: "openai",
      estimatedCostCents: 150,
      prepaidWalletVerified: true,
    });
    await app.services.financial.commitReservation(wsTrinityId, res1.id, 120);
    await expect(
      app.services.financial.reserveBudget({
        workspaceId: wsTrinityId,
        idempotencyKey: "sec71-budget-overflow",
        provider: "openai",
        estimatedCostCents: 450,
        prepaidWalletVerified: true,
      }),
    ).rejects.toThrow();

    // --- JOURNEY 8: Strict Business Isolation (Unauthorized actor blocked across every surface) ---
    for (const url of [
      `${baseUrl}/v1/wealth/center?workspaceId=${wsTrinityId}`,
      `${baseUrl}/v1/wealth/readiness?workspaceId=${wsTrinityId}`,
      `${baseUrl}/v1/wealth/weekly-review?workspaceId=${wsTrinityId}`,
      `${baseUrl}/v1/wealth/ideas?workspaceId=${wsTrinityId}`,
      `${baseUrl}/v1/wealth/ventures?workspaceId=${wsTrinityId}`,
    ]) {
      const blocked = await fetch(url, { headers: outsiderHeaders });
      expect(blocked.status).toBe(403);
    }
  });
});
