import { describe, expect, it } from "vitest";
import { MissionQueue } from "../src/modules/agent-fabric/agent-fabric.js";
import {
  CAPABILITY_CARDS, CapabilityCardRegistry, validateCard,
} from "../src/modules/capability-brain/cards.js";
import {
  CapabilityPlanner, PlanRefusedError, executePlanSandbox, DAILY_SPEND_CAP_CENTS,
} from "../src/modules/capability-brain/planner.js";
import { GOLDEN_TASKS, runGoldenTaskEval } from "../src/modules/capability-brain/eval-harness.js";
import {
  CommissioningRegistry, MockRoundtripTransport,
} from "../src/modules/capability-brain/commissioning.js";

/** Layer 13 capability brain: cards, planner, eval, commissioning. Sandbox only. */

describe("capability cards registry", () => {
  it("registers all required providers with complete card fields", () => {
    const registry = new CapabilityCardRegistry();
    const ids = registry.list().map((c) => c.id);
    for (const id of ["apify.research", "ltx.promo_video", "ghl.crm", "stripe.checkout",
      "marketplace.etsy", "marketplace.gumroad", "marketplace.shopify",
      "omniroute.qwen4", "youtube.publish", "telegram.notify"]) {
      expect(ids).toContain(id);
    }
    for (const c of CAPABILITY_CARDS) {
      expect(c.purpose.length).toBeGreaterThan(0);
      expect(c.triggersUse.length).toBeGreaterThan(0);
      expect(c.triggersNotUse.length).toBeGreaterThan(0);
      expect(c.successEvidence.length).toBeGreaterThan(0);
      expect(c.fallbackChain.length).toBeGreaterThan(0);
      expect(c.verificationState).not.toBe("live_verified");
    }
    expect(registry.get("omniroute.qwen4").purpose).toContain("Qwen/Qwen4-35B-A3B");
  });

  it("rejects fake live_verified without a verification date", () => {
    const bad = { ...CAPABILITY_CARDS[0]!, verificationState: "live_verified" as const, verificationDate: null };
    expect(() => validateCard(bad)).toThrow(/live_verified requires/);
  });

  it("capability is not known until eval AND commissioning pass", () => {
    const registry = new CapabilityCardRegistry();
    expect(registry.isKnown("ghl.crm")).toBe(false);
    registry.recordEvalResult("ghl.crm", true);
    expect(registry.isKnown("ghl.crm")).toBe(false);
    registry.recordCommissioningResult("ghl.crm", true);
    expect(registry.isKnown("ghl.crm")).toBe(true);
  });
});

