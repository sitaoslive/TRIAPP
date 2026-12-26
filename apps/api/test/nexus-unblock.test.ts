import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { buildBrainRegistry } from "../src/modules/capabilities/brain-registry.js";
import { buildDefaultRegistryAudit } from "../src/modules/capabilities/registry-audit.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";
import {
  HANDLER_DEPTH_AUDIT,
  JOB_GATE_REGISTRY,
} from "../src/modules/nexus/job-gates.js";
import { NexusOrchestrator } from "../src/modules/nexus/nexus-orchestrator.js";
import {
  BLOCKED_JOB_TYPES,
  EXECUTABLE_JOB_TYPES,
  GATED_JOB_TYPES,
  NexusWorkerRuntime,
  REGISTERED_JOB_TYPES,
  SEPARATE_PATH_JOB_TYPES,
  buildNexusHandlers,
  type NexusHandlerOptions,
} from "../src/modules/nexus/worker-runtime.js";
import { CANONICAL_AUTONOMOUS_SCHEDULES } from "../src/modules/workflows/autonomous-scheduler.js";
import {
  enqueueDueSchedules,
  executeWorkflow,
  handlerClassFor,
  scheduleCatalogStatus,
} from "../src/modules/workflows/workflow-executor.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

describe("NEXUS unblock: capability-gated registry + brain unification", () => {
  const clients: SqliteDatabaseClient[] = [];
  afterEach(async () => {
    while (clients.length > 0) await clients.pop()?.close();
  });

  async function setup(options: NexusHandlerOptions = {}) {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const { workspace } = await workspaces.createWorkspace({
      slug: "nexus-unblock-ws", name: "NEXUS Unblock WS", ownerUserId: "owner-1",
    });
    const governor = new FinancialGovernor(db, true);
    await governor.setPolicy({
      workspaceId: workspace.id, prepaidOnly: true,
      dailyCapCents: 500, weeklyCapCents: 3500, monthlyCapCents: 15000,
    });
    const nexus = new NexusOrchestrator(db, governor, new EventOutboxService(db));
    const handlers = buildNexusHandlers(db, { env: {}, ...options });
    const runtime = new NexusWorkerRuntime({ nexus, handlers });
    let seq = 0;
    const runJob = async (jobType: string, payload: Record<string, unknown> = {}) => {
      seq += 1;
      await nexus.submitJob({
        workspaceId: workspace.id, jobType,
        idempotencyKey: `unblock-${seq}-${jobType}`, payload, estimatedCostCents: 0,
      });
      return runtime.processNextJob({ workspaceId: workspace.id, workerId: "w-unblock" });
    };
    const approve = async (jobType: string, targetId: string, expiresAt?: string) => {
      const id = `approval-${jobType}-${Math.random().toString(36).slice(2, 8)}`;
      const now = new Date().toISOString();
      await db.query(
        `INSERT INTO approval_requests
         (id, workspace_id, requested_by, action_type, target_id, summary,
          estimated_cost_cents, status, decided_by, created_at, decided_at, expires_at)
         VALUES ($1,$2,'owner-1',$3,$4,'test approval',0,'approved','owner-1',$5,$5,$6)`,
        [id, workspace.id, `job:${jobType}`, targetId, now,
         expiresAt ?? new Date(Date.now() + 3600000).toISOString()]);
      return id;
    };
    return { db, workspace, nexus, handlers, runtime, runJob, approve };
  }

  it("registry truth: 69 executable / 33 gated / 3 separate-path / 0 static-blocked", () => {
    expect(EXECUTABLE_JOB_TYPES.size).toBe(69);
    expect(GATED_JOB_TYPES.size).toBe(33);
    expect(SEPARATE_PATH_JOB_TYPES).toHaveLength(3);
    expect(Object.keys(BLOCKED_JOB_TYPES)).toHaveLength(0);
    expect(REGISTERED_JOB_TYPES.size).toBe(105);
    const byClass = { approval: 0, transport: 0, approval_and_transport: 0 };
    for (const gate of JOB_GATE_REGISTRY) byClass[gate.gateClass] += 1;
    expect(byClass).toEqual({ approval: 5, transport: 14, approval_and_transport: 14 });
    // No overlap between classes.
    for (const jobType of GATED_JOB_TYPES) {
      expect(EXECUTABLE_JOB_TYPES.has(jobType)).toBe(false);
    }
    for (const entry of SEPARATE_PATH_JOB_TYPES) {
      expect(EXECUTABLE_JOB_TYPES.has(entry.jobType)).toBe(false);
      expect(GATED_JOB_TYPES.has(entry.jobType)).toBe(false);
    }
  });

  it("handler-depth audit covers exactly the 69 executable handlers", () => {
    expect(Object.keys(HANDLER_DEPTH_AUDIT).sort())
      .toEqual([...EXECUTABLE_JOB_TYPES].sort());
    const values = Object.values(HANDLER_DEPTH_AUDIT);
    expect(values.filter((v) => v === "completes_action").length).toBeGreaterThan(0);
    expect(values.filter((v) => v === "durable_review").length).toBeGreaterThan(0);
    expect(values.length).toBe(69);
  });

  it("scheduler truth: every canonical schedule maps to a handler class", () => {
    expect(CANONICAL_AUTONOMOUS_SCHEDULES).toHaveLength(21);
    const statuses = scheduleCatalogStatus();
    expect(statuses.every((s) => s.handlerClass !== "unregistered")).toBe(true);
    const counts = { executable: 0, capability_gated: 0, separate_path: 0, unregistered: 0 };
    for (const s of statuses) counts[s.handlerClass] += 1;
    expect(counts.separate_path).toBe(2); // outbox.dispatch + nexus.due_missions
    expect(counts.executable + counts.capability_gated + counts.separate_path).toBe(21);
    expect(handlerClassFor("payment.webhook-intake")).toBe("separate_path");
  });

  it("brain registry: 25 departments, derived states, nothing live-verified", () => {
    const { brains, summary } = buildBrainRegistry();
    expect(brains).toHaveLength(25);
    expect(summary.total).toBe(25);
    expect(summary.liveVerified).toBe(0);
    expect(summary.unregisteredJobs).toEqual([]);
    expect(summary.unapprovedTools).toEqual([]);
    expect(brains.every((b) => b.liveVerified === false)).toBe(true);
    expect(brains.every((b) => b.modules.length > 0 && b.jobTypes.length > 0)).toBe(true);
    const social = brains.find((b) => b.brainId === "social_media");
    expect(social?.jobStates["social.publishing"]).toBe("approval_gated");
    const crm = brains.find((b) => b.brainId === "crm");
    expect(crm?.requiredTransports).toContain("ghl");
    const audit = buildDefaultRegistryAudit([]);
    expect(audit.brainSummary.total).toBe(25);
    expect(audit.summary.blockedExplicit).toBe(0);
    expect(audit.summary.capabilityGated).toBeGreaterThan(0);
    expect(audit.summary.separatePath).toBeGreaterThan(0);
  });

  it("approval gate: blocks without approval, sandbox-executes with recorded approval", async () => {
    const { db, workspace, runJob, approve } = await setup();
    const noApproval = await runJob("creative.image-generation", { sandbox: true });
    expect(noApproval.outcome).toBe("blocked");
    expect(noApproval.reason).toBe("APPROVAL_REQUIRED");

    const approvalId = await approve("creative.image-generation", "image-scope-1");
    const ok = await runJob("creative.image-generation", {
      sandbox: true, approvalId, approvalTargetId: "image-scope-1",
    });
    expect(ok.outcome).toBe("completed");
    const job = await db.query<{ result_json: string }>(
      "SELECT result_json FROM nexus_jobs WHERE workspace_id=$1 AND job_type='creative.image-generation' AND status='completed'",
      [workspace.id]);
    const result = JSON.parse(job.rows[0]?.result_json ?? "{}") as Record<string, unknown>;
    expect(result.mode).toBe("sandbox");
    expect(result.externalActionTaken).toBe(false);
    expect(result.liveVerified).toBe(false);
    const evidence = await db.query<{ c: number }>(
      "SELECT COUNT(*) AS c FROM audit_logs WHERE workspace_id=$1 AND action='nexus.gated_job.sandbox_executed'",
      [workspace.id]);
    expect(Number(evidence.rows[0]?.c)).toBe(1);

    const expiredId = await approve("creative.image-generation", "image-scope-1",
      new Date(Date.now() - 1000).toISOString());
    const expired = await runJob("creative.image-generation", {
      sandbox: true, approvalId: expiredId, approvalTargetId: "image-scope-1",
    });
    expect(expired.reason).toBe("APPROVAL_EXPIRED");

    const scopeId = await approve("creative.image-generation", "other-scope");
    const mismatch = await runJob("creative.image-generation", {
      sandbox: true, approvalId: scopeId, approvalTargetId: "image-scope-1",
    });
    expect(mismatch.reason).toBe("APPROVAL_SCOPE_MISMATCH");
    const broad = await approve("creative.image-generation", "creative.image-generation:other-image");
    expect((await runJob("creative.image-generation", { sandbox: true, approvalId: broad, approvalTargetId: "image-scope-1" })).reason).toBe("APPROVAL_SCOPE_MISMATCH");
    const malformed = await approve("creative.image-generation", "image-scope-1", "invalid-date");
    expect((await runJob("creative.image-generation", { sandbox: true, approvalId: malformed, approvalTargetId: "image-scope-1" })).reason).toBe("APPROVAL_EXPIRED");
  });

  it("transport gate: names missing credentials, sandbox labeled, wired executor runs", async () => {
    const { runJob } = await setup();
    const blocked = await runJob("ghl.sync", {});
    expect(blocked.outcome).toBe("blocked");
    expect(blocked.reason).toBe("TRANSPORT_NOT_COMMISSIONED");
    const sandbox = await runJob("ghl.sync", { sandbox: true });
    expect(sandbox.outcome).toBe("completed");

    const wired = await setup({
      env: { GHL_API_KEY: randomUUID(), GHL_LOCATION_ID: "fixture-location" },
    });
    const notWired = await wired.runJob("ghl.sync", {});
    expect(notWired.reason).toBe("TRANSPORT_NOT_WIRED");

    const executed = await setup({
      env: { GHL_API_KEY: randomUUID(), GHL_LOCATION_ID: "fixture-location" },
      transports: {
        "ghl.sync": async () => ({
          result: { readbackVerified: true, syncedRecords: 0 }, actualCostCents: 0,
        }),
      },
    });
    const done = await executed.runJob("ghl.sync", {});
    expect(done.outcome).toBe("completed");
  });

  it("blocks ambiguous transport outcomes without recording completion", async () => {
    for (const executor of [
      async () => ({ result: { readbackVerified: false }, actualCostCents: 0 }),
      async () => { throw new Error("provider timeout"); },
    ]) {
      const { runJob } = await setup({
        env: { GHL_API_KEY: randomUUID(), GHL_LOCATION_ID: "fixture-location" },
        transports: { "ghl.sync": executor },
      });
      const outcome = await runJob("ghl.sync", {});
      expect(outcome.outcome).toBe("blocked");
      expect(outcome.reason).toBe("RECONCILIATION_REQUIRED");
    }
  });

  it("budget gate: prepaid gated job without reservation blocks; sandbox is zero-cost", async () => {
    const { runJob } = await setup();
    const blocked = await runJob("content.planning", {});
    expect(blocked.outcome).toBe("blocked");
    expect(blocked.reason).toBe("BUDGET_RESERVATION_REQUIRED");
    const sandbox = await runJob("content.planning", { sandbox: true });
    expect(sandbox.outcome).toBe("completed");
  });

  it("approval-only gates: internal action, consent, SENTINEL evidence", async () => {
    const { runJob, approve } = await setup();
    const approvalId = await approve("revenue.strategy-improvement", "strategy-1");
    const ok = await runJob("revenue.strategy-improvement", {
      approvalId, approvalTargetId: "strategy-1",
    });
    expect(ok.outcome).toBe("completed");

    const portfolioApproval = await approve("revenue.portfolio-authorization", "portfolio-1");
    const noConsent = await runJob("revenue.portfolio-authorization", {
      approvalId: portfolioApproval, approvalTargetId: "portfolio-1",
    });
    expect(noConsent.reason).toBe("CONSENT_REQUIRED");
    const withConsent = await runJob("revenue.portfolio-authorization", {
      approvalId: portfolioApproval, approvalTargetId: "portfolio-1",
      customerConsentRef: "consent-record-1",
    });
    expect(withConsent.outcome).toBe("completed");

    const certApproval = await approve("engineering.release-certification", "release-1");
    const noSentinel = await runJob("engineering.release-certification", {
      approvalId: certApproval, approvalTargetId: "release-1",
    });
    expect(noSentinel.reason).toBe("SENTINEL_EVIDENCE_REQUIRED");
  });

  it("separate-path jobs never execute as worker jobs", async () => {
    const { workspace, nexus, runJob } = await setup();
    const outcome = await runJob("outbox.dispatch", {});
    expect(outcome.outcome).toBe("blocked");
    expect(outcome.reason).toBe("SEPARATE_PATH");
    await expect(executeWorkflow({
      nexus, workspaceId: workspace.id,
      workflowId: "payment.webhook-intake", idempotencyKey: "sep-1",
    })).rejects.toThrow(/separate path/);
    const due = await enqueueDueSchedules({
      nexus, workspaceId: workspace.id,
      now: new Date("2026-12-21T20:00:00.000Z"), // Mon 15:00 Bogota
    });
    expect(due.blocked.some((b) => b.scheduleKey === "outbox.dispatch"
      && b.reason.includes("separate path"))).toBe(true);
    expect(due.enqueued).not.toContain("outbox.dispatch");
    expect(due.enqueued).not.toContain("nexus.due_missions");
  });

  it("deepened handlers persist durable evidence; unknown-cost recovery reports and retains stale holds", async () => {
    const { db, workspace, runJob } = await setup();
    const briefing = await runJob("apex.morning_briefing", {});
    expect(briefing.outcome).toBe("completed");
    const evidence = await db.query<{ c: number }>(
      "SELECT COUNT(*) AS c FROM audit_logs WHERE workspace_id=$1 AND action='nexus.snapshot.completed'",
      [workspace.id]);
    expect(Number(evidence.rows[0]?.c)).toBe(1);

    const staleAt = new Date(Date.now() - 48 * 3600000).toISOString();
    await db.query(
      `INSERT INTO budget_reservations
       (id, workspace_id, idempotency_key, provider, reserved_cents, settled_cents, status, created_at, updated_at)
       VALUES ('res-stale-1',$1,'res-stale-1','test',120,NULL,'held',$2,$2)`,
      [workspace.id, staleAt]);
    const recovered = await runJob("finance.unknown-cost-recovery", {});
    expect(recovered.outcome).toBe("completed");
    const row = await db.query<{ status: string }>(
      "SELECT status FROM budget_reservations WHERE id='res-stale-1'", []);
    expect(row.rows[0]?.status).toBe("held");
  });
});
