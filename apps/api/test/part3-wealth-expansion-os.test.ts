import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const TEST_SECRET = "test-secret-for-trinity-part3-wealth-expansion-os-32chars";

describe("Part III — Autonomous Wealth Creation & Business Expansion OS", () => {
  const closeables: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const close of closeables.splice(0)) {
      await close();
    }
  });

  async function setupApp() {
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
      throw new Error("Failed to bind test server");
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;
    closeables.push(async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    });

    const tokenOwner = app.services.auth.signToken("owner-daniela");
    const tokenOutsider = app.services.auth.signToken("outsider-user");
    const ws = (
      await app.services.workspaces.createWorkspace({
        slug: "trinity-wealth-hq",
        name: "Trinity Wealth HQ",
        ownerUserId: "owner-daniela",
      })
    ).workspace;

    return {
      app,
      baseUrl,
      wsId: ws.id,
      headers: {
        authorization: `Bearer ${tokenOwner}`,
        "content-type": "application/json",
      },
      outsiderHeaders: {
        authorization: `Bearer ${tokenOutsider}`,
        "content-type": "application/json",
      },
    };
  }

  it("keeps historical first sale distinct from Colombia monthly milestones", async () => {
    const { app, wsId } = await setupApp();
    const product = await app.services.commerce.registerProduct({
      workspaceId: wsId, code: "HISTORICAL", name: "Historical", priceCents: 1000000,
      stripePriceId: "price_historical", checkoutEnabled: true,
    });
    const order = await app.services.commerce.createOrder({ workspaceId: wsId,
      productId: product.id, customerRef: "historical-fixture", now: new Date("2020-01-01T00:00:00Z") });
    await app.services.commerce.verifyPaymentAndGrantEntitlement({ workspaceId: wsId, orderId: order.id,
      externalPaymentId: "pi_historical_fixture", paymentFeeCents: 0, paymentSignatureVerified: true,
      now: new Date("2020-01-01T00:00:00Z") });
    expect((await app.services.commerce.computeVerifiedProfitLoss(wsId)).netProfitCents).toBe(1000000);
    const report = await app.services.wealthExpansion.getWealthCenterReport({ workspaceId: wsId, actorUserId: "owner-daniela" });
    expect(report.verifiedFinancials.netProfitCents).toBe(1000000);
    expect(report.monthlyVerifiedProfitCents).toBe(0);
    expect(report.milestones[0]?.achieved).toBe(true);
    expect(report.milestones.slice(1).every(m => !m.achieved)).toBe(true);
    expect(report.financialPeriod.timezone).toBe("UTC");
  });

  it("enforces honest $0 baseline, verified sale milestone progression, scaling blockers/approval, portfolio ranking, and 4-scenario planning", async () => {
    const { app, baseUrl, wsId, headers, outsiderHeaders } = await setupApp();

    // 1. Cross-workspace / unauthorized isolation check
    const denied = await fetch(`${baseUrl}/v1/wealth/center?workspaceId=${wsId}`, {
      headers: outsiderHeaders,
    });
    expect(denied.status).toBe(403);

    // 2. Honest $0 baseline before any verified sale
    const baselineRes = await fetch(
      `${baseUrl}/v1/wealth/center?workspaceId=${wsId}&referenceUnitContributionCents=45000`,
      { headers },
    );
    expect(baselineRes.status).toBe(200);
    const baseline = (await baselineRes.json()) as {
      report: {
        operatingStage: string;
        verifiedFinancials: { netProfitCents: number; collectedRevenueCents: number };
        milestones: Array<{ id: string; achieved: boolean; aspirationalOnly: boolean }>;
        aspirationalDisclosure: string;
      };
    };
    expect(baseline.report.operatingStage).toBe("IDEA");
    expect(baseline.report.verifiedFinancials.netProfitCents).toBe(0);
    expect(baseline.report.milestones).toHaveLength(9);
    expect(baseline.report.milestones.every((m) => !m.achieved)).toBe(true);
    expect(baseline.report.aspirationalDisclosure).toContain("aspirational");

    // 3. Scaling Decision Engine must BLOCK before verified profit & when metrics fail
    const blockedScaleRes = await fetch(`${baseUrl}/v1/wealth/scaling/evaluate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsId,
        unitPriceCents: 49700,
        unitDirectCostCents: 10000,
        cacCents: 5000,
        ltvCents: 90000,
        refundRatePct: 8.5,
        fulfillmentReliabilityPct: 90,
        supportCapacityVerified: false,
        complianceVerified: true,
        paymentProcessorVerified: true,
      }),
    });
    expect(blockedScaleRes.status).toBe(200);
    const blockedScale = (await blockedScaleRes.json()) as {
      evaluation: { scalingApproved: boolean; blockers: string[] };
    };
    expect(blockedScale.evaluation.scalingApproved).toBe(false);
    expect(blockedScale.evaluation.blockers.length).toBeGreaterThanOrEqual(4);

    // 4. Record a real verified profitable sale via CommerceAndFinancialLedger
    const product = await app.services.commerce.registerProduct({
      workspaceId: wsId,
      code: "WOW-REEL",
      name: "Trinity WOW Reel",
      priceCents: 49700,
      stripePriceId: "price_wow_reel_verified",
      checkoutEnabled: true,
    });
    const order = await app.services.commerce.createOrder({
      workspaceId: wsId,
      productId: product.id,
      customerRef: "buyer@atelier.co",
    });
    await app.services.commerce.verifyPaymentAndGrantEntitlement({
      workspaceId: wsId,
      orderId: order.id,
      externalPaymentId: "pi_verified_part3_001",
      paymentFeeCents: 1500,
      paymentSignatureVerified: true,
    });

    // 5. Wealth Center now reflects real verified profit ($482.00) & achieves Milestone 1
    const afterSaleRes = await fetch(`${baseUrl}/v1/wealth/center?workspaceId=${wsId}`, { headers });
    expect(afterSaleRes.status).toBe(200);
    const afterSale = (await afterSaleRes.json()) as {
      report: {
        operatingStage: string;
        verifiedFinancials: { netProfitCents: number };
        milestones: Array<{ id: string; achieved: boolean }>;
      };
    };
    expect(afterSale.report.operatingStage).toBe("PROFITABLE");
    expect(afterSale.report.verifiedFinancials.netProfitCents).toBe(48200);
    expect(afterSale.report.milestones[0]?.achieved).toBe(true);
    expect(afterSale.report.milestones[1]?.achieved).toBe(false);

    // 6. Scaling Decision Engine approves when verified profit > 0 & all gates pass
    const okScaleRes = await fetch(`${baseUrl}/v1/wealth/scaling/evaluate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsId,
        unitPriceCents: 49700,
        unitDirectCostCents: 6000,
        cacCents: 8000,
        ltvCents: 150000,
        refundRatePct: 1.2,
        fulfillmentReliabilityPct: 98,
        supportCapacityVerified: true,
        complianceVerified: true,
        paymentProcessorVerified: true,
      }),
    });
    expect(okScaleRes.status).toBe(200);
    const okScale = (await okScaleRes.json()) as {
      evaluation: { scalingApproved: boolean; operatingStage: string; blockers: string[] };
    };
    expect(okScale.evaluation.scalingApproved).toBe(true);
    expect(okScale.evaluation.operatingStage).toBe("SCALING");
    expect(okScale.evaluation.blockers).toEqual([]);

    // 7. Portfolio Prioritization Engine ranks profitable near-term offer above speculative idea
    const rankRes = await fetch(`${baseUrl}/v1/wealth/portfolio/rank`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        items: [
          {
            id: "speculative-venture",
            name: "Speculative Hardware Idea",
            verifiedMonthlyProfitCents: 0,
            estimatedDaysToNextSale: 90,
            startupCostCents: 100000,
            contributionMarginPct: 25,
            automationPotentialScore: 4,
            evidenceQualityScore: 3,
            riskScore: 8,
          },
          {
            id: "trinity-ad-wow-reel",
            name: "Trinity Ad WOW Reel",
            verifiedMonthlyProfitCents: 48200,
            estimatedDaysToNextSale: 5,
            startupCostCents: 2000,
            contributionMarginPct: 80,
            automationPotentialScore: 8,
            evidenceQualityScore: 9,
            riskScore: 2,
          },
        ],
      }),
    });
    expect(rankRes.status).toBe(200);
    const ranked = (await rankRes.json()) as {
      ranked: Array<{ id: string; priorityScore: number }>;
    };
    expect(ranked.ranked[0]?.id).toBe("trinity-ad-wow-reel");
    expect(ranked.ranked[0]!.priorityScore).toBeGreaterThan(ranked.ranked[1]!.priorityScore);

    // 8. 4-Scenario Financial Planning
    const scenRes = await fetch(`${baseUrl}/v1/wealth/scenarios`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        baseMonthlyUnits: 20,
        averageOrderValueCents: 49700,
        variableCostPerUnitCents: 7500,
        baseRefundRatePct: 2,
        fixedOperatingExpensesCents: 50000,
      }),
    });
    expect(scenRes.status).toBe(200);
    const scenData = (await scenRes.json()) as {
      scenarios: Array<{ scenario: string; projectedNetProfitCents: number; forecastOnlyDisclosure: string }>;
    };
    expect(scenData.scenarios.map((s) => s.scenario)).toEqual([
      "conservative",
      "base",
      "growth",
      "stress",
    ]);
    expect(scenData.scenarios[2]!.projectedNetProfitCents).toBeGreaterThan(
      scenData.scenarios[3]!.projectedNetProfitCents,
    );
  });

  it("enforces physical art engineering guard, 10-Gate Venture Launch + WIP cap, Idea Inbox dedup, Playbooks & Commercial Readiness", async () => {
    const { baseUrl, wsId, headers } = await setupApp();

    // 1. Art & Physical Product Costing + Strict Engineering Validation Guard
    const unvalidatedArt = await fetch(`${baseUrl}/v1/wealth/art/collections`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsId,
        title: "The Empty Court — Concept Render",
        tier: "collector_edition",
        editionSize: 25,
        physicalEngineeringValidated: false,
        manufacturable: true,
        costs: {
          resinAndMaterialCents: 8500,
          printingTimeCents: 4500,
          failedPrintAllowanceCents: 2000,
          postProcessingCents: 6000,
          finishingCents: 5000,
          packagingCents: 3500,
          shippingAndInsuranceCents: 7000,
          paymentFeesCents: 3000,
          returnsAllowanceCents: 1500,
          targetPriceCents: 120000,
        },
      }),
    });
    expect(unvalidatedArt.status).toBe(403);

    const validatedArt = await fetch(`${baseUrl}/v1/wealth/art/collections`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsId,
        title: "The Empty Court — Edition 01",
        tier: "collector_edition",
        editionSize: 25,
        physicalEngineeringValidated: true,
        manufacturable: true,
        costs: {
          resinAndMaterialCents: 8500,
          printingTimeCents: 4500,
          failedPrintAllowanceCents: 2000,
          postProcessingCents: 6000,
          finishingCents: 5000,
          packagingCents: 3500,
          shippingAndInsuranceCents: 7000,
          paymentFeesCents: 3000,
          returnsAllowanceCents: 1500,
          targetPriceCents: 120000,
        },
      }),
    });
    expect(validatedArt.status).toBe(201);
    const artJson = (await validatedArt.json()) as {
      collection: { totalDirectCostCents: number; contributionMarginCents: number; economicallyViable: boolean };
    };
    expect(artJson.collection.totalDirectCostCents).toBe(41000);
    expect(artJson.collection.contributionMarginCents).toBe(79000);
    expect(artJson.collection.economicallyViable).toBe(true);

    // 2. Venture Factory WIP Limit (3 max active) & 10 Launch Gates
    let firstVentureId = "";
    for (let i = 1; i <= 3; i += 1) {
      const vRes = await fetch(`${baseUrl}/v1/wealth/ventures`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          workspaceId: wsId,
          name: `Venture ${i}`,
          businessModel: "digital_product",
          operatingStage: "VALIDATING",
          targetCustomer: "SMB founders",
          problemStatement: "Manual reporting overhead",
          estimatedUnitPriceCents: 9900,
          estimatedUnitCostCents: 1200,
        }),
      });
      expect(vRes.status).toBe(201);
      if (i === 1) {
        const parsed = (await vRes.json()) as { venture: { id: string } };
        firstVentureId = parsed.venture.id;
      }
    }

    // 4th concurrent active venture is blocked by WIP limit (409)
    const fourthWip = await fetch(`${baseUrl}/v1/wealth/ventures`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsId,
        name: "Venture 4 Overflow",
        businessModel: "micro_saas",
        operatingStage: "VALIDATING",
        targetCustomer: "Agencies",
        problemStatement: "Too many experiments",
        estimatedUnitPriceCents: 4900,
        estimatedUnitCostCents: 500,
      }),
    });
    expect(fourthWip.status).toBe(409);

    // Launch approval with only 9/10 gates fails closed (403)
    const partialLaunch = await fetch(`${baseUrl}/v1/wealth/ventures/launch-gates`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsId,
        ventureId: firstVentureId,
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
          gate_10_owner_explicit_approval: false,
        },
        requestLaunchApproval: true,
      }),
    });
    expect(partialLaunch.status).toBe(403);

    // All 10/10 gates satisfied -> LAUNCH_READY
    const fullLaunch = await fetch(`${baseUrl}/v1/wealth/ventures/launch-gates`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsId,
        ventureId: firstVentureId,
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
    expect(fullLaunch.status).toBe(200);
    const fullLaunchData = (await fullLaunch.json()) as {
      venture: { operatingStage: string; launchApproved: boolean };
      passedGates: number;
    };
    expect(fullLaunchData.passedGates).toBe(10);
    expect(fullLaunchData.venture.operatingStage).toBe("LAUNCH_READY");
    expect(fullLaunchData.venture.launchApproved).toBe(true);

    // 3. Universal Idea Inbox Deduplication & Triage
    const idea1 = await fetch(`${baseUrl}/v1/wealth/ideas`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsId,
        title: "AI Brand Audit Toolkit!",
        description: "Self-serve brand audit templates",
        businessArea: "digital_products",
        sourceChannel: "tri_voice",
      }),
    });
    expect(idea1.status).toBe(201);
    const idea1Data = (await idea1.json()) as {
      idea: { id: string };
      duplicateDetected: boolean;
    };
    expect(idea1Data.duplicateDetected).toBe(false);

    const idea2 = await fetch(`${baseUrl}/v1/wealth/ideas`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsId,
        title: "  ai brand audit toolkit ",
        description: "Duplicate capture from text",
        businessArea: "digital_products",
        sourceChannel: "tri_text",
      }),
    });
    expect(idea2.status).toBe(201);
    const idea2Data = (await idea2.json()) as {
      idea: { duplicateOfId: string | null };
      duplicateDetected: boolean;
    };
    expect(idea2Data.duplicateDetected).toBe(true);
    expect(idea2Data.idea.duplicateOfId).toBe(idea1Data.idea.id);

    const triageRes = await fetch(`${baseUrl}/v1/wealth/ideas/triage`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        workspaceId: wsId,
        ideaId: idea1Data.idea.id,
        triageStatus: "research",
      }),
    });
    expect(triageRes.status).toBe(200);

    // 4. Reusable Business Playbook & 10-Dimension Commercial Readiness
    const pbRes = await fetch(`${baseUrl}/v1/wealth/playbooks`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsId,
        slug: "wow-reel-acquisition-playbook",
        title: "WOW Reel Client Acquisition Playbook",
        category: "acquisition",
        preconditions: ["Approved offer catalog", "GHL pipeline connected"],
        steps: ["Discover qualified brand", "Build preview", "SENTINEL inspect", "Send proposal"],
        estimatedCostCents: 150,
        riskLevel: "low",
        approvalRequired: true,
        successCriteria: "Verified paid order with positive contribution margin",
        validated: true,
      }),
    });
    expect(pbRes.status).toBe(201);

    const readinessRes = await fetch(`${baseUrl}/v1/wealth/readiness?workspaceId=${wsId}`, {
      headers,
    });
    expect(readinessRes.status).toBe(200);
    const readinessData = (await readinessRes.json()) as {
      readiness: {
        fullyAutonomousReady: boolean;
        dimensions: { automationReadiness: string; productReadiness: string };
        evidenceSummary: { activePlaybooksCount: number };
      };
    };
    expect(readinessData.readiness.fullyAutonomousReady).toBe(false);
    expect(readinessData.readiness.dimensions.automationReadiness).toBe("VERIFIED");
    expect(readinessData.readiness.dimensions.productReadiness).toBe("UNVERIFIED");
    expect(readinessData.readiness.evidenceSummary.activePlaybooksCount).toBe(1);

    // 5. Bilingual Part III Voice / Text Command via JarvisCommandRouter
    const voiceRes = await fetch(`${baseUrl}/v1/jarvis/command`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsId,
        command: "What is our next financial milestone?",
      }),
    });
    expect(voiceRes.status).toBe(200);
    const voiceJson = (await voiceRes.json()) as {
      result: { intent: string; executedDeterministically: boolean; summary: string };
    };
    expect(voiceJson.result.intent).toBe("WEALTH_CENTER_COMMAND");
    expect(voiceJson.result.executedDeterministically).toBe(true);
    expect(voiceJson.result.summary).toContain("First verified profitable sale");

    // 6. Section 65 Weekly Executive Portfolio Review
    const weeklyRes = await fetch(`${baseUrl}/v1/wealth/weekly-review?workspaceId=${wsId}`, {
      headers,
    });
    expect(weeklyRes.status).toBe(200);
    const weeklyJson = (await weeklyRes.json()) as {
      review: {
        operatingStage: string;
        nextMilestone: string;
        recommendedPriorityActions: string[];
      };
    };
    expect(weeklyJson.review.nextMilestone).toBe("First verified profitable sale");
    expect(weeklyJson.review.recommendedPriorityActions.length).toBeGreaterThanOrEqual(1);
  });
});
