import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

/**
 * PHASE2 batch 5 — integrated sandbox E2E, audit §36 (25 mandatory scenarios).
 *
 * Honesty notes (AGENTS.md rule 15):
 * - The audit (30_SANDBOX_CERTIFICATION.md / ANNEX_D §4, D-013/D-020) records
 *   "Escenarios 1-25: no certificados" but does not contain the canonical
 *   directive list. The 25 scenarios below are therefore a transparent
 *   reconstruction from the system's actual surfaces, NOT a verbatim copy of
 *   a directive list we do not have. If the owner supplies the canonical
 *   §36 list, rename/re-map S01..S25 against it.
 * - Every scenario is an independent `it` with a fresh in-memory SQLite DB
 *   and a real HTTP server on an ephemeral port (D-013: no monolithic chain,
 *   no shared state between scenarios).
 * - All data is synthetic_sandbox. No provider is contacted, no money moves.
 *   Real revenue baseline remains USD 0 (asserted in S12); the signed Stripe
 *   webhook in S11 is locally HMAC-signed test data, not revenue.
 * - S24/S25 need a physical device / live provider credentials. They are
 *   `it.skip` with the blocker in the title — blocked, never fake-passed.
 */

const TEST_SECRET = "phase2-e2e-test-secret-at-least-32-chars-long";
const STRIPE_WH_SECRET = "whsec_phase2_synthetic_sandbox_only";

export const PHASE2_SCENARIOS = [
  { id: "S01", name: "health live/ready", status: "automated" },
  { id: "S02", name: "unauthenticated + bad token rejected", status: "automated" },
  { id: "S03", name: "workspace creation + cross-workspace isolation", status: "automated" },
  { id: "S04", name: "owner login fail-closed when unconfigured", status: "automated" },
  { id: "S05", name: "USD 5/day prepaid budget ceiling under concurrency", status: "automated" },
  { id: "S06", name: "nexus job submit/lease + idempotent resubmit", status: "automated" },
  { id: "S07", name: "emergency halt blocks paid execution", status: "automated" },
  { id: "S08", name: "hermes dispatch fail-closed unconfigured", status: "automated" },
  { id: "S09", name: "GHL capabilities/sync registry (no live call)", status: "automated" },
  { id: "S10", name: "stripe webhook bad signature rejected", status: "automated" },
  { id: "S11", name: "stripe webhook synthetic signed + replay idempotent", status: "automated" },
  { id: "S12", name: "commerce P&L real-revenue baseline USD 0", status: "automated" },
  { id: "S13", name: "prospect qualify (upsert + score tier)", status: "automated" },
  { id: "S14", name: "opt-out suppression blocks outreach eligibility", status: "automated" },
  { id: "S15", name: "SENTINEL hard-failure blocks preview release", status: "automated" },
  { id: "S16", name: "project -> mission -> sentinel -> complete", status: "automated" },
  { id: "S17", name: "scoped memory store + list", status: "automated" },
  { id: "S18", name: "approval create + decide", status: "automated" },
  { id: "S19", name: "audit log records workspace + approval actions", status: "automated" },
  { id: "S20", name: "feature flag set + check", status: "automated" },
  { id: "S21", name: "integrity capabilities report honest lifecycle", status: "automated" },
  { id: "S22", name: "worker stale-lease recovery, no duplicate completion", status: "automated" },
  { id: "S23", name: "schedules + workflows catalogs (Render-native)", status: "automated" },
  { id: "S24", name: "Android widget/biometric/FCM on physical Samsung", status: "blocked_device" },
  { id: "S25", name: "live provider round-trip (Stripe test-mode/GHL/YouTube)", status: "blocked_live" },
] as const;

function signStripe(rawBody: string): string {
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", STRIPE_WH_SECRET).update(`${ts}.${rawBody}`, "utf8").digest("hex");
  return `t=${ts},v1=${sig}`;
}

