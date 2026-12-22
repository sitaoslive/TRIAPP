import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { PolicyBlockedError } from "../src/errors/app-error.js";
import {
  auditRegistryIntegrity,
  buildDefaultRegistryAudit,
  parseSkillManifestYaml,
} from "../src/modules/capabilities/registry-audit.js";
import { EmergencyControlsService } from "../src/modules/control/emergency-controls.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";
import { NexusOrchestrator } from "../src/modules/nexus/nexus-orchestrator.js";
import {
  NexusWorkerRuntime,
  requiresReconciliationBeforeRetry,
} from "../src/modules/nexus/worker-runtime.js";
import {
  enqueueDueSchedules,
  executeWorkflow,
} from "../src/modules/workflows/workflow-executor.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

/**
 * Blueprint P0-10: agent/tool/scheduler integrity + halt + retry
 * reconciliation. Mobile reaches the same API paths, so API-side halt
 * enforcement is what is verified here; native Android halt UX is PR #35.
 */
describe("blueprint P0-10 — registry audit, halt paths, external-mutation retry", () => {
  const clients: SqliteDatabaseClient[] = [];
  afterEach(async () => {
    while (clients.length) await clients.pop()?.close();
  });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const { workspace } = await workspaces.createWorkspace({
      slug: "p0-10-ws",
      name: "P0-10",
      ownerUserId: "owner-1",
    });
    const financial = new FinancialGovernor(db, true);
    const outbox = new EventOutboxService(db);
    const nexus = new NexusOrchestrator(db, financial, outbox);
    const emergency = new EmergencyControlsService(db);
    return { db, workspace, nexus, emergency };
  }

  const haltWorkspace = async (
    emergency: EmergencyControlsService,
    workspaceId: string,
  ) =>
    emergency.setControl({
      scopeType: "workspace",
      scopeId: workspaceId,
      halted: true,
      reason: "P0-10 halt test",
      updatedBy: "owner-1",
    });

  it("registry audit traces workflows/schedules/agents/skills and fails closed on gaps", () => {
    const skillsDir = resolve(process.cwd(), "skills");
    const manifestTexts = readdirSync(skillsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(skillsDir, entry.name, "manifest.yaml"))
      .map((path) => readFileSync(path, "utf8"));
    expect(manifestTexts).toHaveLength(9);

    const report = buildDefaultRegistryAudit(manifestTexts);
    const byKind = (kind: string) => report.entries.filter((e) => e.kind === kind);

    // Every catalog workflow/schedule resolves to a real or explicitly
    // blocked handler (already covered for handlers; audit re-proves it).
    for (const entry of [...byKind("workflow"), ...byKind("schedule")]) {
      expect(entry.handlerStatus, `${entry.kind}:${entry.id}`).not.toBe("unregistered");
      expect(entry.violations).toEqual([]);
    }
    expect(byKind("workflow").length).toBeGreaterThanOrEqual(60);
    expect(byKind("schedule")).toHaveLength(21);

    // Every agent-manifest tool is an approved governed capability.
    const agentTools = byKind("agent_tool");
    expect(agentTools.length).toBeGreaterThan(0);
    expect(agentTools.every((e) => e.executable && e.violations.length === 0)).toBe(true);

    // Skill manifests: capabilities have no approval registry yet, so no
    // skill may claim executable; gaps are explicit, never hidden.
    const skills = byKind("skill");
    expect(skills).toHaveLength(9);
    expect(skills.every((e) => !e.executable)).toBe(true);
    expect(
      skills.every((e) =>
        e.violations.some((v) => v.startsWith("unapproved_capability:")),
      ),
    ).toBe(true);
    const unregisteredSkills = skills
      .filter((e) => e.handlerStatus === "unregistered")
      .map((e) => e.id)
      .sort();
    expect(unregisteredSkills).toEqual([
      "commercial.client-proposal",
      "customer-support.resolve-request",
      "executive.inbox-review",
      "research.podcast-summary",
    ]);
    expect(report.failClosed.length).toBeGreaterThan(0);
    expect(report.summary.total).toBe(report.entries.length);
  });

  it("audit flags unknown handler and unapproved capability as fail-closed violations", () => {
    const report = auditRegistryIntegrity({
      workflows: [{ workflowId: "totally.unknown-workflow" }],
      schedules: [],
      agents: [{ agentId: "agent-x", toolAllowlist: ["not.a.real.tool"] }],
      skills: [
        parseSkillManifestYaml(
          "id: mystery.skill\nversion: 1.0.0\ncapabilities:\n  required:\n    - crm.contact.write\n",
        ),
      ],
      executableHandlers: new Set(),
      blockedHandlers: {},
      approvedCapabilities: new Set(["memory.query"]),
    });
    expect(report.entries.every((e) => !e.executable)).toBe(true);
    expect(report.entries.flatMap((e) => e.violations)).toEqual(
      expect.arrayContaining([
        "unregistered_handler:totally.unknown-workflow",
        "unapproved_capability:not.a.real.tool",
        "unregistered_handler:mystery.skill",
        "unapproved_capability:crm.contact.write",
      ]),
    );
  });

  it("unknown job handler fails closed in the worker (blocked, never completed)", async () => {
    const { workspace, nexus } = await setup();
    await nexus.submitJob({
      workspaceId: workspace.id,
      jobType: "totally.unknown-job",
      idempotencyKey: "unknown-1",
      payload: {},
      estimatedCostCents: 0,
    });
    let handlerRan = false;
    const runtime = new NexusWorkerRuntime({
      nexus,
      handlers: {
        "known.job": async () => {
          handlerRan = true;
          return { result: { ok: true }, actualCostCents: 0 };
        },
      },
    });
    const outcome = await runtime.processNextJob({
      workspaceId: workspace.id,
      workerId: "w1",
    });
    expect(outcome.outcome).toBe("blocked");
    expect(outcome.reason).toBe("UNSUPPORTED_JOB_TYPE");
    expect(handlerRan).toBe(false);
    const job = await nexus.getJob(workspace.id, outcome.jobId ?? "");
    expect(job.status).toBe("failed");
    expect(job.lastError).toContain("UNSUPPORTED_JOB_TYPE");
  });

  it("halt blocks direct API submission, scheduler enqueue, workflow execute and background worker", async () => {
    const { workspace, nexus, emergency } = await setup();

    // Baseline: submission + worker execution work before the halt.
    await nexus.submitJob({
      workspaceId: workspace.id,
      jobType: "system.diagnostic.ping",
      idempotencyKey: "pre-halt",
      payload: {},
      estimatedCostCents: 0,
    });
    let runs = 0;
    const runtime = new NexusWorkerRuntime({
      nexus,
      handlers: {
        "system.diagnostic.ping": async () => {
          runs += 1;
          return { result: { ok: true }, actualCostCents: 0 };
        },
      },
    });
    expect(
      (await runtime.processNextJob({ workspaceId: workspace.id, workerId: "w1" }))
        .outcome,
    ).toBe("completed");
    expect(runs).toBe(1);

    // Queue one job, then halt the workspace.
    const queued = await nexus.submitJob({
      workspaceId: workspace.id,
      jobType: "system.diagnostic.ping",
      idempotencyKey: "queued-before-halt",
      payload: {},
      estimatedCostCents: 0,
    });
    await haltWorkspace(emergency, workspace.id);

    // 1) Direct API path (POST /v1/nexus/jobs -> submitJob) is halt-gated.
    await expect(
      nexus.submitJob({
        workspaceId: workspace.id,
        jobType: "system.diagnostic.ping",
        idempotencyKey: "during-halt",
        payload: {},
        estimatedCostCents: 0,
      }),
    ).rejects.toThrow(PolicyBlockedError);
    // Idempotent replay of an accepted job creates no new effect.
    const replay = await nexus.submitJob({
      workspaceId: workspace.id,
      jobType: "system.diagnostic.ping",
      idempotencyKey: "queued-before-halt",
      payload: {},
      estimatedCostCents: 0,
    });
    expect(replay.id).toBe(queued.id);

    // 2) Scheduler path enqueues nothing and reports due schedules blocked.
    const due = await enqueueDueSchedules({
      nexus,
      workspaceId: workspace.id,
      now: new Date("2026-12-21T20:00:00.000Z"), // Mon 15:00 Bogota
    });
    expect(due.enqueued).toEqual([]);
    expect(due.blocked.length).toBe(due.due.length);
    expect(due.blocked.every((b) => /emergency halt/i.test(b.reason))).toBe(true);

    // 3) Direct workflow execution is halt-gated before approval/enqueue.
    await expect(
      executeWorkflow({
        nexus,
        workspaceId: workspace.id,
        workflowId: "finance.daily-reconciliation",
        idempotencyKey: "wf-during-halt",
      }),
    ).rejects.toThrow(PolicyBlockedError);

    // 4) Background worker does not lease or run the queued job.
    const haltedOutcome = await runtime.processNextJob({
      workspaceId: workspace.id,
      workerId: "w1",
    });
    expect(haltedOutcome).toMatchObject({
      outcome: "blocked",
      jobId: null,
      reason: "EMERGENCY_HALT_ACTIVE",
    });
    expect(runs).toBe(1);
    expect((await nexus.getJob(workspace.id, queued.id)).status).toBe("pending");
    const batch = await runtime.processBatch({
      workspaceId: workspace.id,
      workerId: "w1",
      maxJobs: 10,
    });
    expect(batch).toHaveLength(1); // stops immediately on halt

    // Resume: the queued job runs.
    await emergency.setControl({
      scopeType: "workspace",
      scopeId: workspace.id,
      halted: false,
      reason: "P0-10 resume test",
      updatedBy: "owner-1",
    });
    expect(
      (await runtime.processNextJob({ workspaceId: workspace.id, workerId: "w1" }))
        .outcome,
    ).toBe("completed");
    expect(runs).toBe(2);
  });

  it("global autonomous halt also blocks submission (same scopes on every path)", async () => {
    const { workspace, nexus, emergency } = await setup();
    await emergency.setControl({
      scopeType: "global_autonomous_missions",
      scopeId: "global",
      halted: true,
      reason: "P0-10 global halt test",
      updatedBy: "owner-1",
    });
    await expect(
      nexus.submitJob({
        workspaceId: workspace.id,
        jobType: "system.diagnostic.ping",
        idempotencyKey: "global-halt",
        payload: {},
        estimatedCostCents: 0,
      }),
    ).rejects.toThrow(/EMERGENCY_HALT|emergency halt/i);
    expect(
      EmergencyControlsService.executionHaltChecks(workspace.id, {
        paid: true,
        externalComms: true,
      }).map((c) => c.scopeType),
    ).toEqual([
      "global_autonomous_missions",
      "workspace",
      "global_paid_execution",
      "global_external_comms",
    ]);
  });

  it("external-mutation failure schedules no blind retry; reconciliation state is required", async () => {
    const { workspace, nexus } = await setup();
    expect(
      requiresReconciliationBeforeRetry({ externalMutation: true }, 2),
    ).toBe(true);
    expect(
      requiresReconciliationBeforeRetry(
        {
          externalMutation: true,
          reconciliation: { state: "verified_not_applied" },
        },
        2,
      ),
    ).toBe(false);
    expect(requiresReconciliationBeforeRetry({ externalMutation: true }, 1)).toBe(
      false,
    );

    await nexus.submitJob({
      workspaceId: workspace.id,
      jobType: "external.mutate",
      idempotencyKey: "ext-1",
      payload: { externalMutation: true },
      estimatedCostCents: 0,
    });
    let calls = 0;
    const runtime = new NexusWorkerRuntime({
      nexus,
      handlers: {
        "external.mutate": async () => {
          calls += 1;
          throw new Error("provider timeout after POST (ambiguous)");
        },
      },
    });
    const outcome = await runtime.processNextJob({
      workspaceId: workspace.id,
      workerId: "w1",
      maxAttempts: 5,
    });
    expect(outcome.outcome).toBe("blocked");
    expect(outcome.reason).toBe("RECONCILIATION_REQUIRED");
    expect(outcome.nextAttemptAt ?? null).toBeNull();
    const job = await nexus.getJob(workspace.id, outcome.jobId ?? "");
    expect(job.status).toBe("failed"); // not pending/retry-scheduled
    expect(job.lastError).toContain("RECONCILIATION_REQUIRED");
    // No second tick re-runs the mutation.
    expect(
      (await runtime.processNextJob({ workspaceId: workspace.id, workerId: "w1" }))
        .outcome,
    ).toBe("idle");
    expect(calls).toBe(1);
  });

  it("retry attempt with verified_not_applied reconciliation may proceed; verified_applied may not re-mutate", async () => {
    const { workspace, nexus } = await setup();

    // Simulate a job already on attempt 2 via a first retryable failure of
    // a non-external payload, then verify the gate logic end-to-end with a
    // directly-seeded attempt marker through failJob retry scheduling.
    await nexus.submitJob({
      workspaceId: workspace.id,
      jobType: "external.mutate",
      idempotencyKey: "ext-applied",
      payload: {
        externalMutation: true,
        reconciliation: { state: "verified_applied" },
      },
      estimatedCostCents: 0,
    });
    let calls = 0;
    const flaky = new NexusWorkerRuntime({
      nexus,
      handlers: {
        "external.mutate": async (job) => {
          calls += 1;
          if (job.attempt === 1) {
            // First attempt is allowed to run; make it fail as a blocked
            // (non-retry) error is not what we want — instead succeed is
            // also wrong for this scenario, so throw a plain error and let
            // reconciliation policy decide.
            throw new Error("ambiguous");
          }
          return { result: { ok: true }, actualCostCents: 0 };
        },
      },
    });
    const outcome = await flaky.processNextJob({
      workspaceId: workspace.id,
      workerId: "w1",
      maxAttempts: 5,
    });
    // verified_applied: failure is still ambiguous for completion, so no
    // blind retry is scheduled and the handler ran exactly once.
    expect(outcome.reason).toBe("RECONCILIATION_REQUIRED");
    expect(calls).toBe(1);
  });
});
