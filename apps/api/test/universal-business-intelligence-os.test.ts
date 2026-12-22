import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import {
  assertFieldOwnershipWrite,
  assertGhlProjectResourceAuthorized,
  verifyGhlEd25519WebhookSignature,
} from "../src/modules/intelligence/source-of-truth-registry.js";

const TEST_SECRET = "test-secret-for-trinity-universal-business-intelligence-os-32ch";

describe("Universal Business Intelligence, Knowledge & Autonomous Operations OS", () => {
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

  it("enforces field-level Source of Truth ownership and verifies real GHL Ed25519 webhook signatures", () => {
    // 1. TRIAPP (supabase) cannot overwrite Stripe-authoritative payment settlement fields
    expect(() =>
      assertFieldOwnershipWrite({
        entityType: "payment_settlement",
        writer: "supabase",
        fieldsToUpdate: ["amount_captured"],
      }),
    ).toThrow(/Ownership violation/);

    // Local enrichment field on GHL contact IS allowed for Supabase
    const okEnrich = assertFieldOwnershipWrite({
      entityType: "crm_contact",
      writer: "supabase",
      fieldsToUpdate: ["qualification_score"],
    });
    expect(okEnrich.allowed).toBe(true);

    // 2. Cryptographic GHL Ed25519 raw-body verification
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const rawBody = JSON.stringify({ type: "ContactCreate", locationId: "loc_1", id: "cnt_1" });
    const sigBase64 = cryptoSign(null, Buffer.from(rawBody, "utf8"), privateKey).toString("base64");

    expect(
      verifyGhlEd25519WebhookSignature({ rawBody, signatureBase64: sigBase64, publicKeyPem }),
    ).toBe(true);
    expect(
      verifyGhlEd25519WebhookSignature({
        rawBody: `${rawBody} tampered`,
        signatureBase64: sigBase64,
        publicKeyPem,
      }),
    ).toBe(false);
  });

  it("verifies Temporal Knowledge Context Compiler, Persistent Goals, 5-Level Autonomy, Quiet Hours & Digital Twin Simulator over HTTP", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);

    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET, GHL_LOCATION_ID: "loc_trinity" }),
      db,
      logger: createLogger("error"),
    });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    openServers.push(app.server);
    const { port } = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    const token = app.services.auth.signToken("daniela");
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "ubios-tts", name: "Trinity To Start" }),
    });
    const workspaceId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    // 1. Source of Truth Registry endpoint
    const sotRes = await fetch(`${baseUrl}/v1/intelligence/source-of-truth`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(sotRes.status).toBe(200);
    const sotJson = (await sotRes.json()) as { registry: Array<{ entityType: string }> };
    expect(sotJson.registry.some((e) => e.entityType === "payment_settlement")).toBe(true);

    // 2. Context Compiler: temporal pricing + trust tier ranking + confidential exclusion
    const compileRes = await fetch(`${baseUrl}/v1/intelligence/context/compile`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        agentRole: "proposal-architect",
        missionObjective: "Prepare current March offer proposal",
        allowConfidential: false,
        remainingBudgetCents: 420,
        tokenBudget: 500,
        asOf: "2026-03-15T12:00:00.000Z",
        candidateFacts: [
          {
            id: "f-old-jan",
            workspaceId,
            topic: "offer_price",
            content: "January promo price $497",
            trustTier: "approved_internal_record",
            effectiveFrom: "2026-01-01T00:00:00.000Z",
            effectiveUntil: "2026-01-31T23:59:59.000Z",
            verifiedAt: "2026-01-01T00:00:00.000Z",
            sensitivity: "internal",
          },
          {
            id: "f-secret",
            workspaceId,
            topic: "owner_note",
            content: "Private personal strategy",
            trustTier: "constitutional_policy",
            effectiveFrom: "2026-01-01T00:00:00.000Z",
            verifiedAt: "2026-01-01T00:00:00.000Z",
            sensitivity: "owner_private",
          },
          {
            id: "f-hyp",
            workspaceId,
            topic: "offer_price",
            content: "AI guess price $699",
            trustTier: "ai_generated_hypothesis",
            effectiveFrom: "2026-03-01T00:00:00.000Z",
            verifiedAt: "2026-03-01T00:00:00.000Z",
            sensitivity: "internal",
          },
          {
            id: "f-mar-approved",
            workspaceId,
            topic: "offer_price",
            content: "Approved March price $597",
            trustTier: "approved_internal_record",
            effectiveFrom: "2026-03-01T00:00:00.000Z",
            verifiedAt: "2026-03-01T00:00:00.000Z",
            sensitivity: "internal",
          },
        ],
      }),
    });
    expect(compileRes.status).toBe(200);
    const compiled = ((await compileRes.json()) as {
      compiled: {
        excludedConfidentialCount: number;
        excludedExpiredCount: number;
        selectedFacts: Array<{ id: string }>;
      };
    }).compiled;
    expect(compiled.excludedConfidentialCount).toBe(1);
    expect(compiled.excludedExpiredCount).toBe(1);
    expect(compiled.selectedFacts[0]?.id).toBe("f-mar-approved");

    // 3. Persistent Goal Engine + 5-Level Autonomy Enforcement + Attention Quiet Hours
    const goalRes = await fetch(`${baseUrl}/v1/intelligence/goals`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        businessObjective: "First verified profitable digital product sale",
        targetOutcome: "1 verified Stripe checkout + fulfillment",
        currentBaseline: "$0 verified revenue",
        successMetric: "verified_orders >= 1 AND net_profit_cents > 0",
        priority: "critical",
        autonomyLevel: "L2_EXECUTE_INTERNAL",
        dependencies: ["approved_product", "signed_stripe_webhook"],
        nextAction: "Run Stripe sandbox checkout",
      }),
    });
    expect(goalRes.status).toBe(201);

    const prohibitedRes = await fetch(`${baseUrl}/v1/intelligence/autonomy/authorize`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        workspaceAutonomyLevel: "L4_CONTINUOUS_MANAGED",
        actionCategory: "prohibited",
      }),
    });
    expect(prohibitedRes.status).toBe(403);

    const quietTriage = app.services.goalAutonomy.triageAttentionItem({
      category: "important_opportunity",
      isQuietHours: true,
    });
    expect(quietTriage.deliveryMode).toBe("bundle_in_briefing");
    expect(quietTriage.suppressedByQuietHours).toBe(true);

    // 4. Business Digital Twin Deterministic Sensitivity Simulator (simulationOnly=true, verifiedRevenueCents=0)
    const simRes = await fetch(`${baseUrl}/v1/intelligence/simulation/digital-twin`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        offerName: "Trinity To Start",
        observedPriceCents: 1300,
        observedFulfillmentCostCents: 100,
        observedPaymentFeeBps: 350,
        monthlyFixedOverheadCents: 5000,
        assumedConversionRate: 0.02,
        assumedTrafficPerMonth: 1000,
        targetMonthlyNetProfitCents: 100000,
      }),
    });
    expect(simRes.status).toBe(200);
    const report = ((await simRes.json()) as {
      report: { simulationOnly: boolean; verifiedRevenueCents: number; scenarios: unknown[] };
    }).report;
    expect(report.simulationOnly).toBe(true);
    expect(report.verifiedRevenueCents).toBe(0);
    expect(report.scenarios).toHaveLength(3);

    // 5. Durable State Transition Guard (Section 57)
    const illegalTrans = await fetch(`${baseUrl}/v1/intelligence/transitions/validate`, {
      method: "POST",
      headers,
      body: JSON.stringify({ from: "CREATED", to: "COMPLETED", hasVerificationEvidence: true }),
    });
    expect(illegalTrans.status).toBe(409);

    const noEvidenceComplete = await fetch(`${baseUrl}/v1/intelligence/transitions/validate`, {
      method: "POST",
      headers,
      body: JSON.stringify({ from: "RUNNING", to: "COMPLETED", hasVerificationEvidence: false }),
    });
    expect(noEvidenceComplete.status).toBe(409);

    const legalComplete = await fetch(`${baseUrl}/v1/intelligence/transitions/validate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        from: "RUNNING",
        to: "COMPLETED",
        hasVerificationEvidence: true,
        commercialGuard: { rule: "unpaid_to_fulfilled", authorized: true },
      }),
    });
    expect(legalComplete.status).toBe(200);

    // 6. Authenticated GHL Ed25519 Webhook Ingestion Route (Section 54)
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const prevKey = process.env.GHL_WEBHOOK_PUBLIC_KEY;
    try {
      delete process.env.GHL_WEBHOOK_PUBLIC_KEY;
      const unconfGhl = await fetch(`${baseUrl}/v1/webhooks/ghl`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "ContactCreate" }),
      });
      expect(unconfGhl.status).toBe(403);

      process.env.GHL_WEBHOOK_PUBLIC_KEY = publicKey
        .export({ type: "spki", format: "pem" })
        .toString();
      // Seed a trusted internal fixture; an HTTP caller cannot mark this verified.
      await app.services.ghlSync.recordSyncMapping({workspaceId, locationId:"loc_trinity",
        entityType:"contact",internalEntityId:"local-cnt-100",externalEntityId:"cnt_100",
        sourceOfTruth:"ghl",verifiedReadAfterWrite:true});
      const rawGhl = JSON.stringify({
        type: "ContactCreate",
        locationId: "loc_trinity",
        workspaceId,
        id: "cnt_100",
      });
      const validSig = cryptoSign(null, Buffer.from(rawGhl, "utf8"), privateKey).toString("base64");

      const okGhl = await fetch(`${baseUrl}/v1/webhooks/ghl`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-wh-signature": validSig },
        body: rawGhl,
      });
      expect(okGhl.status).toBe(200);
      const okGhlJson = (await okGhl.json()) as { verifiedEd25519: boolean; ignoredLoop: boolean };
      expect(okGhlJson.verifiedEd25519).toBe(true);
      expect(okGhlJson.ignoredLoop).toBe(false);
      const duplicate = await fetch(`${baseUrl}/v1/webhooks/ghl`, {
        method:"POST",headers:{"Content-Type":"application/json","x-wh-signature":validSig},body:rawGhl
      });
      expect(((await duplicate.json()) as {status:string}).status).toBe("duplicate");
      const mapped = await app.services.ghlSync.listWorkspaceSyncRecords(workspaceId);
      expect(mapped[0]?.syncStatus).toBe("pending_verification");

      // Echo-loop webhook from triapp_sync is safely ignored
      const echoRaw = JSON.stringify({
        type: "ContactUpdate",
        locationId: "loc_trinity",
        workspaceId,
        origin: "triapp_sync",
      });
      const echoSig = cryptoSign(null, Buffer.from(echoRaw, "utf8"), privateKey).toString("base64");
      const echoRes = await fetch(`${baseUrl}/v1/webhooks/ghl`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-wh-signature": echoSig },
        body: echoRaw,
      });
      expect(echoRes.status).toBe(200);
      expect(((await echoRes.json()) as { ignoredLoop: boolean }).ignoredLoop).toBe(true);
    } finally {
      if (prevKey === undefined) {
        delete process.env.GHL_WEBHOOK_PUBLIC_KEY;
      } else {
        process.env.GHL_WEBHOOK_PUBLIC_KEY = prevKey;
      }
    }

    // 7. Section 26 Knowledge Freshness Engine (very_dynamic stale -> must_verify_live)
    const freshRes = await fetch(`${baseUrl}/v1/intelligence/knowledge/freshness`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        volatility: "very_dynamic",
        lastVerifiedAtIso: "2025-01-01T00:00:00.000Z",
      }),
    });
    expect(freshRes.status).toBe(200);
    const { freshness } = (await freshRes.json()) as {
      freshness: { isStale: boolean; requiredAction: string };
    };
    expect(freshness.isStale).toBe(true);
    expect(freshness.requiredAction).toBe("must_verify_live");

    // 8. Section 41 GHL Project Resource Mapping Guard
    const mapping = {
      projectId: "proj-trinity-ad",
      ghlLocationId: "loc_trinity",
      approvedPipelineIds: ["pipe_ad_1"],
      approvedWorkflowIds: ["wf_ad_1"],
      approvedCalendarIds: ["cal_ad_1"],
      approvedProductIds: ["prod_ad_1"],
      approvedSocialAccountIds: ["soc_ad_1"],
    };
    expect(
      assertGhlProjectResourceAuthorized({
        mapping,
        resourceType: "pipeline",
        resourceId: "pipe_ad_1",
      }).authorized,
    ).toBe(true);
    expect(() =>
      assertGhlProjectResourceAuthorized({
        mapping,
        resourceType: "pipeline",
        resourceId: "pipe_unauthorized_999",
      }),
    ).toThrow(/not authorized/i);

    // 9. Section 64 Profit-First Mission Prioritization
    const prioRes = await fetch(`${baseUrl}/v1/intelligence/missions/prioritize`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        candidates: [
          {
            missionKey: "busywork-research-experiment",
            expectedContributionProfitCents: 10000,
            estimatedCostCents: 500,
            timeToOutcomeDays: 30,
            confidence: 0.2,
            riskScore: 6,
            hasVerifiedRevenueEvidence: false,
          },
          {
            missionKey: "verified-paid-client-fulfillment",
            expectedContributionProfitCents: 40000,
            estimatedCostCents: 1000,
            timeToOutcomeDays: 5,
            confidence: 0.9,
            riskScore: 2,
            hasVerifiedRevenueEvidence: true,
          },
        ],
      }),
    });
    expect(prioRes.status).toBe(200);
    const { ranked } = (await prioRes.json()) as { ranked: Array<{ missionKey: string }> };
    expect(ranked[0]?.missionKey).toBe("verified-paid-client-fulfillment");
  });
});