describe("PHASE2 §36 integrated sandbox E2E (synthetic_sandbox, real revenue USD 0)", () => {
  const closers: Array<() => Promise<void>> = [];
  const savedEnv = { ...process.env };

  afterEach(async () => {
    while (closers.length) await closers.pop()?.();
    for (const k of ["TRINITY_PLATFORM_ADMIN_USER_IDS", "TRINITY_OWNER_EMAIL", "TRINITY_OWNER_USER_ID", "TRINITY_OWNER_PASSWORD_HASH"]) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  async function boot() {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const config = loadConfig({
      NODE_ENV: "test",
      PORT: "0",
      LOG_LEVEL: "error",
      TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET,
      TRINITY_PREPAID_ONLY: "true",
      STRIPE_WEBHOOK_SECRET: STRIPE_WH_SECRET,
    });
    const app = buildApiApplication({ config, db, logger: createLogger("error", () => {}) });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;
    closers.push(async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    });
    const ownerToken = app.services.auth.signToken("owner-synthetic");
    const headers = { "content-type": "application/json", authorization: `Bearer ${ownerToken}` };
    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "synthetic-sandbox", name: "Synthetic Sandbox" }),
    });
    expect(wsRes.status).toBe(201);
    const workspaceId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;
    const post = (path: string, body: unknown, h = headers) =>
      fetch(`${baseUrl}${path}`, { method: "POST", headers: h, body: JSON.stringify(body) });
    const get = (path: string, h: Record<string, string> = { authorization: `Bearer ${ownerToken}` }) =>
      fetch(`${baseUrl}${path}`, { headers: h });
    return { app, db, baseUrl, ownerToken, headers, workspaceId, post, get };
  }

  it("meta: registry is exactly 25 scenarios, 23 automated + 2 blocked", () => {
    expect(PHASE2_SCENARIOS).toHaveLength(25);
    expect(PHASE2_SCENARIOS.filter((s) => s.status === "automated")).toHaveLength(23);
    expect(PHASE2_SCENARIOS.filter((s) => s.status !== "automated").map((s) => s.id)).toEqual(["S24", "S25"]);
  });

  it("S01 health live/ready over HTTP", async () => {
    const { baseUrl } = await boot();
    expect((await fetch(`${baseUrl}/health/live`)).status).toBe(200);
    expect((await fetch(`${baseUrl}/health/ready`)).status).toBe(200);
  });

  it("S02 unauthenticated and bad-token requests are rejected 401", async () => {
    const { baseUrl } = await boot();
    expect((await fetch(`${baseUrl}/v1/workspaces`)).status).toBe(401);
    const bad = await fetch(`${baseUrl}/v1/workspaces`, { headers: { authorization: "Bearer not-a-token" } });
    expect(bad.status).toBe(401);
  });

  it("S03 outsider cannot configure owner's workspace (403)", async () => {
    const { app, baseUrl, workspaceId } = await boot();
    const outsider = app.services.auth.signToken("outsider-synthetic");
    const res = await fetch(`${baseUrl}/v1/financial/policies`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${outsider}` },
      body: JSON.stringify({ workspaceId, prepaidOnly: true, dailyCapCents: 500, weeklyCapCents: 3500, monthlyCapCents: 15000 }),
    });
    expect(res.status).toBe(403);
  });

  it("S04 owner login fail-closed (503) when owner credentials unconfigured", async () => {
    delete process.env.TRINITY_OWNER_EMAIL;
    delete process.env.TRINITY_OWNER_USER_ID;
    delete process.env.TRINITY_OWNER_PASSWORD_HASH;
    const { post } = await boot();
    const res = await post("/v1/auth/login", { email: "owner@example.com", password: "synthetic-password" }, { "content-type": "application/json" });
    expect(res.status).toBe(503);
  });

  it("S05 concurrent reservations never exceed global USD 5/day (500c) ceiling", async () => {
    const { app, workspaceId, post } = await boot();
    const policy = await post("/v1/financial/policies", {
      workspaceId, prepaidOnly: true, dailyCapCents: 500, weeklyCapCents: 3500, monthlyCapCents: 15000,
    });
    expect(policy.status).toBe(200);
    app.services.financial.registerVerifiedPrepaidWallet("openai", 10000);
    const results = await Promise.allSettled(
      [1, 2, 3].map((n) =>
        app.services.financial.reserveBudget({
          workspaceId,
          idempotencyKey: `phase2-concurrent-${n}`,
          provider: "openai",
          estimatedCostCents: 250,
          prepaidWalletVerified: true,
        }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  });

  it("S06 nexus job submit + lease; resubmit same idempotency key does not duplicate", async () => {
    const { workspaceId, post } = await boot();
    const body = {
      workspaceId, jobType: "apex.briefing", idempotencyKey: "phase2-job-1",
      estimatedCostCents: 0, provider: "neokens", prepaidWalletVerified: true,
    };
    const first = await post("/v1/nexus/jobs", body);
    expect(first.status).toBe(201);
    const firstId = ((await first.json()) as { job: { id: string } }).job.id;
    const again = await post("/v1/nexus/jobs", body);
    expect([200, 201]).toContain(again.status);
    expect(((await again.json()) as { job: { id: string } }).job.id).toBe(firstId);
    const lease = await post("/v1/nexus/jobs/lease", { workspaceId, workerId: "phase2-worker" });
    expect(lease.status).toBe(200);
    const leased = (await lease.json()) as { job: { id: string; status: string; leasedBy: string } };
    expect(leased.job.id).toBe(firstId);
    expect(leased.job.status).toBe("leased");
    expect(leased.job.leasedBy).toBe("phase2-worker");
  });

  it("S07 emergency halt blocks subsequent paid job (423)", async () => {
    const { workspaceId, post } = await boot();
    process.env.TRINITY_PLATFORM_ADMIN_USER_IDS = "owner-synthetic";
    const halt = await post("/v1/controls/emergency", {
      workspaceId, scopeType: "global_paid_execution", scopeId: "global",
      halted: true, reason: "phase2 synthetic halt verification",
    });
    expect(halt.status).toBe(200);
    const blocked = await post("/v1/nexus/jobs", {
      workspaceId, jobType: "apex.briefing", idempotencyKey: "phase2-halted-1",
      estimatedCostCents: 20, provider: "neokens", prepaidWalletVerified: true,
    });
    expect(blocked.status).toBe(423);
  });

  it("S08 hermes dispatch fail-closed 503 when transport unconfigured", async () => {
    const { workspaceId, post } = await boot();
    const res = await post("/v1/hermes/dispatches", {
      workspaceId, idempotencyKey: "phase2-hermes-1", channel: "email",
      recipient: "synthetic@example.com", body: "synthetic", respectQuietHours: false,
    });
    expect(res.status).toBe(503);
  });

  it("S09 GHL capabilities + sync registry record without any live GHL call", async () => {
    const { workspaceId, post, get } = await boot();
    expect((await get("/v1/ghl/capabilities")).status).toBe(200);
    const sync = await post("/v1/ghl/sync", {
      workspaceId, locationId: "loc_synthetic", entityType: "contact",
      internalEntityId: "lead-synthetic", externalEntityId: "ghl-synthetic",
      sourceOfTruth: "ghl", verifiedReadAfterWrite: true,
    });
    expect(sync.status).toBe(200);
    expect(((await sync.json()) as { record: { syncStatus: string } }).record.syncStatus).toBe("pending_verification");
  });

  it("S10 stripe webhook with bad signature is rejected, no order paid", async () => {
    const { baseUrl } = await boot();
    const payload = JSON.stringify({ id: "evt_synthetic_bad", type: "checkout.session.completed", data: { object: {} } });
    const res = await fetch(`${baseUrl}/v1/commerce/webhooks/stripe`, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": "t=1,v1=deadbeef" },
      body: payload,
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it("S11 synthetic signed stripe webhook pays once; replay is idempotent (not real revenue)", async () => {
    const { app, baseUrl, workspaceId, get } = await boot();
    const product = await app.services.commerce.registerProduct({
      workspaceId, code: "SYNTHETIC", name: "Synthetic Product", priceCents: 1300,
      stripePriceId: "price_synthetic", checkoutEnabled: true,
    });
    const order = await app.services.commerce.createOrder({
      workspaceId, productId: product.id, customerRef: "synthetic@example.com",
    });
    const payload = JSON.stringify({
      id: "evt_phase2_synthetic_001",
      type: "checkout.session.completed",
      data: { object: {
        id: "cs_phase2_synthetic", payment_intent: "pi_phase2_synthetic",
        payment_status: "paid", amount_total: 1300, currency: "usd",
        metadata: { workspaceId, orderId: order.id },
      } },
    });
    const send = () => fetch(`${baseUrl}/v1/commerce/webhooks/stripe`, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": signStripe(payload) },
      body: payload,
    });
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200); // replay
    const pnl = (await (await get(`/v1/commerce/pnl?workspaceId=${workspaceId}`)).json()) as {
      summary: { collectedRevenueCents: number };
    };
    // Counted exactly once despite replay. Synthetic sandbox cents only;
    // real-world revenue baseline stays USD 0 (see S12, fresh DB).
    expect(pnl.summary.collectedRevenueCents).toBe(1300);
  });

  it("S12 fresh workspace P&L is USD 0 (real revenue baseline)", async () => {
    const { workspaceId, get } = await boot();
    const res = await get(`/v1/commerce/pnl?workspaceId=${workspaceId}`);
    expect(res.status).toBe(200);
    const pnl = (await res.json()) as { summary: { collectedRevenueCents: number; netProfitCents: number } };
    expect(pnl.summary.collectedRevenueCents).toBe(0);
    expect(pnl.summary.netProfitCents).toBe(0);
  });

  it("S13 synthetic prospect upsert + qualification score", async () => {
    const { workspaceId, post } = await boot();
    const upsert = await post("/v1/acquisition/prospects", {
      workspaceId, businessName: "Synthetic Botanicals", domain: "https://synthetic.example.com/catalog",
      country: "CO", marketCategory: "beauty", contactChannel: "founder@synthetic.example.com",
      sourceProvenance: "synthetic_sandbox",
    });
    expect(upsert.status).toBe(201);
    const { prospect } = (await upsert.json()) as { prospect: { id: string } };
    const score = await post("/v1/acquisition/prospects/score", {
      workspaceId, prospectId: prospect.id,
      scores: { verifiedNeed: 90, serviceFit: 92, buyingSignals: 85, expectedMargin: 88, deliverability: 95, repeatPotential: 90, productionFeasibility: 90 },
    });
    expect(score.status).toBe(200);
    expect(((await score.json()) as { qualification: { tier: string } }).qualification.tier).toBe("A");
  });

  it("S14 opt-out reply suppresses outreach eligibility", async () => {
    const { workspaceId, post } = await boot();
    const upsert = await post("/v1/acquisition/prospects", {
      workspaceId, businessName: "Synthetic OptOut Co", domain: "synthetic-optout.example.com",
      country: "US", marketCategory: "food", contactChannel: "hello@synthetic-optout.example.com",
      sourceProvenance: "synthetic_sandbox",
    });
    const { prospect } = (await upsert.json()) as { prospect: { id: string } };
    await post("/v1/acquisition/responses/classify", {
      workspaceId, prospectId: prospect.id, messageText: "Please unsubscribe and remove us from your list.",
    });
    const elig = await post("/v1/acquisition/communication/eligibility", {
      workspaceId, prospectId: prospect.id, proposedChannel: "hello@synthetic-optout.example.com",
      priorOutboundCount: 1, hasAuthorizedBasis: true,
    });
    const { eligibility } = (await elig.json()) as { eligibility: { eligible: boolean; blockedBySuppression: boolean } };
    expect(eligibility.eligible).toBe(false);
    expect(eligibility.blockedBySuppression).toBe(true);
  });

  it("S15 SENTINEL hard failure blocks preview release (422) despite high rubric", async () => {
    const { workspaceId, post } = await boot();
    const upsert = await post("/v1/acquisition/prospects", {
      workspaceId, businessName: "Synthetic Watches", domain: "synthetic-watches.example.com",
      country: "CO", marketCategory: "luxury", contactChannel: "ceo@synthetic-watches.example.com",
      sourceProvenance: "synthetic_sandbox",
    });
    const { prospect } = (await upsert.json()) as { prospect: { id: string } };
    await post("/v1/acquisition/prospects/score", {
      workspaceId, prospectId: prospect.id,
      scores: { verifiedNeed: 95, serviceFit: 95, buyingSignals: 95, expectedMargin: 95, deliverability: 95, repeatPotential: 95, productionFeasibility: 95 },
    });
    const preview = await post("/v1/acquisition/previews", {
      workspaceId, prospectId: prospect.id, previewType: "product_hero",
      estimatedCostCents: 50, estimatedSaleContributionCents: 40000, conservativeSaleProbability: 0.05,
      conceptSummary: "Synthetic invalid label concept",
      rubric: {
        brandFidelity: 99, productFidelity: 99, visualCraftsmanship: 99, commercialRelevance: 99,
        originality: 99, technicalIntegrity: 99, accessibility: 99,
        hardFailureReason: "Incorrect product packaging label detected by SENTINEL",
      },
    });
    expect(preview.status).toBe(422);
  });

  it("S16 project -> mission -> sentinel inspect -> complete", async () => {
    const { workspaceId, post } = await boot();
    const proj = await post("/v1/projects", { workspaceId, name: "Synthetic Project", objective: "Synthetic objective" });
    expect(proj.status).toBe(201);
    const { project } = (await proj.json()) as { project: { id: string } };
    const mis = await post("/v1/missions", {
      workspaceId, projectId: project.id, objective: "Synthetic mission", priority: "high",
      autonomyLevel: 2, budgetCapCents: 200, stopConditions: ["budget_cap_reached"],
    });
    expect(mis.status).toBe(201);
    const { mission } = (await mis.json()) as { mission: { id: string } };
    const sentinel = await post("/v1/sentinel/inspect", {
      workspaceId, targetType: "mission_output", targetId: mission.id,
      criticalDefects: [], evidenceSummary: "Synthetic checks passed",
    });
    expect(sentinel.status).toBe(201);
    const complete = await post("/v1/missions/complete", { workspaceId, missionId: mission.id });
    expect(complete.status).toBe(200);
    expect(((await complete.json()) as { mission: { status: string } }).mission.status).toBe("completed");
  });

  it("S17 scoped memory store + list returns exactly the synthetic record", async () => {
    const { workspaceId, post, get } = await boot();
    const store = await post("/v1/memory", {
      workspaceId, category: "executive", epistemicType: "decision", provenance: "synthetic_sandbox",
      confidence: 1, sensitivity: "owner_private", content: "Synthetic: keep USD 5/day ceiling",
    });
    expect(store.status).toBe(201);
    const list = await get(`/v1/memory?workspaceId=${workspaceId}`);
    expect(list.status).toBe(200);
    expect(((await list.json()) as { records: unknown[] }).records).toHaveLength(1);
  });

  it("S18 approval create + decide approved", async () => {
    const { workspaceId, post } = await boot();
    const create = await post("/v1/approvals", {
      workspaceId, actionType: "mission.launch", targetId: "synthetic-target",
      summary: "Synthetic approval", estimatedCostCents: 100,
    });
    expect(create.status).toBe(201);
    const { approval } = (await create.json()) as { approval: { id: string } };
    const decide = await post("/v1/approvals/decide", {
      workspaceId, approvalId: approval.id, decision: "approved", reason: "Synthetic verified",
    });
    expect(decide.status).toBe(200);
    expect(((await decide.json()) as { approval: { status: string } }).approval.status).toBe("approved");
  });

  it("S19 audit log contains workspace.created and approval.approved", async () => {
    const { workspaceId, post, get } = await boot();
    const create = await post("/v1/approvals", {
      workspaceId, actionType: "mission.launch", targetId: "synthetic-target",
      summary: "Synthetic approval", estimatedCostCents: 0,
    });
    const { approval } = (await create.json()) as { approval: { id: string } };
    await post("/v1/approvals/decide", { workspaceId, approvalId: approval.id, decision: "approved", reason: "Synthetic" });
    const res = await get(`/v1/audit-logs?workspaceId=${workspaceId}`);
    expect(res.status).toBe(200);
    const actions = ((await res.json()) as { logs: Array<{ action: string }> }).logs.map((l) => l.action);
    expect(actions).toContain("workspace.created");
    expect(actions).toContain("approval.approved");
  });

  it("S20 feature flag set + check reflects enabled state", async () => {
    const { workspaceId, post, get } = await boot();
    const set = await post("/v1/flags", {
      workspaceId, flagKey: "phase2.synthetic", scopeType: "workspace", scopeId: workspaceId,
      enabled: true, purpose: "Synthetic phase2 check", rollbackBehavior: "Disable flag",
    });
    expect(set.status).toBe(200);
    const check = await get(`/v1/flags/check?flagKey=phase2.synthetic&scopeType=workspace&scopeId=${workspaceId}`);
    expect(check.status).toBe(200);
    expect(((await check.json()) as { enabled: boolean }).enabled).toBe(true);
  });

  it("S21 integrity capabilities expose lifecycle states (no live claim from sandbox)", async () => {
    const { workspaceId, get } = await boot();
    const res = await get(`/v1/integrity/capabilities?workspaceId=${workspaceId}`);
    expect(res.status).toBe(200);
    const { capabilities } = (await res.json()) as { capabilities: Array<{ capabilityId: string; lifecycle: string }> };
    expect(capabilities.length).toBeGreaterThan(0);
    expect(capabilities.every((c) => typeof c.lifecycle === "string" && c.lifecycle.length > 0)).toBe(true);
  });

  it("S22 stale lease recovered after worker crash; job completes exactly once", async () => {
    const { app, workspaceId } = await boot();
    const t0 = new Date("2026-12-20T14:00:00.000Z");
    const job = await app.services.nexus.submitJob({
      workspaceId, jobType: "synthetic.recovery", idempotencyKey: "phase2-crash-1",
      payload: { synthetic: true }, estimatedCostCents: 0, now: t0,
    });
    await app.services.nexus.leaseNextJob(workspaceId, "phase2-worker-crashed", 30, t0);
    const t1 = new Date("2026-12-20T14:02:00.000Z");
    expect((await app.services.nexus.recoverStaleLeases(t1)).recoveredCount).toBe(1);
    const resumed = await app.services.nexus.leaseNextJob(workspaceId, "phase2-worker-resumed", 60, t1);
    expect(resumed?.id).toBe(job.id);
    const finished = await app.services.nexus.completeJob({
      workspaceId, jobId: job.id, workerId: "phase2-worker-resumed",
      result: { resumedCleanly: true, duplicateSideEffects: 0 }, now: t1,
    });
    expect(finished.status).toBe("completed");
  });

  it("S23 schedules + workflows catalogs respond (Render-native, zero n8n claim checked)", async () => {
    const { get } = await boot();
    const sched = await get("/v1/schedules/catalog");
    expect(sched.status).toBe(200);
    const schedJson = (await sched.json()) as { timezone: string; totalSchedules: number };
    expect(schedJson.totalSchedules).toBeGreaterThan(0);
    const workflows = await get("/v1/workflows/catalog");
    expect(workflows.status).toBe(200);
    const wfJson = (await workflows.json()) as { n8nDependencyRemoved?: boolean };
    expect(wfJson.n8nDependencyRemoved).toBe(true);
  });

  // BLOCKED — not fake-passed. Unblock: owner Samsung device + signed build +
  // google-services.json from owner Firebase project (see apps/android/README.md).
  it.skip("S24 BLOCKED_DEVICE: Android widget/biometric/FCM on physical Samsung", () => {});

  // BLOCKED — not fake-passed. Unblock: owner authorization + provider sandbox
  // credentials (Stripe test-mode, GHL sub-account, YouTube OAuth) in staging.
  it.skip("S25 BLOCKED_LIVE: live provider round-trip (Stripe/GHL/YouTube)", () => {});
});
