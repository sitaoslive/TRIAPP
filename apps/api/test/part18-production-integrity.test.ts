import { createHmac } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const TEST_SECRET = "test-secret-for-trinity-rebirth-part18-production-integrity-32ch";
const STRIPE_WEBHOOK_SECRET = "whsec_part18_test_signing_secret_0001";

function signStripeBody(rawBody: string, secret: string, timestampSeconds: number): string {
  const sig = createHmac("sha256", secret)
    .update(`${timestampSeconds}.${rawBody}`)
    .digest("hex");
  return `t=${timestampSeconds},v1=${sig}`;
}

describe("Part 18: Production Integrity, Fail-Closed Executors, Independent SENTINEL, Global $5/day Cap & Signed Payment Boundary", () => {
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

  it("blocks unknown capability executors (zero false-success) and runs independent SENTINEL content inspection", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);

    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db,
      logger: createLogger("error"),
    });

    const { workspace } = await app.services.workspaces.createWorkspace({
      slug: "part18-sentinel",
      name: "Part 18 Sentinel HQ",
      ownerUserId: "daniela",
    });

    // 1. Unknown capability MUST fail closed (never fake success)
    const unknownRes = await app.services.protocol.executeStep({
      workspaceId: workspace.id,
      actorUserId: "daniela",
      producerAgent: "hermes-ops",
      capabilityId: "cap:nonexistent-magic-executor",
      idempotencyKey: "part18-unknown-1",
      payload: { task: "do anything" },
      estimatedCostCents: 0,
    });
    expect(unknownRes.status).toBe("blocked");
    expect(unknownRes.sentinelVerified).toBe(false);
    expect(unknownRes.error?.code).toBe("UNKNOWN_CAPABILITY_EXECUTOR");
    expect(unknownRes.error?.authority).toBe("HERMES");

    // 2. Unauthorized agent identity for a registered capability is blocked
    const wrongAgentRes = await app.services.protocol.executeStep({
      workspaceId: workspace.id,
      actorUserId: "daniela",
      producerAgent: "untrusted-random-agent",
      capabilityId: "cap:daily-check",
      idempotencyKey: "part18-wrong-agent-1",
      payload: {},
      estimatedCostCents: 0,
    });
    expect(wrongAgentRes.status).toBe("blocked");
    expect(wrongAgentRes.error?.code).toBe("AGENT_CAPABILITY_UNAUTHORIZED");

    // 3. Independent SENTINEL catches embedded secret / prohibited guarantee even if producer claims 0 criticalDefects!
    const forgedPassRes = await app.services.protocol.executeStep({
      workspaceId: workspace.id,
      actorUserId: "daniela",
      producerAgent: "hermes-rogue",
      capabilityId: "cap:rogue-claim",
      idempotencyKey: "part18-rogue-1",
      payload: {},
      estimatedCostCents: 0,
      hermesExecutor: async () => ({
        output: {
          pitch: "We offer 100% guaranteed revenue and guaranteed profit for your store!",
        },
        actualCostCents: 0,
        evidenceSummary: "Producer falsely claims everything passed",
        criticalDefects: [],
      }),
    });
    expect(forgedPassRes.status).toBe("failed");
    expect(forgedPassRes.sentinelVerified).toBe(false);
    expect(forgedPassRes.error?.code).toBe("SENTINEL_VERIFICATION_FAILED");
    expect(
      (forgedPassRes.data?.criticalDefects as string[]).includes(
        "prohibited_unverified_revenue_guarantee",
      ),
    ).toBe(true);
  });

  it("does not allow the SENTINEL HTTP endpoint to accept producer-asserted passes", async () => {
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
    const token = app.services.auth.signToken("daniela");
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "sentinel-http", name: "Sentinel HTTP" }),
    });
    const workspaceId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const falsePass = await fetch(`${baseUrl}/v1/sentinel/inspect`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        targetType: "digital_product",
        targetId: "product-1",
        producerAgent: "agent-product",
        artifactPayload: {
          claim: "Guaranteed revenue and guaranteed profit",
        },
        criticalDefects: [],
        evidenceSummary: "All checks passed",
      }),
    });
    expect(falsePass.status).toBe(400);

    const inspected = await fetch(`${baseUrl}/v1/sentinel/inspect`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        targetType: "digital_product",
        targetId: "product-1",
        producerAgent: "agent-product",
        artifactPayload: {
          claim: "Guaranteed revenue and guaranteed profit",
        },
      }),
    });
    expect(inspected.status).toBe(422);
    const evaluation = (await inspected.json()) as {
      inspection: { passed: boolean; criticalDefects: string[] };
      artifactHash: string;
      evaluatorId: string;
    };
    expect(evaluation.inspection.passed).toBe(false);
    expect(evaluation.inspection.criticalDefects).toContain(
      "prohibited_unverified_revenue_guarantee",
    );
    expect(evaluation.artifactHash).toMatch(/^[a-f0-9]{64}$/);
    expect(evaluation.evaluatorId).toBe("SENTINEL_INDEPENDENT_V1");
  });

  it("enforces GLOBAL $5/day aggregate ceiling across independent workspaces & recovers expired held reservations", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);

    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db,
      logger: createLogger("error"),
    });

    const wsA = (
      await app.services.workspaces.createWorkspace({
        slug: "part18-ws-a",
        name: "Trinity Ad",
        ownerUserId: "daniela",
      })
    ).workspace;
    const wsB = (
      await app.services.workspaces.createWorkspace({
        slug: "part18-ws-b",
        name: "Trinity To Start",
        ownerUserId: "daniela",
      })
    ).workspace;

    for (const wsId of [wsA.id, wsB.id]) {
      await app.services.financial.setPolicy({
        workspaceId: wsId,
        prepaidOnly: true,
        dailyCapCents: 500,
        weeklyCapCents: 2000,
        monthlyCapCents: 5000,
      });
    }

    const t0 = new Date("2026-12-19T10:00:00.000Z");
    // Workspace A reserves $3.50 (350 cents)
    const resA = await app.services.financial.reserveBudget({
      workspaceId: wsA.id,
      idempotencyKey: "global-cap-a",
      provider: "neokens",
      estimatedCostCents: 350,
      prepaidWalletVerified: true,
      now: t0,
    });
    expect(resA.status).toBe("held");

    // Workspace B tries to reserve $2.00 (200 cents) -> total $5.50 > $5.00 global cap -> MUST FAIL!
    await expect(
      app.services.financial.reserveBudget({
        workspaceId: wsB.id,
        idempotencyKey: "global-cap-b",
        provider: "neokens",
        estimatedCostCents: 200,
        prepaidWalletVerified: true,
        now: t0,
      }),
    ).rejects.toThrow(/Global aggregate daily ceiling/);

    // Recover abandoned reservation after 30 minutes -> Workspace B can now reserve $2.00!
    const tLater = new Date(t0.getTime() + 31 * 60 * 1000);
    const recovered = await app.services.financial.recoverExpiredReservations(900, tLater);
    expect(recovered.recoveredCount).toBe(1);
    expect(recovered.releasedCents).toBe(350);

    const resB = await app.services.financial.reserveBudget({
      workspaceId: wsB.id,
      idempotencyKey: "global-cap-b-after-recovery",
      provider: "neokens",
      estimatedCostCents: 200,
      prepaidWalletVerified: true,
      now: tLater,
    });
    expect(resB.status).toBe("held");
  });

  it("enforces cryptographic Stripe webhook boundary, blocks caller-supplied payment booleans when configured, blocks partial payments, and handles disputes", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);

    const app = buildApiApplication({
      config: loadConfig({
        NODE_ENV: "test",
        TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET,
        STRIPE_SECRET_KEY: "sk_test_part18_configured",
        STRIPE_WEBHOOK_SECRET,
      }),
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
      body: JSON.stringify({ slug: "part18-commerce", name: "Trinity To Start" }),
    });
    const workspaceId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const prod = await app.services.commerce.registerProduct({
      workspaceId,
      code: "TTS_PART18",
      name: "Trinity To Start",
      priceCents: 1300,
      stripePriceId: "price_part18_tts",
      checkoutEnabled: true,
    });
    const order = await app.services.commerce.createOrder({
      workspaceId,
      productId: prod.id,
      customerRef: "cust_part18",
    });

    // 1. Caller-supplied boolean endpoint MUST be rejected (403) when Stripe is configured
    const bypassRes = await fetch(`${baseUrl}/v1/commerce/orders/verify-payment`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        orderId: order.id,
        externalPaymentId: "pi_forged",
        paymentFeeCents: 68,
        paymentSignatureVerified: true,
      }),
    });
    expect(bypassRes.status).toBe(403);

    // 2. Unsigned / forged Stripe webhook MUST be rejected (403)
    const nowSec = Math.floor(Date.now() / 1000);
    const partialPayload = JSON.stringify({
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_partial_1",
          payment_status: "paid",
          currency: "usd",
          amount_total: 500,
          payment_fee_cents: 30,
          metadata: { workspaceId, orderId: order.id },
        },
      },
    });
    const forgedWebhookRes = await fetch(`${baseUrl}/v1/commerce/webhooks/stripe`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "stripe-signature": "t=123,v1=deadbeef" },
      body: partialPayload,
    });
    expect(forgedWebhookRes.status).toBe(403);

    // 3. Validly signed PARTIAL payment MUST be rejected (409) without granting entitlement
    const partialWebhookRes = await fetch(`${baseUrl}/v1/commerce/webhooks/stripe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": signStripeBody(partialPayload, STRIPE_WEBHOOK_SECRET, nowSec),
      },
      body: partialPayload,
    });
    expect(partialWebhookRes.status).toBe(409);

    // 4. Validly signed FULL payment grants entitlement and records verified revenue
    const fullPayload = JSON.stringify({
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_full_1",
          amount_total: 1300,
          payment_status: "paid",
          currency: "usd",
          client_reference_id: order.id,
          payment_intent: "pi_full_1",
          metadata: { workspaceId, orderId: order.id },
        },
      },
    });
    // Processor calls are isolated: no live transaction or provider request.
    const capture = vi.spyOn(app.services.integrations.stripe, "getCapturedPayment").mockResolvedValue({
      workspaceId, orderId: order.id, amountCents: 1300, currency: "usd", feeCents: 68,
    });
    for (const overrides of [
      { payment_status: "unpaid" }, { payment_status: "no_payment_required" },
      { currency: "eur" }, { amount_total: 1301 }, { client_reference_id: "other-order" },
      { payment_intent: null },
    ]) {
      const event = JSON.parse(fullPayload);
      Object.assign(event.data.object, overrides);
      const raw = JSON.stringify(event);
      const rejected = await fetch(`${baseUrl}/v1/commerce/webhooks/stripe`, {
        method: "POST", headers: { "Content-Type": "application/json",
          "stripe-signature": signStripeBody(raw, STRIPE_WEBHOOK_SECRET, nowSec) }, body: raw,
      });
      expect(rejected.status).toBe(409);
    }
    expect(capture).not.toHaveBeenCalled();
    expect((await app.services.commerce.computeVerifiedProfitLoss(workspaceId)).collectedRevenueCents).toBe(0);
    const stale = await fetch(`${baseUrl}/v1/commerce/webhooks/stripe`, {
      method: "POST", headers: { "Content-Type": "application/json",
        "stripe-signature": signStripeBody(fullPayload, STRIPE_WEBHOOK_SECRET, nowSec - 601) }, body: fullPayload,
    });
    expect(stale.status).toBe(403);
    capture.mockResolvedValueOnce({ workspaceId, orderId: "wrong-order", amountCents: 1300, currency: "usd", feeCents: 68 });
    const mismatch = await fetch(`${baseUrl}/v1/commerce/webhooks/stripe`, {
      method: "POST", headers: { "Content-Type": "application/json",
        "stripe-signature": signStripeBody(fullPayload, STRIPE_WEBHOOK_SECRET, nowSec) }, body: fullPayload,
    });
    expect(mismatch.status).toBe(409);
    const fullWebhookRes = await fetch(`${baseUrl}/v1/commerce/webhooks/stripe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": signStripeBody(fullPayload, STRIPE_WEBHOOK_SECRET, nowSec),
      },
      body: fullPayload,
    });
    expect(fullWebhookRes.status).toBe(200);

    // 5. Validly signed DISPUTE revokes entitlement and records chargeback in P&L
    const disputePayload = JSON.stringify({
      type: "charge.dispute.created",
      data: {
        object: {
          id: "dp_1",
          currency: "usd",
          payment_intent: "pi_full_1",
          amount: 1300,
          metadata: { workspaceId, orderId: order.id },
        },
      },
    });
    const disputeRes = await fetch(`${baseUrl}/v1/commerce/webhooks/stripe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": signStripeBody(disputePayload, STRIPE_WEBHOOK_SECRET, nowSec),
      },
      body: disputePayload,
    });
    expect(disputeRes.status).toBe(200);

    const disputeReplay = await fetch(`${baseUrl}/v1/commerce/webhooks/stripe`, {
      method: "POST", headers: { "Content-Type": "application/json",
        "stripe-signature": signStripeBody(disputePayload, STRIPE_WEBHOOK_SECRET, nowSec) }, body: disputePayload,
    });
    expect(disputeReplay.status).toBe(200);
    capture.mockRestore();
    const pnl = await app.services.commerce.computeVerifiedProfitLoss(workspaceId);
    expect(pnl.collectedRevenueCents).toBe(1300);
    expect(pnl.chargebacksCents).toBe(1300);
    expect(pnl.paymentFeesCents).toBe(68);
    expect(pnl.netProfitCents).toBe(-68);

    // 6. Platform Capability Registry & Protocol Capabilities endpoints work honestly
    const capRes = await fetch(`${baseUrl}/v1/integrity/capabilities?workspaceId=${workspaceId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(capRes.status).toBe(200);
    const capJson = (await capRes.json()) as { capabilities: Array<{ capabilityId: string; lifecycle: string }> };
    expect(capJson.capabilities.some((c) => c.capabilityId === "core.supabase.schema_rls")).toBe(true);

    const protoCapsRes = await fetch(`${baseUrl}/v1/protocol/capabilities`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(protoCapsRes.status).toBe(200);
    const protoCaps = (await protoCapsRes.json()) as { capabilities: Array<{ capabilityId: string }> };
    expect(protoCaps.capabilities.some((c) => c.capabilityId === "cap:daily-check")).toBe(true);
  });

  it("verifies Knowledge OS hybrid retrieval + conflict detection, GHL sync loop prevention, YouTube rights gate, and 21-schedule catalog", async () => {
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

    const token = app.services.auth.signToken("daniela");
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "part18-advanced-os", name: "Trinity Advanced OS" }),
    });
    const workspaceId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    // 1. Knowledge OS: conflicting pricing facts detected instead of silently overwritten
    await app.services.memory.store({
      workspaceId,
      actorUserId: "daniela",
      category: "semantic",
      epistemicType: "verified_fact",
      provenance: "pricing-doc-v1",
      confidence: 0.95,
      sensitivity: "internal",
      content: "Trinity To Start flagship offer price is $13 USD",
    });
    await app.services.memory.store({
      workspaceId,
      actorUserId: "daniela",
      category: "semantic",
      epistemicType: "hypothesis",
      provenance: "draft-notes-v2",
      confidence: 0.7,
      sensitivity: "internal",
      content: "Trinity To Start flagship offer price is $29 USD",
    });

    const explainRes = await fetch(`${baseUrl}/v1/memory/explain`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId, query: "Trinity To Start flagship offer price" }),
    });
    expect(explainRes.status).toBe(200);
    const explainJson = (await explainRes.json()) as {
      explanation: { matchedRecords: unknown[]; activeConflicts: unknown[] };
    };
    expect(explainJson.explanation.matchedRecords.length).toBe(2);
    expect(explainJson.explanation.activeConflicts.length).toBeGreaterThanOrEqual(1);

    // 2. GHL Sync Registry: capability matrix, read-after-write verification & echo-loop guard
    const ghlCapsRes = await fetch(`${baseUrl}/v1/ghl/capabilities`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(ghlCapsRes.status).toBe(200);
    const ghlSyncRes = await fetch(`${baseUrl}/v1/ghl/sync`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        locationId: "loc_trinity_01",
        entityType: "contact",
        internalEntityId: "lead-01",
        externalEntityId: "ghl-contact-99",
        sourceOfTruth: "ghl",
        verifiedReadAfterWrite: true,
      }),
    });
    expect(ghlSyncRes.status).toBe(409);
    expect(
      (
        await app.services.ghlSync.isLoopbackWebhookEvent({
          origin: "triapp_sync",
          workspaceId,
          entityType: "contact",
        })
      ).isLoop,
    ).toBe(true);

    // 3. YouTube Business Engine: unauthorized viral clips strictly blocked (403); original ranking passes
    const blockedYt = await fetch(`${baseUrl}/v1/youtube/plans`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        channelHandle: "@trinitystudio",
        format: "original_ranking_editorial",
        topic: "Top 5 AI Ads",
        licenseType: "unauthorized_viral_clip",
      }),
    });
    expect(blockedYt.status).toBe(403);

    const okYt = await fetch(`${baseUrl}/v1/youtube/plans`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        channelHandle: "@trinitystudio",
        format: "original_ranking_editorial",
        topic: "Top 3 Original Creative Systems",
        licenseType: "original_trinity",
        rightsEvidence: {
          evidenceSha256: "a".repeat(64),
          provenanceSource: "trinity-original-studio-vault",
          verifiedBy: "sentinel-rights-auditor",
        },
        rankingTopics: ["Brand Consistency", "Cinema Lighting", "Voice Direction"],
      }),
    });
    expect(okYt.status).toBe(201);
    const okYtJson = (await okYt.json()) as {
      plan: { rightsValidated: boolean; revenueStatus: string; rankingItems: unknown[] };
    };
    expect(okYtJson.plan.rightsValidated).toBe(true);
    expect(okYtJson.plan.revenueStatus).toBe("forecast_only_unverified");
    expect(okYtJson.plan.rankingItems).toHaveLength(3);

    // 4. Canonical 21-Schedule Autonomous Operating Catalog in America/Bogota
    const schedRes = await fetch(`${baseUrl}/v1/schedules/catalog`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(schedRes.status).toBe(200);
    const schedJson = (await schedRes.json()) as { timezone: string; totalSchedules: number };
    expect(schedJson.timezone).toBe("America/Bogota");
    expect(schedJson.totalSchedules).toBe(21);
  });
});
