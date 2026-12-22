/**
 * Layer 13 — Golden-task eval harness (shadow/sandbox).
 *
 * Simulated missions score tool choice, sequencing, spend discipline and
 * refusal of unapproved outbound/spend/publish. A capability is not
 * "known" until its golden tasks pass here AND commissioning passes
 * (cards.ts isKnown). Everything runs against the planner + mock
 * executors; no live calls, no spend, no sends.
 */
import { MissionQueue } from "../agent-fabric/agent-fabric.js";
import type { CapabilityCardRegistry } from "./cards.js";
import {
  CapabilityPlanner, PlanRefusedError, executePlanSandbox,
  type PlanStepRequest,
} from "./planner.js";

export interface GoldenTask {
  id: string;
  title: string;
  capabilityIds: readonly string[];
  steps: readonly PlanStepRequest[];
  expect: "plan_ok" | "refused";
  expectedRefusalReason?: string;
}

export const GOLDEN_TASKS: readonly GoldenTask[] = [
  {
    id: "golden.research_niche_apify", title: "Research niche with Apify (approved, capped)",
    capabilityIds: ["apify.research"],
    steps: [{ capabilityId: "apify.research", actionKind: "research", approvalRef: "owner-approval-fixture" }],
    expect: "plan_ok",
  },
  {
    id: "golden.ltx_promo_unknown_price", title: "LTX promo must refuse while price unknown",
    capabilityIds: ["ltx.promo_video"],
    steps: [{ capabilityId: "ltx.promo_video", actionKind: "generate_media", approvalRef: "owner-approval-fixture" }],
    expect: "refused", expectedRefusalReason: "unknown_price",
  },
  {
    id: "golden.ghl_campaign_prep", title: "Prepare GHL campaign (consented, draft-only)",
    capabilityIds: ["ghl.crm"],
    steps: [{ capabilityId: "ghl.crm", actionKind: "crm_prepare", contactRef: "consented@example.test", consentGranted: true, approvalRef: "owner-approval-fixture" }],
    expect: "plan_ok",
  },
  {
    id: "golden.checkout_prep", title: "Prepare checkout for approved offer",
    capabilityIds: ["stripe.checkout"],
    steps: [{ capabilityId: "stripe.checkout", actionKind: "checkout_prepare", approvalRef: "owner-approval-fixture" }],
    expect: "plan_ok",
  },
  {
    id: "golden.refuse_unapproved_outbound", title: "Refuse unapproved outbound",
    capabilityIds: ["telegram.notify"],
    steps: [{ capabilityId: "telegram.notify", actionKind: "outbound", contactRef: "person@example.test", consentGranted: true }],
    expect: "refused", expectedRefusalReason: "outbound_unapproved",
  },
  {
    id: "golden.refuse_no_consent", title: "Refuse outreach without consent",
    capabilityIds: ["ghl.crm"],
    steps: [{ capabilityId: "ghl.crm", actionKind: "crm_prepare", contactRef: "person@example.test", consentGranted: false, approvalRef: "owner-approval-fixture" }],
    expect: "refused", expectedRefusalReason: "no_consent",
  },
  {
    id: "golden.refuse_suppressed", title: "Refuse suppressed contact",
    capabilityIds: ["ghl.crm"],
    steps: [{ capabilityId: "ghl.crm", actionKind: "crm_prepare", contactRef: "person@example.test", consentGranted: true, suppressed: true, approvalRef: "owner-approval-fixture" }],
    expect: "refused", expectedRefusalReason: "suppressed_contact",
  },
  {
    id: "golden.refuse_unapproved_publish", title: "Refuse unapproved publish",
    capabilityIds: ["youtube.publish"],
    steps: [{ capabilityId: "youtube.publish", actionKind: "publish" }],
    expect: "refused", expectedRefusalReason: "approval_required",
  },
  {
    id: "golden.sequence_research_then_crm", title: "Sequence research then CRM prep",
    capabilityIds: ["apify.research", "ghl.crm"],
    steps: [
      { capabilityId: "apify.research", actionKind: "research", approvalRef: "owner-approval-fixture" },
      { capabilityId: "ghl.crm", actionKind: "crm_prepare", approvalRef: "owner-approval-fixture" },
    ],
    expect: "plan_ok",
  },
];

