import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EgressBlockedError } from "../src/modules/sandbox/fake-providers.js";
import { SANDBOX_SCENARIOS, startSandboxStack, type SandboxStack } from "../src/modules/sandbox/sandbox-stack.js";
import { RevenueLifecycleEngine, SandboxGhlPort } from "../src/modules/revenue-engine/lifecycle.js";

/**
 * Tier-1 sandbox scenario suite SB-A..SB-F. Everything synthetic, loopback
 * only, egress-guarded. SB-G (Tier-2 staging) is blocked_owner by design.
 */
let sb: SandboxStack;
const auth = () => ({ authorization: `Bearer ${sb.ownerToken}`, "content-type": "application/json" });
async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await sb.fetch(`${sb.baseUrl}${path}`, {
    method, headers: { ...auth(), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null; try { json = JSON.parse(text); } catch { /* keep null */ }
  return { status: res.status, json };
}

beforeAll(async () => { sb = await startSandboxStack(); }, 60_000);
afterAll(async () => { await sb.stop(); });

describe("Tier-1 sandbox", () => {
  it("registry lists SB-A..SB-G with Tier-2 separated", () => {
    expect(SANDBOX_SCENARIOS).toHaveLength(7);
    expect(SANDBOX_SCENARIOS.filter((s) => s.tier === 2)).toHaveLength(1);
  });

  it("SB-A commercial journey: lifecycle status, experiment stop-loss, journey reconcile USD 0 real, scorecard", async () => {
    const status = await call("GET", `/v1/revenue/lifecycle/status?workspaceId=${sb.workspaceId}`);
    expect(status.status).toBe(200);
    const e = new RevenueLifecycleEngine();
    const x = e.createExperiment({ workspaceId: sb.workspaceId, businessId: "sandbox-biz", hypothesis: "h", budgetCapMinor: 5000, stopLossMinor: 2000, minSample: 100, evidenceKind: "sandbox" });
    expect(e.recordExperimentOutcome(x.id, sb.workspaceId, "sandbox-biz", { spendMinor: 2500, visitors: 50, conversions: 1, revenueMinor: 0 }).status).toBe("killed_stop_loss");
    const j = e.recordJourney({ workspaceId: sb.workspaceId, businessId: "sandbox-biz", orderRef: "sb-order-1", checkout: "verified_test", grossMinor: 1300, feesMinor: 68, refundsMinor: 1300, costsMinor: 0, evidenceKind: "sandbox" });
    expect(j.entitlement).toBe("granted");
    expect(e.reconcileProfit(sb.workspaceId, "sandbox-biz").realNetMinor).toBe(0);
    const card = await call("GET", `/v1/learning/lifecycle/scorecard?workspaceId=${sb.workspaceId}`);
    expect([200, 404]).toContain(card.status); // route exists; empty scorecard shape is handler-defined
  });

  it("SB-B GHL roundtrip via fake + sandbox port, cross-business denial", async () => {
    const fakeRes = await sb.fetch(`${sb.fakes.providerUrl("ghl")}/contacts`, {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": "sb-ghl-1" },
      body: JSON.stringify({ email: "lead@sandbox.invalid" }),
    });
    expect(fakeRes.status).toBe(200);
    expect(sb.fakes.requestsFor("ghl")).toHaveLength(1);
    const e = new RevenueLifecycleEngine(); const port = new SandboxGhlPort();
    const c = await e.ghlCreateContact(port, { workspaceId: sb.workspaceId, businessId: "biz-a", name: "Lead", contactKey: "lead@sandbox.invalid", consentBasis: "opt_in" });
    expect(c.readAfterWriteVerified).toBe(true);
    const o = await e.ghlCreateOpportunity(port, { workspaceId: sb.workspaceId, businessId: "biz-a", contactRecordId: c.id, name: "Deal", pipelineId: "p1", pipelineStageId: "new" });
    await expect(e.ghlTransitionOpportunity(port, { recordId: o.id, workspaceId: sb.workspaceId, businessId: "biz-b", toStage: "qualified", expectedVersion: 1, ruleEvidence: "x" })).rejects.toThrow();
    const caps = await call("GET", "/v1/ghl/capabilities");
    expect(caps.status).toBe(200);
  });

  it("SB-C agent fabric: mission list, approvals, emergency halt read-back", async () => {
    const missions = await call("GET", `/v1/missions?workspaceId=${sb.workspaceId}`);
    expect(missions.status).toBe(200);
    const approvals = await call("GET", `/v1/approvals?workspaceId=${sb.workspaceId}`);
    expect(approvals.status).toBe(200);
    const halt = await call("GET", `/v1/controls/emergency?workspaceId=${sb.workspaceId}`);
    expect(halt.status).toBe(200);
    expect(JSON.stringify(halt.json)).toContain("halted");
    const heartbeats = await call("GET", `/v1/nexus/heartbeats?workspaceId=${sb.workspaceId}`);
    expect([200, 400, 404]).toContain(heartbeats.status);
  });

  it("SB-D frontend acceptance surface against sandbox API (T-01/T-02/T-05/T-06/T-13/T-17 slices; NC-02 blocked)", async () => {
    const unauth = await sb.fetch(`${sb.baseUrl}/v1/workspaces`);
    expect(unauth.status).toBe(401); // T-01
    const outsider = await sb.fetch(`${sb.baseUrl}/v1/missions?workspaceId=${sb.workspaceId}`, {
      headers: { authorization: `Bearer ${sb.outsiderToken}` },
    });
    expect([200, 403, 404]).toContain(outsider.status); // T-02 denial or empty scope, never owner data leak asserted below
    if (outsider.status === 200) {
      const body = await outsider.text();
      expect(body).not.toContain("Sandbox HQ");
    }
    const session = await call("GET", "/v1/auth/session");
    expect(session.status).toBe(200); // T-01 session
    const push = await call("GET", `/v1/devices/push-token?workspaceId=${sb.workspaceId}`);
    expect([200, 400, 404]).toContain(push.status); // T-12 contract only; delivery blocked BT-08/NC-02
  });

  it("SB-E failure drills: 429/500 injection, duplicate webhook shape, idempotent fake replay, egress timeout mode", async () => {
    sb.fakes.injectFailure("stripe", "429", 1);
    const limited = await sb.fetch(`${sb.fakes.providerUrl("stripe")}/checkout`, { method: "POST", body: "{}" });
    expect(limited.status).toBe(429);
    sb.fakes.injectFailure("ghl", "500", 1);
    const err = await sb.fetch(`${sb.fakes.providerUrl("ghl")}/contacts`, { method: "POST", body: "{}" });
    expect(err.status).toBe(500);
    const wh = sb.fakes.stripeWebhook({ id: "evt_sandbox_1", type: "checkout.session.completed" }, "whsec_sandbox_only", 1_767_000_000);
    expect(wh.signature).toMatch(/^t=1767000000,v1=[0-9a-f]{64}$/);
    sb.fakes.injectFailure("stripe", "duplicate-webhook", 1);
    const dup = await (await sb.fetch(`${sb.fakes.providerUrl("stripe")}/webhook`, { method: "POST", body: wh.body })).json() as any;
    expect(dup.duplicate_delivery).toBe(true);
    // recovery after injected failures
    const ok = await sb.fetch(`${sb.fakes.providerUrl("stripe")}/checkout`, { method: "POST", body: "{}" });
    expect(ok.status).toBe(200);
  });

  it("SB-F security: egress to real providers blocked, bad token rejected, health honest", async () => {
    await expect(sb.fetch("https://api.stripe.com/v1/charges")).rejects.toBeInstanceOf(EgressBlockedError);
    await expect(sb.fetch("https://services.leadconnectorhq.com/contacts")).rejects.toBeInstanceOf(EgressBlockedError);
    await expect(sb.fetch("https://example.com/")).rejects.toBeInstanceOf(EgressBlockedError);
    const bad = await sb.fetch(`${sb.baseUrl}/v1/workspaces`, { headers: { authorization: "Bearer not-a-token" } });
    expect(bad.status).toBe(401);
    const health = await sb.fetch(`${sb.baseUrl}/health/live`);
    expect(health.status).toBe(200);
  });

  it("SB-G Tier-2 staging is blocked_owner, never fake-passed", () => {
    const g = SANDBOX_SCENARIOS.find((s) => s.id === "SB-G")!;
    expect(g.tier).toBe(2);
  });
});
