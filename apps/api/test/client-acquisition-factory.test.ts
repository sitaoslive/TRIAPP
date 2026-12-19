import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const TEST_SECRET = "test-secret-for-trinity-acquisition-factory-e2e-32chars";

describe("Autonomous Client Acquisition, Creative Sales & Recurring Revenue Factory (Section 68 Sandbox)", () => {
  const openServers: Server[] = [];
  const openDbs: SqliteDatabaseClient[] = [];

  afterEach(async () => {
    for (const s of openServers.splice(0)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    for (const db of openDbs.splice(0)) {
      await db.close();
    }
  });

  it("certifies domain deduplication, 7-weight scoring + hard disqualifiers, Tier A preview gating, SENTINEL rubric hard failures, opt-out suppression, undefined 0-customer CAC & recurring revenue", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);
    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db,
      logger: createLogger("error"),
    });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    openServers.push(app.server);
    const { port } = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;
    const token = app.services.auth.signToken("owner-daniela");
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "trinity-ad", name: "Trinity Ad Commercial" }),
    });
    const workspaceId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    // 1. Domain Normalization & Deduplication (Section 11)
    const p1 = await fetch(`${baseUrl}/v1/acquisition/prospects`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        businessName: "Maison Lune Cosmetics",
        domain: "https://www.MaisonLune.com/catalog",
        country: "CO",
        marketCategory: "beauty_cosmetics",
        contactChannel: "hello@maisonlune.com",
        sourceProvenance: "official_business_directory",
      }),
    });
    expect(p1.status).toBe(201);
    const p1Id = ((await p1.json()) as { prospect: { id: string } }).prospect.id;

    const p1Dup = await fetch(`${baseUrl}/v1/acquisition/prospects`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        businessName: "Maison Lune",
        domain: "maisonlune.com",
        marketCategory: "beauty_cosmetics",
        sourceProvenance: "repeat_discovery",
      }),
    });
    expect(p1Dup.status).toBe(200);
    expect(((await p1Dup.json()) as { prospect: { id: string; deduplicated: boolean } }).prospect).toMatchObject({
      id: p1Id,
      deduplicated: true,
    });

    // 2. Weak Tier C prospect cannot consume paid creative preview credits (Section 14 & 67)
    const pWeak = await fetch(`${baseUrl}/v1/acquisition/prospects`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        businessName: "Weak Fit Shop",
        domain: "weakfit.example",
        marketCategory: "generic",
        sourceProvenance: "directory",
      }),
    });
    const weakId = ((await pWeak.json()) as { prospect: { id: string } }).prospect.id;

    const blockedTierC = await fetch(`${baseUrl}/v1/acquisition/previews`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        prospectId: weakId,
        previewType: "product_hero",
        estimatedCostCents: 25,
        estimatedSaleContributionCents: 40000,
        conservativeSaleProbability: 0.1,
        conceptSummary: "Hero concept",
        rubric: {
          brandFidelity: 95,
          productFidelity: 95,
          visualCraftsmanship: 95,
          commercialRelevance: 95,
          originality: 95,
          technicalIntegrity: 95,
          accessibility: 95,
        },
      }),
    });
    expect(blockedTierC.status).toBe(403);

    // 3. Hard disqualifier overrides high numerical score (Section 13)
    const disqRes = await fetch(`${baseUrl}/v1/acquisition/prospects/score`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        prospectId: weakId,
        scores: {
          verifiedNeed: 99,
          serviceFit: 99,
          buyingSignals: 99,
          expectedMargin: 99,
          deliverability: 99,
          repeatPotential: 99,
          productionFeasibility: 99,
          hardDisqualifier: "prohibited_commercial_category",
        },
      }),
    });
    expect(disqRes.status).toBe(200);
    expect(((await disqRes.json()) as { qualification: { tier: string } }).qualification.tier).toBe(
      "DISQUALIFIED",
    );

    // 4. Score Maison Lune as Tier A -> SENTINEL hard failure blocks release (422) -> clean 94/100 certifies (201)
    const scoreA = await fetch(`${baseUrl}/v1/acquisition/prospects/score`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        prospectId: p1Id,
        scores: {
          verifiedNeed: 92,
          serviceFit: 90,
          buyingSignals: 85,
          expectedMargin: 88,
          deliverability: 90,
          repeatPotential: 85,
          productionFeasibility: 95,
        },
      }),
    });
    expect(((await scoreA.json()) as { qualification: { tier: string } }).qualification.tier).toBe("A");

    // Scenario 8: Quality hard failure blocks release even with high average score
    const badPreview = await fetch(`${baseUrl}/v1/acquisition/previews`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        prospectId: p1Id,
        previewType: "product_hero",
        estimatedCostCents: 20,
        estimatedSaleContributionCents: 45000,
        conservativeSaleProbability: 0.1,
        conceptSummary: "Concept with distorted bottle label",
        rubric: {
          brandFidelity: 95,
          productFidelity: 95,
          visualCraftsmanship: 95,
          commercialRelevance: 95,
          originality: 95,
          technicalIntegrity: 95,
          accessibility: 95,
          hardFailureReason: "Incorrect product packaging label detected by SENTINEL",
        },
      }),
    });
    expect(badPreview.status).toBe(422);

    // Scenario 1: Clean 94/100 preview certifies and stores private speculative asset
    const goodPreview = await fetch(`${baseUrl}/v1/acquisition/previews`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        prospectId: p1Id,
        previewType: "product_hero",
        estimatedCostCents: 20,
        estimatedSaleContributionCents: 45000,
        conservativeSaleProbability: 0.1,
        conceptSummary: "Luxury editorial lifestyle concept on obsidian stone",
        rubric: {
          brandFidelity: 95,
          productFidelity: 94,
          visualCraftsmanship: 96,
          commercialRelevance: 92,
          originality: 93,
          technicalIntegrity: 95,
          accessibility: 92,
        },
      }),
    });
    expect(goodPreview.status).toBe(201);
    const gpJson = (await goodPreview.json()) as {
      preview: { sentinelCertified: boolean; privateAssetId: string };
    };
    expect(gpJson.preview.sentinelCertified).toBe(true);
    expect(gpJson.preview.privateAssetId).toBeTruthy();

    // 5. Scenario 7: Opt-out reply immediately suppresses prospect & blocks further preview/contact
    const optOut = await fetch(`${baseUrl}/v1/acquisition/responses/classify`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        prospectId: p1Id,
        messageText: "Please unsubscribe and stop contacting us.",
      }),
    });
    expect(optOut.status).toBe(200);
    expect(((await optOut.json()) as { result: { classification: string; suppressed: boolean } }).result).toMatchObject({
      classification: "opt_out",
      suppressed: true,
    });

    const blockedAfterOptOut = await fetch(`${baseUrl}/v1/acquisition/previews`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        prospectId: p1Id,
        previewType: "storyboard",
        estimatedCostCents: 10,
        estimatedSaleContributionCents: 45000,
        conservativeSaleProbability: 0.1,
        conceptSummary: "Should be blocked",
        rubric: {
          brandFidelity: 95,
          productFidelity: 95,
          visualCraftsmanship: 95,
          commercialRelevance: 95,
          originality: 95,
          technicalIntegrity: 95,
          accessibility: 95,
        },
      }),
    });
    expect(blockedAfterOptOut.status).toBe(403);

    // 6. Section 51: Unit economics CAC is explicitly undefined (null) when 0 paying customers exist!
    const econRes = await fetch(
      `${baseUrl}/v1/acquisition/unit-economics?workspaceId=${workspaceId}`,
      { headers },
    );
    expect(econRes.status).toBe(200);
    const econJson = (await econRes.json()) as {
      unitEconomics: { cacCents: number | null; cacStatus: string; verifiedCollectedRevenueCents: number };
    };
    expect(econJson.unitEconomics.cacCents).toBeNull();
    expect(econJson.unitEconomics.cacStatus).toBe("undefined_zero_paying_customers");
    expect(econJson.unitEconomics.verifiedCollectedRevenueCents).toBe(0);

    // 7. Scenario 4: Recurring subscription & referral consent provenance + Dashboard
    const subRes = await fetch(`${baseUrl}/v1/acquisition/subscriptions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        customerName: "Atelier Sol",
        offerCode: "CONTENT_ENGINE",
        monthlyPriceCents: 119000,
        contractedDeliverablesPerPeriod: 8,
        directCostCents: 15000,
      }),
    });
    expect(subRes.status).toBe(201);

    const refRes = await fetch(`${baseUrl}/v1/acquisition/referrals`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        referringCustomer: "Atelier Sol",
        referredBusiness: "Vela Ceramics",
        communicationEligible: false,
      }),
    });
    expect(refRes.status).toBe(201);
    expect(((await refRes.json()) as { referral: { outreachPermitted: boolean } }).referral.outreachPermitted).toBe(
      false,
    );

    const dashRes = await fetch(
      `${baseUrl}/v1/acquisition/dashboard?workspaceId=${workspaceId}`,
      { headers },
    );
    expect(dashRes.status).toBe(200);
    const dashJson = (await dashRes.json()) as {
      dashboard: { totalProspects: number; suppressedProspects: number; certifiedPreviews: number };
    };
    expect(dashJson.dashboard.totalProspects).toBe(2);
    expect(dashJson.dashboard.suppressedProspects).toBe(1);
    expect(dashJson.dashboard.certifiedPreviews).toBe(1);

    // 8. Sections 35–36: Offer recommendation + margin-floor enforcement
    const recOk = await fetch(`${baseUrl}/v1/acquisition/offers/recommend`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        needType: "single_video",
        basePriceCents: 49700,
        requestedDiscountCents: 0,
        directAiCostCents: 300,
        allocatedLaborCents: 5000,
      }),
    });
    expect(recOk.status).toBe(200);
    expect(((await recOk.json()) as { recommendation: { recommendedOfferCode: string } }).recommendation.recommendedOfferCode).toBe(
      "WOW_REEL",
    );

    const recBelowFloor = await fetch(`${baseUrl}/v1/acquisition/offers/recommend`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        needType: "single_video",
        basePriceCents: 49700,
        requestedDiscountCents: 42000,
        directAiCostCents: 300,
        allocatedLaborCents: 5000,
        minimumMarginBps: 6000,
      }),
    });
    expect(recBelowFloor.status).toBe(403);

    // 9. Section 41: Scoped scene-level revision vs out-of-scope quote
    const revInScope = await fetch(`${baseUrl}/v1/acquisition/revisions/evaluate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        contractedRevisionsIncluded: 2,
        revisionsAlreadyUsed: 1,
        affectedSceneIds: ["scene-002"],
        estimatedSceneCostCents: 40,
      }),
    });
    expect(revInScope.status).toBe(200);
    expect(((await revInScope.json()) as { revision: { decision: string; regenerateFullVideo: boolean } }).revision).toMatchObject({
      decision: "in_scope_scene_regen",
      regenerateFullVideo: false,
    });

    const revOutOfScope = await fetch(`${baseUrl}/v1/acquisition/revisions/evaluate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        contractedRevisionsIncluded: 2,
        revisionsAlreadyUsed: 2,
        affectedSceneIds: ["scene-002", "scene-003"],
        estimatedSceneCostCents: 40,
      }),
    });
    expect(revOutOfScope.status).toBe(200);
    expect(((await revOutOfScope.json()) as { revision: { decision: string; quotedAdditionalPriceCents: number } }).revision).toMatchObject({
      decision: "out_of_scope_quote_required",
      quotedAdditionalPriceCents: 30000,
    });
  });
});