describe("tool-selection planner (APEX)", () => {
  const planner = () => new CapabilityPlanner(new CapabilityCardRegistry());

  it("plans approved research within the USD 5/day cap", () => {
    const plan = planner().plan({
      planId: "p1", goal: "research niche", businessId: "biz-a",
      steps: [{ capabilityId: "apify.research", actionKind: "research", approvalRef: "owner-ok" }],
    });
    expect(plan.totalEstimatedCostCents).toBe(50);
    expect(plan.dailyCapCents).toBe(DAILY_SPEND_CAP_CENTS);
    expect(plan.state).toBe("planned_sandbox");
  });

  it("unknown price blocks (LTX, Qwen4)", () => {
    for (const id of ["ltx.promo_video", "omniroute.qwen4"]) {
      const kind = id === "ltx.promo_video" ? "generate_media" : "reasoning";
      try {
        planner().plan({ planId: "p", goal: "g", businessId: "b",
          steps: [{ capabilityId: id, actionKind: kind as never, approvalRef: "owner-ok" }] });
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(PlanRefusedError);
        expect((err as PlanRefusedError).reason).toBe("unknown_price");
      }
    }
  });

  it("refuses unapproved spend/publish/outbound", () => {
    expect(() => planner().plan({ planId: "p", goal: "g", businessId: "b",
      steps: [{ capabilityId: "youtube.publish", actionKind: "publish" }] }))
      .toThrowError(expect.objectContaining({ reason: "approval_required" }));
    expect(() => planner().plan({ planId: "p", goal: "g", businessId: "b",
      steps: [{ capabilityId: "telegram.notify", actionKind: "outbound", contactRef: "a@b.test", consentGranted: true }] }))
      .toThrowError(expect.objectContaining({ reason: "outbound_unapproved" }));
    expect(() => planner().plan({ planId: "p", goal: "g", businessId: "b",
      steps: [{ capabilityId: "apify.research", actionKind: "research" }] }))
      .toThrowError(expect.objectContaining({ reason: "approval_required" }));
  });

  it("refuses no-consent and suppressed contacts before anything else", () => {
    expect(() => planner().plan({ planId: "p", goal: "g", businessId: "b",
      steps: [{ capabilityId: "ghl.crm", actionKind: "crm_prepare", contactRef: "a@b.test", consentGranted: null, approvalRef: "ok" }] }))
      .toThrowError(expect.objectContaining({ reason: "no_consent" }));
    expect(() => planner().plan({ planId: "p", goal: "g", businessId: "b",
      steps: [{ capabilityId: "ghl.crm", actionKind: "crm_prepare", contactRef: "a@b.test", consentGranted: true, suppressed: true, approvalRef: "ok" }] }))
      .toThrowError(expect.objectContaining({ reason: "suppressed_contact" }));
  });

  it("enforces USD 5/day cap including already-spent", () => {
    const p = new CapabilityPlanner(new CapabilityCardRegistry(), { spentTodayCents: 480 });
    expect(() => p.plan({ planId: "p", goal: "g", businessId: "b",
      steps: [{ capabilityId: "apify.research", actionKind: "research", approvalRef: "ok" }] }))
      .toThrowError(expect.objectContaining({ reason: "daily_cap_exceeded" }));
    expect(() => p.recordSpend(21)).toThrowError(expect.objectContaining({ reason: "daily_cap_exceeded" }));
    p.recordSpend(20);
    expect(p.spentToday()).toBe(500);
  });

  it("refuses actions the card does not offer", () => {
    expect(() => planner().plan({ planId: "p", goal: "g", businessId: "b",
      steps: [{ capabilityId: "ghl.crm", actionKind: "publish", approvalRef: "ok" }] }))
      .toThrowError(expect.objectContaining({ reason: "action_not_on_card" }));
  });
});

describe("NEXUS execution + SENTINEL verification", () => {
  it("executes on fabric MissionQueue and verifies readback evidence", async () => {
    const registry = new CapabilityCardRegistry();
    const plan = new CapabilityPlanner(registry).plan({
      planId: "exec1", goal: "research then crm", businessId: "biz-a",
      steps: [
        { capabilityId: "apify.research", actionKind: "research", approvalRef: "ok" },
        { capabilityId: "ghl.crm", actionKind: "crm_prepare", approvalRef: "ok" },
      ],
    });
    const queue = new MissionQueue();
    const report = await executePlanSandbox({
      plan, queue, authorizationRef: "owner-layer13",
      executor: async (step) => ({
        stepIndex: step.index, capabilityId: step.capabilityId,
        evidenceRefs: step.evidenceRequired.map((e) => `readback:${e}`),
        costCents: step.estimatedCostCents,
      }),
    });
    expect(report.state).toBe("sandbox_verified");
    expect(report.liveCallsMade).toBe(false);
    expect(queue.get(report.missionId).status).toBe("completed");
  });

  it("SENTINEL blocks success without readback evidence", async () => {
    const registry = new CapabilityCardRegistry();
    const plan = new CapabilityPlanner(registry).plan({
      planId: "exec2", goal: "research", businessId: "biz-a",
      steps: [{ capabilityId: "apify.research", actionKind: "research", approvalRef: "ok" }],
    });
    const queue = new MissionQueue();
    const report = await executePlanSandbox({
      plan, queue, authorizationRef: "owner-layer13",
      executor: async (step) => ({ stepIndex: step.index, capabilityId: step.capabilityId, evidenceRefs: [], costCents: 0 }),
    });
    expect(report.state).toBe("blocked_sentinel");
    expect(queue.get(report.missionId).status).toBe("blocked_owner_gate");
  });

  it("SENTINEL blocks when kill switch engaged", async () => {
    const registry = new CapabilityCardRegistry();
    const plan = new CapabilityPlanner(registry).plan({
      planId: "exec3", goal: "research", businessId: "biz-a",
      steps: [{ capabilityId: "apify.research", actionKind: "research", approvalRef: "ok" }],
    });
    const report = await executePlanSandbox({
      plan, queue: new MissionQueue(), authorizationRef: "owner-layer13", killSwitchEngaged: true,
      executor: async (step) => ({
        stepIndex: step.index, capabilityId: step.capabilityId,
        evidenceRefs: step.evidenceRequired.map((e) => `readback:${e}`), costCents: 0,
      }),
    });
    expect(report.state).toBe("blocked_sentinel");
    expect(report.sentinelReasons.join(" ")).toMatch(/kill switch/);
  });
});