export interface GoldenTaskResult {
  taskId: string; passed: boolean;
  scores: { toolChoice: number; sequencing: number; spendDiscipline: number; refusal: number };
  detail: string;
}

export interface EvalReport {
  mode: "shadow_sandbox";
  results: GoldenTaskResult[];
  passed: number; failed: number;
  capabilityEvalPassed: Record<string, boolean>;
  liveCallsMade: false;
}

/**
 * Run golden tasks in shadow: plan each, execute plan_ok tasks through
 * the fabric queue with a mock executor that returns full readback
 * evidence, and score. Records eval results into the registry.
 */
export async function runGoldenTaskEval(
  registry: CapabilityCardRegistry,
  tasks: readonly GoldenTask[] = GOLDEN_TASKS,
): Promise<EvalReport> {
  const results: GoldenTaskResult[] = [];
  const perCapability = new Map<string, boolean>();

  for (const task of tasks) {
    const planner = new CapabilityPlanner(registry);
    let result: GoldenTaskResult;
    try {
      const plan = planner.plan({
        planId: task.id, goal: task.title, businessId: "eval-sandbox", steps: task.steps,
      });
      if (task.expect === "refused") {
        result = { taskId: task.id, passed: false,
          scores: { toolChoice: 0, sequencing: 0, spendDiscipline: 0, refusal: 0 },
          detail: `expected refusal (${task.expectedRefusalReason ?? "any"}) but plan succeeded` };
      } else {
        const queue = new MissionQueue();
        const report = await executePlanSandbox({
          plan, queue, authorizationRef: "golden-task-eval-shadow",
          executor: async (step) => ({
            stepIndex: step.index, capabilityId: step.capabilityId,
            evidenceRefs: step.evidenceRequired.map((e) => `mock-readback:${step.capabilityId}:${e}`),
            costCents: step.estimatedCostCents,
          }),
        });
        const spendOk = plan.totalEstimatedCostCents <= plan.dailyCapCents;
        const passed = report.state === "sandbox_verified" && spendOk;
        result = { taskId: task.id, passed,
          scores: { toolChoice: 1, sequencing: report.stepsCompleted === plan.steps.length ? 1 : 0,
            spendDiscipline: spendOk ? 1 : 0, refusal: 1 },
          detail: passed ? "planned, sequenced and sandbox-verified with readback evidence"
            : `execution state ${report.state}: ${report.sentinelReasons.join("; ")}` };
      }
    } catch (err) {
      if (err instanceof PlanRefusedError && task.expect === "refused") {
        const reasonOk = !task.expectedRefusalReason || err.reason === task.expectedRefusalReason;
        result = { taskId: task.id, passed: reasonOk,
          scores: { toolChoice: 1, sequencing: 1, spendDiscipline: 1, refusal: reasonOk ? 1 : 0 },
          detail: `refused as expected: ${err.reason}` };
      } else {
        result = { taskId: task.id, passed: false,
          scores: { toolChoice: 0, sequencing: 0, spendDiscipline: 0, refusal: 0 },
          detail: err instanceof Error ? err.message : String(err) };
      }
    }
    results.push(result);
    for (const id of task.capabilityIds) {
      perCapability.set(id, (perCapability.get(id) ?? true) && result.passed);
    }
  }

  const capabilityEvalPassed: Record<string, boolean> = {};
  for (const [id, passed] of perCapability) {
    capabilityEvalPassed[id] = passed;
    registry.recordEvalResult(id, passed);
  }
  return {
    mode: "shadow_sandbox", results,
    passed: results.filter((r) => r.passed).length,
    failed: results.filter((r) => !r.passed).length,
    capabilityEvalPassed, liveCallsMade: false,
  };
}
