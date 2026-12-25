import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { CommerceAndFinancialLedger } from "../src/modules/commerce/commerce-ledger.js";
import { EmergencyControlsService } from "../src/modules/control/emergency-controls.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";
import { StripeHttpAdapter } from "../src/modules/integrations/external-adapters.js";
import { MissionAndSentinelEngine } from "../src/modules/missions/mission-engine.js";
import { NexusOrchestrator } from "../src/modules/nexus/nexus-orchestrator.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

/**
 * Consolidated execution-time negative suite (emergency controls):
 * approval bypass, unpaid Stripe activation, unauthorized/unleased
 * worker, paused/cancelled mission execution, budget-hold release on
 * cancel, owner-only recovery, and supply-chain scan fixtures.
 * Synthetic fixtures only; no provider is contacted.
 */
describe("emergency controls: consolidated negative paths", () => {
  const clients: SqliteDatabaseClient[] = [];
  afterEach(async () => {
    delete process.env.TRINITY_APPROVAL_REQUIRED_ABOVE_CENTS;
    while (clients.length > 0) await clients.pop()?.close();
  });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const { workspace } = await workspaces.createWorkspace({
      slug: "emg-ws", name: "EMG WS", ownerUserId: "owner-1",
    });
    await workspaces.addMember({
      workspaceId: workspace.id, actorUserId: "owner-1", targetUserId: "admin-1", role: "admin",
    });
    const governor = new FinancialGovernor(db, true);
    await governor.setPolicy({
      workspaceId: workspace.id, prepaidOnly: true,
      dailyCapCents: 500, weeklyCapCents: 500, monthlyCapCents: 500,
    });
    const outbox = new EventOutboxService(db);
    const nexus = new NexusOrchestrator(db, governor, outbox);
    const missions = new MissionAndSentinelEngine(db, workspaces, outbox);
    const emergency = new EmergencyControlsService(db);
    return { db, workspace, workspaces, governor, outbox, nexus, missions, emergency };
  }

  async function runningMission(s: Awaited<ReturnType<typeof setup>>) {
    const project = await s.missions.createProject({
      workspaceId: s.workspace.id, actorUserId: "owner-1",
      name: "P", objective: "objective",
    });
    const mission = await s.missions.createMission({
      workspaceId: s.workspace.id, projectId: project.id, actorUserId: "owner-1",
      objective: "mission objective", priority: "normal", autonomyLevel: 2,
      budgetCapCents: 100, stopConditions: ["stop"],
    });
    const graph = await s.nexus.submitAgentMissionGraph({
      workspaceId: s.workspace.id, missionId: mission.id, actorUserId: "owner-1",
      planSha256: "a".repeat(64),
      steps: [{ key: "s1", dependsOn: [], spec: { step: { agentId: "agent-1" } } }],
    });
    return { mission, jobId: graph.jobs[0]!.jobId };
  }

  it("agent cannot bypass missing/expired approval to execute a paid step", async () => {
    const s = await setup();
    process.env.TRINITY_APPROVAL_REQUIRED_ABOVE_CENTS = "0";
    const paid = {
      workspaceId: s.workspace.id, jobType: "ai.briefing",
      payload: { prompt: "x" }, estimatedCostCents: 10,
      provider: "neokens", prepaidWalletVerified: true, actorUserId: "agent-1",
    };
    // No approval at all.
    await expect(s.nexus.submitJob({ ...paid, idempotencyKey: "neg-1" }))
      .rejects.toThrow(/approval/i);
    // Approval id that does not exist.
    await expect(s.nexus.submitJob({ ...paid, idempotencyKey: "neg-2", approvalId: "missing" }))
      .rejects.toThrow(/approval/i);
    // Expired approval.
    const past = new Date(Date.now() - 60_000).toISOString();
    await s.db.query(
      `INSERT INTO approval_requests (id, workspace_id, requested_by, action_type, target_id, summary,
        estimated_cost_cents, status, created_at, expires_at)
       VALUES ('appr-expired', $1, 'agent-1', 'ai.briefing', 'neg-3', 'x', 10, 'approved', $2, $2)`,
      [s.workspace.id, past],
    );
    await expect(s.nexus.submitJob({ ...paid, idempotencyKey: "neg-3", approvalId: "appr-expired" }))
      .rejects.toThrow(/expired/i);
    const jobs = await s.db.query<{ n: number }>("SELECT COUNT(*) AS n FROM nexus_jobs");
    const holds = await s.db.query<{ n: number }>("SELECT COUNT(*) AS n FROM budget_reservations");
    expect(Number(jobs.rows[0]?.n)).toBe(0);
    expect(Number(holds.rows[0]?.n)).toBe(0);
  });

  it("unpaid Stripe checkout cannot activate an entitlement (regression)", async () => {
    const s = await setup();
    const commerce = new CommerceAndFinancialLedger(s.db, s.outbox);
    const product = await commerce.registerProduct({
      workspaceId: s.workspace.id, code: "EMG_PROD", name: "EMG",
      priceCents: 1300, stripePriceId: "price_emg", checkoutEnabled: true,
    });
    const order = await commerce.createOrder({
      workspaceId: s.workspace.id, productId: product.id, customerRef: "cust-emg",
    });
    const secret = ["whsec", "emergency-negative-fixture"].join("_");
    const rawBody = JSON.stringify({
      type: "checkout.session.completed",
      data: { object: {
        id: "cs_emg_1", status: "complete", payment_status: "unpaid",
        amount_total: 1300, currency: "usd", payment_fee_cents: 68,
        metadata: { workspaceId: s.workspace.id, orderId: order.id },
      } },
    });
    const ts = Math.floor(Date.now() / 1000);
    const sig = createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex");
    await expect(commerce.ingestSignedStripePaymentWebhook({
      rawBody, stripeSignatureHeader: `t=${ts},v1=${sig}`,
      stripeAdapter: new StripeHttpAdapter({ webhookSecret: secret }),
    })).rejects.toThrow(/not "paid"/);
    const ents = await s.db.query<{ n: number }>("SELECT COUNT(*) AS n FROM entitlements");
    expect(Number(ents.rows[0]?.n)).toBe(0);
    const pnl = await commerce.computeVerifiedProfitLoss(s.workspace.id);
    expect(pnl.grossSalesCents).toBe(0);
  });

  it("unauthorized or unleased worker cannot claim or complete a mission step", async () => {
    const s = await setup();
    const { jobId } = await runningMission(s);
    // Generic claim path refuses agent mission steps outright.
    expect(await s.nexus.leaseSpecificJob(s.workspace.id, jobId, "rogue-worker")).toBeNull();
    // Completing/failing without holding the lease is refused.
    await expect(s.nexus.completeJob({
      workspaceId: s.workspace.id, jobId, workerId: "rogue-worker",
      result: {}, actualCostCents: 0,
    })).rejects.toThrow(/not actively leased/i);
    await expect(s.nexus.failJob({
      workspaceId: s.workspace.id, jobId, workerId: "rogue-worker", errorMessage: "x",
    })).rejects.toThrow(/not actively leased/i);
    // A different worker cannot complete another worker's lease.
    const leased = await s.nexus.leaseNextJob(s.workspace.id, "worker-1", 60, new Date(), true);
    expect(leased?.id).toBe(jobId);
    await expect(s.nexus.completeJob({
      workspaceId: s.workspace.id, jobId, workerId: "worker-2",
      result: {}, actualCostCents: 0,
    })).rejects.toThrow(/not actively leased/i);
    const job = await s.nexus.getJob(s.workspace.id, jobId);
    expect(job.status).toBe("leased");
  });

  it("paused mission rejects worker execution; resume honours emergency halt", async () => {
    const s = await setup();
    const { mission, jobId } = await runningMission(s);
    const leased = await s.nexus.leaseNextJob(s.workspace.id, "worker-1", 60, new Date(), true);
    expect(leased?.id).toBe(jobId);
    const paused = await s.nexus.transitionMission({
      workspaceId: s.workspace.id, missionId: mission.id, actorUserId: "owner-1", action: "pause",
    });
    expect(paused).toMatchObject({ fromStatus: "running", toStatus: "paused" });
    expect(paused.affectedJobIds).toContain(jobId);
    // No new lease, and the former lease holder cannot complete into pause.
    expect(await s.nexus.leaseNextJob(s.workspace.id, "worker-1", 60, new Date(), true)).toBeNull();
    await expect(s.nexus.completeJob({
      workspaceId: s.workspace.id, jobId, workerId: leased!.leasedBy!,
      result: {}, actualCostCents: 0,
    })).rejects.toThrow(/not actively leased/i);
    // Double pause is a CAS conflict, not a silent success.
    await expect(s.nexus.transitionMission({
      workspaceId: s.workspace.id, missionId: mission.id, actorUserId: "owner-1", action: "pause",
    })).rejects.toThrow(/cannot pause/i);
    // Resume is blocked while an emergency halt scope is active.
    await s.emergency.setControl({
      scopeType: "workspace", scopeId: s.workspace.id, halted: true,
      reason: "test halt", updatedBy: "owner-1",
    });
    await expect(s.nexus.transitionMission({
      workspaceId: s.workspace.id, missionId: mission.id, actorUserId: "owner-1", action: "resume",
    })).rejects.toMatchObject({ statusCode: 423 });
    // Pause/cancel remain available during the halt (stopping is never blocked).
    await s.emergency.setControl({
      scopeType: "workspace", scopeId: s.workspace.id, halted: false,
      reason: "test resume", updatedBy: "owner-1",
    });
    const resumed = await s.nexus.transitionMission({
      workspaceId: s.workspace.id, missionId: mission.id, actorUserId: "owner-1", action: "resume",
    });
    expect(resumed.toStatus).toBe("running");
    expect((await s.nexus.leaseNextJob(s.workspace.id, "worker-1", 60, new Date(), true))?.id).toBe(jobId);
    const events = await s.outbox.listDuePending(50);
    expect(events.map((e) => e.eventType)).toContain("mission.paused");
    expect(events.map((e) => e.eventType)).toContain("mission.resumed");
  });

  it("cancel releases the budget hold, cancels steps, and rejects execution", async () => {
    const s = await setup();
    const { mission, jobId } = await runningMission(s);
    const reservation = await s.governor.reserveBudget({
      workspaceId: s.workspace.id, idempotencyKey: "emg-hold-1", provider: "neokens",
      estimatedCostCents: 25, prepaidWalletVerified: true,
    });
    await s.db.query(
      "UPDATE nexus_jobs SET reservation_id=$1, estimated_cost_cents=25 WHERE id=$2",
      [reservation.id, jobId],
    );
    const cancelled = await s.nexus.transitionMission({
      workspaceId: s.workspace.id, missionId: mission.id, actorUserId: "owner-1",
      action: "cancel", reason: "owner stop",
    });
    expect(cancelled).toMatchObject({ fromStatus: "running", toStatus: "cancelled" });
    expect(cancelled.affectedJobIds).toContain(jobId);
    expect(cancelled.releasedReservationIds).toContain(reservation.id);
    const hold = await s.db.query<{ status: string }>(
      "SELECT status FROM budget_reservations WHERE id=$1", [reservation.id],
    );
    expect(hold.rows[0]?.status).toBe("released");
    expect((await s.nexus.getJob(s.workspace.id, jobId)).status).toBe("cancelled");
    expect(await s.nexus.leaseNextJob(s.workspace.id, "worker-1", 60, new Date(), true)).toBeNull();
    const events = await s.outbox.listDuePending(50);
    expect(events.map((e) => e.eventType)).toContain("mission.cancelled");
  });

  it("recovery is owner-only and never auto-executes; non-owners cannot control missions", async () => {
    const s = await setup();
    const { mission, jobId } = await runningMission(s);
    for (const actor of ["admin-1", "stranger-1"]) {
      for (const action of ["pause", "cancel", "recover"] as const) {
        await expect(s.nexus.transitionMission({
          workspaceId: s.workspace.id, missionId: mission.id, actorUserId: actor, action,
        })).rejects.toThrow(/workspace owner/i);
      }
    }
    await s.nexus.transitionMission({
      workspaceId: s.workspace.id, missionId: mission.id, actorUserId: "owner-1", action: "cancel",
    });
    const recovered = await s.nexus.transitionMission({
      workspaceId: s.workspace.id, missionId: mission.id, actorUserId: "owner-1", action: "recover",
    });
    // Recovered to paused: steps reset but nothing leases until owner resumes.
    expect(recovered).toMatchObject({ fromStatus: "cancelled", toStatus: "paused" });
    expect(recovered.affectedJobIds).toContain(jobId);
    const job = await s.nexus.getJob(s.workspace.id, jobId);
    expect(job.status).toBe("pending");
    expect(job.reservationId).toBeNull();
    expect(await s.nexus.leaseNextJob(s.workspace.id, "worker-1", 60, new Date(), true)).toBeNull();
    const resumed = await s.nexus.transitionMission({
      workspaceId: s.workspace.id, missionId: mission.id, actorUserId: "owner-1", action: "resume",
    });
    expect(resumed.toStatus).toBe("running");
    // Terminal/invalid transitions conflict instead of fabricating success.
    await expect(s.nexus.transitionMission({
      workspaceId: s.workspace.id, missionId: mission.id, actorUserId: "owner-1", action: "resume",
    })).rejects.toThrow(/cannot resume/i);
    const events = await s.outbox.listDuePending(50);
    expect(events.map((e) => e.eventType)).toContain("mission.recovered");
  });

  it("supply-chain scan fixtures: provenance and audit severity gates fail closed", () => {
    const dir = mkdtempSync(join(tmpdir(), "triapp-supply-"));
    const script = resolve(process.cwd(), "scripts/supply-chain-scan.mjs");
    const integrity = `sha512-${Buffer.alloc(64, 7).toString("base64")}`;
    const lock = (entry: Record<string, unknown>) => JSON.stringify({
      name: "fixture", version: "0.0.0", lockfileVersion: 3,
      packages: { "": { name: "fixture", version: "0.0.0" }, "node_modules/left-pad": entry },
    });
    const good = {
      version: "1.3.0", resolved: "https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz",
      integrity, license: "MIT",
    };
    const run = (lockBody: string, extra: string[] = []) => {
      writeFileSync(join(dir, "package-lock.json"), lockBody);
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "fixture", version: "0.0.0" }));
      try {
        const out = execFileSync("node", [script, "--lockfile", join(dir, "package-lock.json"), "--json", ...extra],
          { encoding: "utf8" });
        return { code: 0, out };
      } catch (err) {
        const e = err as { status?: number; stdout?: string };
        return { code: e.status ?? 1, out: e.stdout ?? "" };
      }
    };
    expect(run(lock(good), ["--offline"]).code).toBe(0);
    expect(run(lock({ ...good, integrity: undefined }), ["--offline"]).code).toBe(1);
    expect(run(lock({ ...good, resolved: "https://evil.example/left-pad.tgz" }), ["--offline"]).code).toBe(1);
    expect(run(lock({ ...good, resolved: "git+https://github.com/x/y.git" }), ["--offline"]).code).toBe(1);
    // Git dependency declared in the manifest is rejected even with a clean lockfile.
    writeFileSync(join(dir, "package-lock.json"), lock(good));
    writeFileSync(join(dir, "package.json"), JSON.stringify({
      name: "fixture", version: "0.0.0",
      dependencies: { "left-pad": "github:someone/left-pad" },
    }));
    expect(() => execFileSync("node",
      [script, "--lockfile", join(dir, "package-lock.json"), "--offline"], { encoding: "utf8" })).toThrow();
    // Audit severity gate: high/critical fail, clean passes, garbage fails closed.
    const auditFile = (counts: Record<string, number>) => {
      const p = join(dir, "audit.json");
      writeFileSync(p, JSON.stringify({
        metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0, ...counts } },
        vulnerabilities: counts.high || counts.critical
          ? { "left-pad": { severity: counts.critical ? "critical" : "high" } } : {},
      }));
      return p;
    };
    expect(run(lock(good), ["--audit-json", auditFile({})]).code).toBe(0);
    expect(run(lock(good), ["--audit-json", auditFile({ high: 1, total: 1 })]).code).toBe(1);
    expect(run(lock(good), ["--audit-json", auditFile({ critical: 1, total: 1 })]).code).toBe(1);
    writeFileSync(join(dir, "audit.json"), "{}");
    expect(run(lock(good), ["--audit-json", join(dir, "audit.json")]).code).toBe(1);
  });
});
