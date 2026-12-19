import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const TEST_SECRET = "test-secret-for-trinity-commercial-sandbox-9-scenarios-32chars";
const STRIPE_WH_SECRET = "whsec_test_commercial_sandbox_secret_12345";

function signStripePayload(rawBody: string, secret: string): string {
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", secret).update(`${ts}.${rawBody}`, "utf8").digest("hex");
  return `t=${ts},v1=${sig}`;
}

describe("Section 68 — Fully Integrated 9-Scenario Commercial Sandbox (HTTP + Durable SQLite)", () => {
  const closeables: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const close of closeables.splice(0)) {
      await close();
    }
  });

  async function bootSandboxServer() {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const config = loadConfig({
      NODE_ENV: "test",
      PORT: "0",
      TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET,
      STRIPE_WEBHOOK_SECRET: STRIPE_WH_SECRET,
    });
    const app = buildApiApplication({ config, db, logger: createLogger("error") });

    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    const address = app.server.address();
    if (!address || typeof address === "string") {
      throw new Error("Failed to bind sandbox test server");
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;
    closeables.push(async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    });

    const token = app.services.auth.signToken("owner-daniela");

    const ws = (
      await app.services.workspaces.createWorkspace({
        slug: "trinity-ad-sandbox",
        name: "Trinity Ad Sandbox",
        ownerUserId: "owner-daniela",
      })
    ).workspace;

    await app.services.financial.setPolicy({
      workspaceId: ws.id,
      prepaidOnly: true,
      dailyCapCents: 500,
      weeklyCapCents: 2000,
      monthlyCapCents: 5000,
    });

    const headers = {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    };

    return { app, db, baseUrl, ws, headers };
  }

  it("executes Scenarios 1, 2, 3, 4, 5 end-to-end: Qualified Prospect -> Brand Pack -> Business Case -> Preview -> Discovery -> Verified Stripe Payment (Replay-Safe) -> Delivery Manifest -> Retention -> 7-Day Pilot", async () => {
    const { baseUrl, ws, headers, app } = await bootSandboxServer();

    // Check configurable market profiles (Section 08)
    const marketsRes = await fetch(`${baseUrl}/v1/acquisition/markets`, { headers });
    expect(marketsRes.status).toBe(200);
    const marketsBody = (await marketsRes.json()) as { markets: Array<{ countryCode: string }> };
    expect(marketsBody.markets.map((m) => m.countryCode)).toEqual(["CO", "US", "GB", "ES", "EU"]);

    // SCENARIO 1: Qualified business -> Brand Intelligence Pack -> Business Case -> Private Preview
    const upsertRes = await fetch(`${baseUrl}/v1/acquisition/prospects`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        businessName: "Aura Botanicals",
        domain: "https://www.aurabotanicals.co/catalog",
        country: "CO",
        marketCategory: "beauty",
        contactChannel: "founder@aurabotanicals.co",
        sourceProvenance: "official_business_directory_co_2026",
      }),
    });
    expect(upsertRes.status).toBe(201);
    const { prospect } = (await upsertRes.json()) as { prospect: { id: string; canonicalDomain: string } };
    expect(prospect.canonicalDomain).toBe("aurabotanicals.co");

    const scoreRes = await fetch(`${baseUrl}/v1/acquisition/prospects/score`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        prospectId: prospect.id,
        scores: {
          verifiedNeed: 90,
          serviceFit: 92,
          buyingSignals: 85,
          expectedMargin: 88,
          deliverability: 95,
          repeatPotential: 90,
          productionFeasibility: 90,
        },
      }),
    });
    expect(scoreRes.status).toBe(200);
    const scored = (await scoreRes.json()) as { qualification: { tier: string; score: number } };
    expect(scored.qualification.tier).toBe("A");

    // Brand Intelligence Pack with Section 26 sensitive-category guard active for "beauty"
    const brandPackRes = await fetch(`${baseUrl}/v1/acquisition/prospects/brand-pack`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        prospectId: prospect.id,
        verifiedProducts: ["Botanical Glow Serum 30ml"],
        observedBrandColors: ["#1F3A2E", "#F4EFE6"],
        verifiedFacts: ["Uses isolated white-background product photos on homepage"],
        hypotheses: ["Lifestyle botanical commercial may increase product page engagement"],
        assetAuthorizationStatus: "unverified",
        sourceReferences: ["https://aurabotanicals.co/catalog"],
      }),
    });
    expect(brandPackRes.status).toBe(201);
    const { brandPack } = (await brandPackRes.json()) as {
      brandPack: { sensitiveCategoryGuardActive: boolean; useOriginalGenericConceptOnly: boolean };
    };
    expect(brandPack.sensitiveCategoryGuardActive).toBe(true);
    expect(brandPack.useOriginalGenericConceptOnly).toBe(true);

    // Cost-First Business Case (Section 15): zero historical sales uses conservative baseline
    const bcRes = await fetch(`${baseUrl}/v1/acquisition/business-case`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        estimatedSellingPriceCents: 49700,
        estimatedProductionCostCents: 8000,
        estimatedRevisionCostCents: 1500,
        researchCostCents: 10,
        previewCostCents: 80,
        communicationCostCents: 5,
        historicalSalesCount: 0,
      }),
    });
    expect(bcRes.status).toBe(200);
    const { businessCase } = (await bcRes.json()) as {
      businessCase: { probabilitySource: string; recommendPreview: boolean };
    };
    expect(businessCase.probabilitySource).toBe("conservative_baseline_zero_sales");
    expect(businessCase.recommendPreview).toBe(true);

    // Generate certified private creative preview
    const previewRes = await fetch(`${baseUrl}/v1/acquisition/previews`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        prospectId: prospect.id,
        previewType: "product_hero",
        estimatedCostCents: 80,
        estimatedSaleContributionCents: 40000,
        conservativeSaleProbability: 0.05,
        conceptSummary: "Morning Dew Botanical Hero Concept",
        rubric: {
          brandFidelity: 94,
          productFidelity: 95,
          visualCraftsmanship: 93,
          commercialRelevance: 92,
          originality: 91,
          technicalIntegrity: 96,
          accessibility: 92,
        },
      }),
    });
    expect(previewRes.status).toBe(201);

    // Discovery Call Preparation & Consent-Gated Transcript Analysis (Section 33)
    const briefingRes = await fetch(`${baseUrl}/v1/acquisition/discovery/briefing`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId: ws.id, prospectId: prospect.id }),
    });
    expect(briefingRes.status).toBe(200);

    // Reject unconsented recording (403)
    const unconsentedRes = await fetch(`${baseUrl}/v1/acquisition/discovery/analyze`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        prospectId: prospect.id,
        recordingConsentVerified: false,
        transcriptText: "We want one high-impact product launch video for our serum.",
        requestedDeliverables: ["WOW Reel 15s Vertical", "Thumbnail Pack"],
        targetTimelineDays: 7,
        needType: "single_video",
      }),
    });
    expect(unconsentedRes.status).toBe(403);

    // Consented transcript extracts offer recommendation cleanly
    const consentedRes = await fetch(`${baseUrl}/v1/acquisition/discovery/analyze`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        prospectId: prospect.id,
        recordingConsentVerified: true,
        transcriptText: "Client authorized recording. Requests one hero WOW Reel for Botanical Glow Serum.",
        requestedDeliverables: ["WOW Reel 15s Vertical", "Thumbnail Pack"],
        targetTimelineDays: 7,
        needType: "single_video",
      }),
    });
    expect(consentedRes.status).toBe(200);

    // 7-Day Pilot MUST report pilotSucceeded: false BEFORE verified payment
    const pilotBeforeRes = await fetch(`${baseUrl}/v1/acquisition/pilot/report?workspaceId=${ws.id}`, {
      headers,
    });
    const pilotBefore = (await pilotBeforeRes.json()) as {
      report: { pilotSucceeded: boolean; verifiedPaidSales: number };
    };
    expect(pilotBefore.report.pilotSucceeded).toBe(false);
    expect(pilotBefore.report.verifiedPaidSales).toBe(0);

    // SCENARIO 2 & 5: Verified Stripe Payment + Replay Idempotency + Unpaid Stage Block
    const stagePaidBlockedRes = await fetch(`${baseUrl}/v1/acquisition/prospects/stage`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        prospectId: prospect.id,
        targetStage: "Paid",
        evidenceNote: "Trying to mark paid without payment ID",
      }),
    });
    expect(stagePaidBlockedRes.status).toBe(403);

    const product = await app.services.commerce.registerProduct({
      workspaceId: ws.id,
      code: "WOW_REEL",
      name: "WOW Reel",
      priceCents: 49700,
      stripePriceId: "price_test_wow_reel_497",
      checkoutEnabled: true,
    });
    const order = await app.services.commerce.createOrder({
      workspaceId: ws.id,
      productId: product.id,
      customerRef: "founder@aurabotanicals.co",
    });

    // Unpaid delivery manifest MUST be blocked (403)
    const unpaidDeliveryRes = await fetch(`${baseUrl}/v1/acquisition/delivery/manifest`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        orderId: order.id,
        contractedDeliverables: ["wow-reel-vertical.mp4"],
        artifacts: [
          {
            name: "wow-reel-vertical.mp4",
            mimeType: "video/mp4",
            content: "verified-render-bytes",
            privatePath: `/private/${ws.id}/wow-reel-vertical.mp4`,
          },
        ],
      }),
    });
    expect(unpaidDeliveryRes.status).toBe(403);

    // Send cryptographically signed Stripe payment webhook TWICE (Scenario 5 replay)
    vi.spyOn(app.services.integrations.stripe, "getCapturedPayment").mockResolvedValue({
      workspaceId: ws.id, orderId: order.id, amountCents: 49700, currency: "usd", feeCents: 0,
    });
    const stripeEventPayload = JSON.stringify({
      id: "evt_sandbox_paid_001",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_sandbox_001",
          payment_intent: "pi_sandbox_001",
          payment_status: "paid",
          client_reference_id: order.id,
          amount_total: 49700,
          currency: "usd",
          metadata: { workspaceId: ws.id, orderId: order.id },
        },
      },
    });
    const stripeSig = signStripePayload(stripeEventPayload, STRIPE_WH_SECRET);
    const wh1 = await fetch(`${baseUrl}/v1/commerce/webhooks/stripe`, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": stripeSig },
      body: stripeEventPayload,
    });
    expect(wh1.status).toBe(200);

    const wh2 = await fetch(`${baseUrl}/v1/commerce/webhooks/stripe`, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": stripeSig },
      body: stripeEventPayload,
    });
    expect(wh2.status).toBe(200);

    // Transition prospect to Paid with verifiedPaymentId
    const stagePaidOkRes = await fetch(`${baseUrl}/v1/acquisition/prospects/stage`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        prospectId: prospect.id,
        targetStage: "Paid",
        evidenceNote: "Verified Stripe webhook pi_sandbox_001",
        verifiedPaymentId: "pi_sandbox_001",
      }),
    });
    expect(stagePaidOkRes.status).toBe(200);

    // SCENARIO 3: Scoped Revision Intelligence (reuses accepted scenes, persisted durably into revision_requests)
    const revRes = await fetch(`${baseUrl}/v1/acquisition/revisions/evaluate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        orderId: order.id,
        contractedRevisionsIncluded: 2,
        revisionsAlreadyUsed: 1,
        affectedSceneIds: ["scene-002"],
        estimatedSceneCostCents: 120,
      }),
    });
    expect(revRes.status).toBe(200);
    const { revision } = (await revRes.json()) as {
      revision: { revisionRequestId: string; decision: string; regenerateFullVideo: boolean };
    };
    expect(revision.revisionRequestId).toBeTruthy();
    expect(revision.decision).toBe("in_scope_scene_regen");
    expect(revision.regenerateFullVideo).toBe(false);

    // SCENARIO 4: Final Delivery Manifest (with SHA-256) + Recurring Subscription + Pilot Verification
    const paidDeliveryRes = await fetch(`${baseUrl}/v1/acquisition/delivery/manifest`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        orderId: order.id,
        contractedDeliverables: ["wow-reel-vertical.mp4", "captions.srt"],
        artifacts: [
          {
            name: "wow-reel-vertical.mp4",
            mimeType: "video/mp4",
            content: "verified-render-bytes-v1",
            privatePath: `/private/${ws.id}/wow-reel-vertical.mp4`,
          },
          {
            name: "captions.srt",
            mimeType: "text/plain",
            content: "1\n00:00:00,000 --> 00:00:03,000\nAura Botanicals",
            privatePath: `/private/${ws.id}/captions.srt`,
          },
        ],
      }),
    });
    expect(paidDeliveryRes.status).toBe(201);
    const { manifest } = (await paidDeliveryRes.json()) as {
      manifest: { contractCompletenessVerified: boolean; items: Array<{ sha256: string }> };
    };
    expect(manifest.contractCompletenessVerified).toBe(true);
    expect(manifest.items[0]?.sha256).toHaveLength(64);

    // Durable Customer Feedback (Section 42) persisted into customer_feedback
    const feedbackRes = await fetch(`${baseUrl}/v1/acquisition/feedback`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        orderId: order.id,
        satisfactionScore: 5,
        feedbackText: "Loved the lighting and bottle accuracy. Interested in monthly Content Engine.",
        repeatOrderInterest: true,
        testimonialAuthorized: true,
        portfolioAuthorized: true,
      }),
    });
    expect(feedbackRes.status).toBe(201);

    // Authorized Portfolio Guard (Section 45): block unauthorized client work (403), allow authorized (201)
    const unauthPortfolioRes = await fetch(`${baseUrl}/v1/acquisition/portfolio`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        title: "Unauthorized Client Reel",
        ownershipType: "authorized_client_work",
        deliverableType: "wow_reel",
        customerAuthorizationVerified: false,
      }),
    });
    expect(unauthPortfolioRes.status).toBe(403);

    const authPortfolioRes = await fetch(`${baseUrl}/v1/acquisition/portfolio`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        title: "Aura Botanicals — Authorized Launch Reel",
        ownershipType: "authorized_client_work",
        deliverableType: "wow_reel",
        customerAuthorizationVerified: true,
        verifiedEvidenceSummary: "Order paid and delivered with written client portfolio approval",
      }),
    });
    expect(authPortfolioRes.status).toBe(201);

    const listPortfolioRes = await fetch(`${baseUrl}/v1/acquisition/portfolio?workspaceId=${ws.id}`, {
      headers,
    });
    expect(listPortfolioRes.status).toBe(200);
    const { items: portfolioItems } = (await listPortfolioRes.json()) as {
      items: Array<{ title: string; customerAuthorizationVerified: boolean }>;
    };
    expect(portfolioItems.length).toBe(1);
    expect(portfolioItems[0]?.customerAuthorizationVerified).toBe(true);

    // Verify 7-Day Pilot now reports real verified sale (and replay did NOT double-count!)
    const pilotAfterRes = await fetch(`${baseUrl}/v1/acquisition/pilot/report?workspaceId=${ws.id}`, {
      headers,
    });
    const pilotAfter = (await pilotAfterRes.json()) as {
      report: { pilotSucceeded: boolean; verifiedPaidSales: number; verifiedRevenueCents: number };
    };
    expect(pilotAfter.report.pilotSucceeded).toBe(true);
    expect(pilotAfter.report.verifiedPaidSales).toBe(1);
    expect(pilotAfter.report.verifiedRevenueCents).toBe(49700);
  });

  it("executes Scenarios 6, 7, 8, 9: Global $5/day Budget Protection, Opt-Out Suppression, SENTINEL Hard-Failure Block & Render Worker Crash Recovery", async () => {
    const { baseUrl, ws, headers, app } = await bootSandboxServer();

    // SCENARIO 6: Concurrent budget protection exceeding global $5/day (500¢) ceiling
    app.services.financial.registerVerifiedPrepaidWallet("openai", 10000);
    const [r1, r2, r3] = await Promise.allSettled([
      app.services.financial.reserveBudget({
        workspaceId: ws.id,
        idempotencyKey: "concurrent-creative-1",
        provider: "openai",
        estimatedCostCents: 250,
        prepaidWalletVerified: true,
      }),
      app.services.financial.reserveBudget({
        workspaceId: ws.id,
        idempotencyKey: "concurrent-creative-2",
        provider: "openai",
        estimatedCostCents: 250,
        prepaidWalletVerified: true,
      }),
      app.services.financial.reserveBudget({
        workspaceId: ws.id,
        idempotencyKey: "concurrent-creative-3",
        provider: "openai",
        estimatedCostCents: 250,
        prepaidWalletVerified: true,
      }),
    ]);
    const fulfilledCount = [r1, r2, r3].filter((r) => r.status === "fulfilled").length;
    const rejectedCount = [r1, r2, r3].filter((r) => r.status === "rejected").length;
    expect(fulfilledCount).toBe(2); // 500¢ max
    expect(rejectedCount).toBe(1); // 3rd request blocked before provider submission

    // SCENARIO 7: Communication Suppression after Opt-Out
    const upsertRes = await fetch(`${baseUrl}/v1/acquisition/prospects`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        businessName: "OptOut Coffee Co",
        domain: "optoutcoffee.com",
        country: "US",
        marketCategory: "food",
        contactChannel: "hello@optoutcoffee.com",
        sourceProvenance: "inbound_form",
      }),
    });
    const { prospect } = (await upsertRes.json()) as { prospect: { id: string } };

    await fetch(`${baseUrl}/v1/acquisition/responses/classify`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        prospectId: prospect.id,
        messageText: "Please unsubscribe and remove us from your list.",
      }),
    });

    const eligRes = await fetch(`${baseUrl}/v1/acquisition/communication/eligibility`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        prospectId: prospect.id,
        proposedChannel: "hello@optoutcoffee.com",
        priorOutboundCount: 1,
        hasAuthorizedBasis: true,
      }),
    });
    const { eligibility } = (await eligRes.json()) as {
      eligibility: { eligible: boolean; blockedBySuppression: boolean };
    };
    expect(eligibility.eligible).toBe(false);
    expect(eligibility.blockedBySuppression).toBe(true);

    // Section 60 Voice Emergency Pause for Outbound Commercial Communications
    const voicePauseRes = await fetch(`${baseUrl}/v1/jarvis/command`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        command: "Pause outbound commercial communications.",
      }),
    });
    expect(voicePauseRes.status).toBe(200);
    const voicePauseBody = (await voicePauseRes.json()) as {
      result: { intent: string; executedDeterministically: boolean };
    };
    expect(voicePauseBody.result.intent).toBe("COMMERCIAL_ACQUISITION_COMMAND");
    expect(voicePauseBody.result.executedDeterministically).toBe(true);

    // SCENARIO 8: SENTINEL Hard-Failure blocks release even with high rubric average
    const upsertQuality = await fetch(`${baseUrl}/v1/acquisition/prospects`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        businessName: "Precision Watches",
        domain: "precisionwatches.co",
        country: "CO",
        marketCategory: "luxury",
        contactChannel: "ceo@precisionwatches.co",
        sourceProvenance: "referral",
      }),
    });
    const { prospect: qProspect } = (await upsertQuality.json()) as { prospect: { id: string } };
    await fetch(`${baseUrl}/v1/acquisition/prospects/score`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        prospectId: qProspect.id,
        scores: {
          verifiedNeed: 95,
          serviceFit: 95,
          buyingSignals: 95,
          expectedMargin: 95,
          deliverability: 95,
          repeatPotential: 95,
          productionFeasibility: 95,
        },
      }),
    });

    const hardFailPreview = await fetch(`${baseUrl}/v1/acquisition/previews`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        prospectId: qProspect.id,
        previewType: "product_hero",
        estimatedCostCents: 50,
        estimatedSaleContributionCents: 40000,
        conservativeSaleProbability: 0.05,
        conceptSummary: "Invalid Product Label Concept",
        rubric: {
          brandFidelity: 99,
          productFidelity: 99,
          visualCraftsmanship: 99,
          commercialRelevance: 99,
          originality: 99,
          technicalIntegrity: 99,
          accessibility: 99,
          hardFailureReason: "Incorrect product packaging label detected by SENTINEL",
        },
      }),
    });
    expect(hardFailPreview.status).toBe(422);

    // SCENARIO 9: Render Worker Interruption -> Stale Lease Recovery -> Durable Completion
    const t0 = new Date("2026-12-19T14:00:00.000Z");
    const missionJob = await app.services.nexus.submitJob({
      workspaceId: ws.id,
      jobType: "revenue.production-mission",
      idempotencyKey: "render-crash-recovery-1",
      payload: { prospectId: qProspect.id, scene: "scene-001" },
      estimatedCostCents: 0,
      now: t0,
    });
    await app.services.nexus.leaseNextJob(ws.id, "render-worker-interrupted", 30, t0);

    const tRestart = new Date("2026-12-19T14:02:00.000Z");
    const recovered = await app.services.nexus.recoverStaleLeases(tRestart);
    expect(recovered.recoveredCount).toBe(1);

    const resumed = await app.services.nexus.leaseNextJob(ws.id, "render-worker-resumed", 60, tRestart);
    expect(resumed?.id).toBe(missionJob.id);
    const finished = await app.services.nexus.completeJob({
      workspaceId: ws.id,
      jobId: missionJob.id,
      workerId: "render-worker-resumed",
      result: { resumedCleanly: true, duplicateSideEffects: 0 },
      now: tRestart,
    });
    expect(finished.status).toBe("completed");

    // Section 05: All 15 Autonomous Commercial Department specialist roles exposed
    const rolesRes = await fetch(`${baseUrl}/v1/acquisition/roles`, { headers });
    expect(rolesRes.status).toBe(200);
    const rolesBody = (await rolesRes.json()) as { count: number };
    expect(rolesBody.count).toBe(15);

    // Section 10: Approved Apify Actor allowlist exposed & arbitrary actor blocked
    const actorsRes = await fetch(`${baseUrl}/v1/acquisition/apify/actors`, { headers });
    expect(actorsRes.status).toBe(200);
    const actorsBody = (await actorsRes.json()) as { actors: Array<{ actorId: string }> };
    expect(actorsBody.actors.length).toBeGreaterThanOrEqual(3);
    expect(app.services.integrations.apify.isActorApproved("unapproved/arbitrary-scraper")).toBe(false);

    // Section 63: Automated Financial Stop Rules halt on margin breach + complaint spike
    const stopRes = await fetch(`${baseUrl}/v1/acquisition/stop-rules/evaluate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        remainingDailyBudgetCents: 100,
        projectedCostCents: 200,
        actualMarginBps: 3500,
        minimumMarginFloorBps: 5000,
        externalStatusUncertain: false,
        paymentConditionsSatisfied: true,
        revisionsCount: 4,
        maxEconomicalRevisions: 2,
        consecutiveProviderFailures: 0,
        permissionsRevoked: false,
        channelComplaintRateBps: 75,
      }),
    });
    expect(stopRes.status).toBe(200);
    const { evaluation: stopEval } = (await stopRes.json()) as {
      evaluation: { haltRequired: boolean; triggeredRules: string[]; recommendedPauseScope: string };
    };
    expect(stopEval.haltRequired).toBe(true);
    expect(stopEval.triggeredRules).toContain("BUDGET_EXHAUSTED_OR_CEILING_EXCEEDED");
    expect(stopEval.triggeredRules).toContain("MARGIN_BELOW_AUTHORIZED_FLOOR");
    expect(stopEval.triggeredRules).toContain("COMMERCIAL_CHANNEL_COMPLAINT_SPIKE");
    expect(stopEval.recommendedPauseScope).toBe("global_external_comms");
  });
});