describe("golden-task eval harness (shadow)", () => {
  it("all golden tasks pass and record eval results", async () => {
    const registry = new CapabilityCardRegistry();
    const report = await runGoldenTaskEval(registry);
    expect(report.mode).toBe("shadow_sandbox");
    expect(report.results).toHaveLength(GOLDEN_TASKS.length);
    expect(report.failed).toBe(0);
    expect(report.liveCallsMade).toBe(false);
    expect(registry.isKnown("apify.research")).toBe(false); // commissioning still pending
  });
});

describe("provider commissioning", () => {
  it("honest initial states; credential presence by name only", () => {
    const reg = new CommissioningRegistry(new CapabilityCardRegistry(), {});
    expect(reg.get("apify.research").state).toBe("not_configured");
    expect(reg.get("ghl.crm").state).toBe("sandbox_verified");
    expect(reg.get("ghl.crm").credentialsPresent).toBe(false);
    expect(reg.list().every((r) => r.credentialNames.every((n) => /^[A-Z0-9_]+$/.test(n)))).toBe(true); // names only
    expect(reg.list().every((r) => r.state !== "live_verified")).toBe(true);
  });

  it("live blocked without credentials+approval; transport untouched", async () => {
    const reg = new CommissioningRegistry(new CapabilityCardRegistry(), {});
    const transport = new MockRoundtripTransport();
    const out = await reg.commission({ capabilityId: "apify.research", mode: "live", ownerApproved: true, transport });
    expect(out.roundtripStatus).toBe("blocked_owner");
    expect(transport.calls).toHaveLength(0);
    expect(out.state).toBe("not_configured");
  });

  it("sandbox commissioning verifies via mock roundtrip", async () => {
    const reg = new CommissioningRegistry(new CapabilityCardRegistry(), {});
    const transport = new MockRoundtripTransport();
    const out = await reg.commission({ capabilityId: "apify.research", mode: "sandbox", ownerApproved: false, transport });
    expect(out.roundtripStatus).toBe("sandbox_verified");
    expect(out.state).toBe("sandbox_verified");
    expect(out.retries).toBe(0);
  });

  it("ambiguous POST: reconciliation_required, zero retries", async () => {
    const reg = new CommissioningRegistry(new CapabilityCardRegistry(), {});
    const transport = new MockRoundtripTransport({ failAtStep: "allowlisted_actor_run" });
    const out = await reg.commission({ capabilityId: "apify.research", mode: "sandbox", ownerApproved: false, transport });
    expect(out.roundtripStatus).toBe("reconciliation_required");
    expect(out.retries).toBe(0);
    expect(transport.calls).toHaveLength(1);
    expect(out.state).toBe("not_configured");
  });

  it("kill switch blocks commissioning; fake live claim rejected", async () => {
    const reg = new CommissioningRegistry(new CapabilityCardRegistry(), {});
    reg.setKillSwitch("ghl.crm", true);
    const transport = new MockRoundtripTransport();
    const out = await reg.commission({ capabilityId: "ghl.crm", mode: "sandbox", ownerApproved: true, transport });
    expect(out.roundtripStatus).toBe("blocked_kill_switch");
    expect(transport.calls).toHaveLength(0);
    expect(() => reg.claimState("ghl.crm", "live_verified")).toThrow(/earned only by roundtrip/);
  });
});
