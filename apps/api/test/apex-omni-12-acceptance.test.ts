import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const TEST_SECRET = "apex-omni-12-acceptance-secret-32-chars-minimum";
const openDbs: SqliteDatabaseClient[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  while (openDbs.length > 0) {
    const db = openDbs.pop();
    if (db) await db.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("APEX OMNI 12.0 — Remaining Runtime Closures & Journey 34 Acceptance", () => {
  it("persists VoiceSessionService state across full process restarts (Section 23)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "triapp-voice-persist-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "voice-durable.sqlite");

    // Process Boot #1
    const db1 = new SqliteDatabaseClient(dbPath);
    openDbs.push(db1);
    await applyCoreSchema(db1);
    const app1 = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db: db1,
      logger: createLogger("error"),
    });

    const { workspace: ws } = await app1.services.workspaces.createWorkspace({
      slug: "trinity-personal-hq",
      name: "Trinity Personal HQ",
      kind: "personal_hq",
      ownerUserId: "daniela-owner",
    });

    const job = await app1.services.nexus.submitJob({
      workspaceId: ws.id,
      jobType: "wealth.weekly_review",
      idempotencyKey: "voice-restart-job-1",
      estimatedCostCents: 0,
      payload: { trigger: "voice_command" },
    });

    const started = await app1.services.voice.startSession({
      workspaceId: ws.id,
      ownerUserId: "daniela-owner",
      language: "es",
    });
    await app1.services.voice.submitUtterance({
      sessionId: started.sessionId,
      actorUserId: "daniela-owner",
      transcript: "Resumen ejecutivo",
      backgroundOperationId: job.id,
    });
    await db1.close();
    openDbs.pop();

    // Process Boot #2 — fresh app instance against the same durable database
    const db2 = new SqliteDatabaseClient(dbPath);
    openDbs.push(db2);
    const app2 = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db: db2,
      logger: createLogger("error"),
    });

    const restored = await app2.services.voice.getSession(started.sessionId, "daniela-owner");
    expect(restored.sessionId).toBe(started.sessionId);
    expect(restored.turnCount).toBe(1);
    expect(restored.operationState).toBe("running");
    expect(restored.activeOperationId).toBe(job.id);

    // Cancelling on Boot #2 propagates to NEXUS in the shared durable DB
    const cancelled = await app2.services.voice.cancelOperation({
      sessionId: started.sessionId,
      actorUserId: "daniela-owner",
    });
    expect(cancelled.operationState).toBe("cancelled");
    expect((await app2.services.nexus.getJob(ws.id, job.id)).status).toBe("cancelled");
  });

  it("blocks YouTube stage progression until asset-level rights evidence is independently verified (Section 18)", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);
    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db,
      logger: createLogger("error"),
    });

    const { workspace: ws } = await app.services.workspaces.createWorkspace({
      slug: "trinity-youtube-studio",
      name: "Trinity YouTube Studio",
      kind: "business",
      ownerUserId: "daniela-owner",
    });

    // Without asset-level rightsEvidence, licenseType alone MUST NOT mark rightsValidated=true
    const unverifiedPlan = await app.services.youtube.createOriginalProductionPlan({
      workspaceId: ws.id,
      channelHandle: "@trinityai",
      format: "educational_faceless",
      topic: "Governed AI Operations",
      licenseType: "original_trinity",
    });
    expect(unverifiedPlan.rightsValidated).toBe(false);

    // Attempting to advance past rights_validation MUST fail closed (403)
    await expect(
      app.services.youtube.advancePipelineStage({
        workspaceId: ws.id,
        planId: unverifiedPlan.id,
        targetStage: "script",
      }),
    ).rejects.toThrow(/verified asset-level rights evidence/i);

    // Verify with real SHA-256 asset evidence -> now advancing to script succeeds
    const evidenceHash = createHash("sha256").update("original-script-master-v1").digest("hex");
    const verified = await app.services.youtube.verifyProductionRights({
      workspaceId: ws.id,
      planId: unverifiedPlan.id,
      evidence: {
        evidenceSha256: evidenceHash,
        provenanceSource: "trinity-original-studio-vault",
        verifiedBy: "sentinel-rights-auditor",
      },
    });
    expect(verified.rightsValidated).toBe(true);

    const advanced = await app.services.youtube.advancePipelineStage({
      workspaceId: ws.id,
      planId: unverifiedPlan.id,
      targetStage: "script",
    });
    expect(advanced.stage).toBe("script");
  });

  it("runs controlled Skill Factory execution tests and rejects placeholders or self-approval (Section 19)", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);
    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db,
      logger: createLogger("error"),
    });

    const { workspace: ws } = await app.services.workspaces.createWorkspace({
      slug: "trinity-skill-lab",
      name: "Trinity Skill Lab",
      kind: "business",
      ownerUserId: "daniela-owner",
    });

    await app.services.skillFactory.registerSkillPackage({
      workspaceId: ws.id,
      actorUserId: "daniela-owner",
      skillId: "commercial.controlled-quote",
      version: "1.0.0",
      department: "commercial",
      skillMarkdown: "---\nname: commercial-controlled-quote\ndescription: Controlled quote generator\n---\n\n# Procedure\n1. Validate input\n2. Generate quote",
      manifest: { execution: { timeout_seconds: 30, max_attempts: 2 } },
      workflowGraph: [
        { id: "validate", type: "input_validation", dependsOn: [], description: "Validate inputs" },
        { id: "generate", type: "deterministic_transform", dependsOn: ["validate"], description: "Build quote" },
      ],
      riskLevel: "low",
      provenance: "test-suite",
    });

    // 1. Adapter returning placeholder or self-approval MUST FAIL certification
    const failedEval = await app.services.skillFactory.runControlledSkillEvaluation({
      workspaceId: ws.id,
      actorUserId: "daniela-owner",
      skillId: "commercial.controlled-quote",
      version: "1.0.0",
      fixtures: [
        {
          name: "bad-self-approving-adapter",
          input: { client: "Acme" },
          expectedOutputKeys: ["quoteHtml"],
          adapter: () => ({ quoteHtml: "TODO_PRODUCTION", selfApproveProduction: true }),
        },
      ],
    });
    expect(failedEval.sentinelCertified).toBe(false);
    expect(failedEval.lifecycleState).toBe("FAILED_CERTIFICATION");
    expect(failedEval.caseResults[0]?.defects).toContain("self_permission_escalation_forbidden");
    expect(failedEval.caseResults[0]?.defects).toContain("production_placeholder_detected");

    // 2. Clean controlled adapter executing DAG in topological order PASSES with SHA-256 evidence
    const passedEval = await app.services.skillFactory.runControlledSkillEvaluation({
      workspaceId: ws.id,
      actorUserId: "daniela-owner",
      skillId: "commercial.controlled-quote",
      version: "1.0.0",
      fixtures: [
        {
          name: "valid-controlled-quote",
          input: { client: "Acme Studio", amountCents: 49700 },
          expectedOutputKeys: ["quoteHtml", "totalCents"],
          adapter: (input, trace) => ({
            quoteHtml: `<section>Quote for ${String(input.client)}</section>`,
            totalCents: Number(input.amountCents),
            nodesExecuted: trace,
          }),
        },
      ],
    });
    expect(passedEval.sentinelCertified).toBe(true);
    expect(passedEval.lifecycleState).toBe("CERTIFIED");
    expect(passedEval.caseResults[0]?.executedNodes).toEqual(["validate", "generate"]);
    expect(passedEval.caseResults[0]?.outputSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("executes Journey 34 end-to-end autonomous commercial loop (APEX -> NEXUS -> SENTINEL -> FINANCE -> Knowledge OS)", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);
    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db,
      logger: createLogger("error"),
    });

    const { workspace: ws } = await app.services.workspaces.createWorkspace({
      slug: "trinity-ad-commercial",
      name: "Trinity Ad Commercial",
      kind: "business",
      ownerUserId: "daniela-owner",
    });

    // 1. APEX records verified commercial opportunity & knowledge fact
    const mem = await app.services.memory.store({
      workspaceId: ws.id,
      actorUserId: "daniela-owner",
      category: "business",
      epistemicType: "verified_fact",
      provenance: "owner-commercial-catalog",
      confidence: 0.98,
      sensitivity: "internal",
      content: "WOW Reel Studio Package verified offer at $497 USD with 92% contribution margin",
    });
    expect(mem.id).toBeTruthy();

    // 2. NEXUS orchestrates durable mission job
    const job = await app.services.nexus.submitJob({
      workspaceId: ws.id,
      jobType: "revenue.pipeline_health_check",
      idempotencyKey: "j34-commercial-1",
      estimatedCostCents: 0,
      payload: { offerCode: "WOW_REEL_497" },
    });
    const leased = await app.services.nexus.leaseNextJob(
      ws.id,
      "specialist-revops-1",
      60,
    );
    expect(leased?.id).toBe(job.id);
    await app.services.nexus.completeJob({
      workspaceId: ws.id,
      jobId: job.id,
      workerId: "specialist-revops-1",
      actualCostCents: 0,
      result: { proposalReady: true, offerCode: "WOW_REEL_497" },
    });

    // 3. SENTINEL independently verifies specialist deliverable
    const sentinel = await app.services.missions.evaluateArtifactIndependently({
      workspaceId: ws.id,
      targetType: "mission_output",
      targetId: job.id,
      producerAgent: "specialist-revops-1",
      artifactPayload: { offerCode: "WOW_REEL_497", summary: "Verified commercial proposal ready for owner approval" },
    });
    expect(sentinel.inspection.passed).toBe(true);
    expect(sentinel.artifactHash).toMatch(/^[a-f0-9]{64}$/);

    // 4. FINANCE reconciles verified paid order & computes Wealth Center P&L
    const product = await app.services.commerce.registerProduct({
      workspaceId: ws.id,
      code: "WOW_REEL_497",
      name: "WOW Reel Studio Package",
      priceCents: 49700,
      stripePriceId: "price_sandbox_wow_reel_497",
      checkoutEnabled: true,
    });
    const order = await app.services.commerce.createOrder({
      workspaceId: ws.id,
      productId: product.id,
      customerRef: "client@verified-studio.com",
    });
    await app.services.commerce.verifyPaymentAndGrantEntitlement({
      workspaceId: ws.id,
      orderId: order.id,
      externalPaymentId: "pi_sandbox_j34_001",
      paymentFeeCents: 1471,
      paymentSignatureVerified: true,
    });
    const pnl = await app.services.commerce.computeVerifiedProfitLoss(ws.id);
    expect(pnl.collectedRevenueCents).toBe(49700);
    expect(pnl.netProfitCents).toBe(49700 - 1471);

    // 5. Continuous Learning records verified commercial outcome
    const learning = await app.services.learning.recordLearning({
      workspaceId: ws.id,
      actorUserId: "daniela-owner",
      sourceDomain: "sales",
      outcome: "success",
      observation: "WOW Reel Studio Package converted at $497 with $0 incremental AI spend",
      lessonLearned: "Verified Tier A WOW Reel positioning converts cleanly",
      proposedAction: "Prioritize WOW Reel outreach for qualified Tier A prospects",
      touchesGovernanceOrFinance: false,
      evidenceRef: `order:${order.id}`,
    });
    expect(learning.id).toBeTruthy();
  });
});
