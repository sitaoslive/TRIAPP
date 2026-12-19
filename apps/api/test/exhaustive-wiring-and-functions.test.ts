import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { runBusinessDigitalTwinSimulation } from "../src/modules/intelligence/business-digital-twin.js";

const TEST_SECRET = "test-secret-for-trinity-exhaustive-wiring-function-tests-32chars";

describe("Exhaustive Function-Level Coverage, Restart Persistence & Edge-Case Invariants", () => {
  const tempDirs: string[] = [];
  const openDbs: SqliteDatabaseClient[] = [];

  afterEach(async () => {
    for (const db of openDbs.splice(0)) {
      await db.close();
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("persists GHL sync mappings, YouTube plans, Persistent Goals & Knowledge Graph edges across full process restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "triapp-restart-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "durable.sqlite");

    // Process Boot #1
    const db1 = new SqliteDatabaseClient(dbPath);
    await applyCoreSchema(db1);
    const app1 = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db: db1,
      logger: createLogger("error"),
    });

    const ws = (
      await app1.services.workspaces.createWorkspace({
        slug: "durable-ws",
        name: "Durable Restart HQ",
        ownerUserId: "daniela",
      })
    ).workspace;

    const syncRec = await app1.services.ghlSync.recordSyncMapping({
      workspaceId: ws.id,
      locationId: "loc_durable",
      entityType: "opportunity",
      internalEntityId: "opp-1",
      externalEntityId: "ghl-opp-99",
      sourceOfTruth: "ghl",
      verifiedReadAfterWrite: false,
      incomingVersion: 2,
    });
    expect(syncRec.syncStatus).toBe("pending_verification");
    expect(syncRec.lastVerifiedAt).toBeNull();
    expect(syncRec.payloadChecksum).toHaveLength(64);

    // Stale version conflict check (incoming 1 < current 2)
    const conflictRec = await app1.services.ghlSync.recordSyncMapping({
      workspaceId: ws.id,
      locationId: "loc_durable",
      entityType: "opportunity",
      internalEntityId: "opp-1",
      externalEntityId: "ghl-opp-99",
      sourceOfTruth: "ghl",
      verifiedReadAfterWrite: true,
      incomingVersion: 1,
    });
    expect(conflictRec.syncStatus).toBe("conflict");
    expect(conflictRec.conflictState).toContain("stale_version_conflict");

    await app1.services.youtube.createOriginalProductionPlan({
      workspaceId: ws.id,
      channelHandle: "@trinitydurable",
      format: "educational_faceless",
      topic: "How AI Governance Works",
      licenseType: "original_trinity",
    });

    await app1.services.goalAutonomy.createGoal({
      workspaceId: ws.id,
      businessObjective: "Reach first verified profitable sale",
      targetOutcome: "1 verified Stripe checkout",
      currentBaseline: "$0",
      successMetric: "verified_orders >= 1",
      priority: "critical",
      autonomyLevel: "L2_EXECUTE_INTERNAL",
      dependencies: ["stripe_sandbox"],
      nextAction: "Verify checkout",
    });

    await app1.services.contextCompiler.linkEntities({
      workspaceId: ws.id,
      fromType: "product",
      fromId: "prod-tts",
      relation: "sold_through",
      toType: "offer",
      toId: "offer-tts-13",
    });

    await db1.close();

    // Process Boot #2 (fresh application instance against the same durable database)
    const db2 = new SqliteDatabaseClient(dbPath);
    openDbs.push(db2);
    const app2 = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db: db2,
      logger: createLogger("error"),
    });

    const syncsAfterRestart = await app2.services.ghlSync.listWorkspaceSyncRecords(ws.id);
    expect(syncsAfterRestart).toHaveLength(1);
    expect(syncsAfterRestart[0]?.internalEntityId).toBe("opp-1");

    const plansAfterRestart = await app2.services.youtube.listWorkspacePlans(ws.id);
    expect(plansAfterRestart).toHaveLength(1);
    expect(plansAfterRestart[0]?.channelHandle).toBe("@trinitydurable");

    const goalsAfterRestart = await app2.services.goalAutonomy.listWorkspaceGoals(ws.id);
    expect(goalsAfterRestart).toHaveLength(1);
    expect(goalsAfterRestart[0]?.businessObjective).toBe("Reach first verified profitable sale");

    const edgesAfterRestart = await app2.services.contextCompiler.queryGraphByTarget({
      workspaceId: ws.id,
      toType: "offer",
      toId: "offer-tts-13",
    });
    expect(edgesAfterRestart).toHaveLength(1);
    expect(edgesAfterRestart[0]?.fromId).toBe("prod-tts");
  });

  it("enforces complete L0–L4 autonomy matrix, quiet-hour attention triage, verified prepaid wallet registry, unprofitable twin rejection & commit-stale release gate", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);

    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db,
      logger: createLogger("error"),
    });

    const ws = (
      await app.services.workspaces.createWorkspace({
        slug: "invariants-ws",
        name: "Invariants HQ",
        ownerUserId: "daniela",
      })
    ).workspace;

    // 1. Full L0-L4 Autonomy Governance Matrix
    const ga = app.services.goalAutonomy;
    expect(() =>
      ga.authorizeAction({
        workspaceAutonomyLevel: "L0_OBSERVE",
        actionCategory: "autonomous_internal",
        hasValidStandingDelegation: false,
        hasExplicitOwnerApproval: false,
      }),
    ).toThrow(/observation\/preparation only/);

    expect(
      ga.authorizeAction({
        workspaceAutonomyLevel: "L2_EXECUTE_INTERNAL",
        actionCategory: "autonomous_internal",
        hasValidStandingDelegation: false,
        hasExplicitOwnerApproval: false,
      }).mode,
    ).toBe("autonomous_internal");

    expect(() =>
      ga.authorizeAction({
        workspaceAutonomyLevel: "L3_DELEGATED_EXTERNAL",
        actionCategory: "delegated_external",
        hasValidStandingDelegation: false,
        hasExplicitOwnerApproval: false,
      }),
    ).toThrow(/standing delegation/);

    expect(
      ga.authorizeAction({
        workspaceAutonomyLevel: "L3_DELEGATED_EXTERNAL",
        actionCategory: "delegated_external",
        hasValidStandingDelegation: true,
        hasExplicitOwnerApproval: false,
      }).mode,
    ).toBe("delegated_external");

    expect(() =>
      ga.authorizeAction({
        workspaceAutonomyLevel: "L4_CONTINUOUS_MANAGED",
        actionCategory: "approval_required",
        hasValidStandingDelegation: true,
        hasExplicitOwnerApproval: false,
      }),
    ).toThrow(/explicit owner approval/);

    expect(
      ga.authorizeAction({
        workspaceAutonomyLevel: "L1_PREPARE",
        actionCategory: "approval_required",
        hasValidStandingDelegation: false,
        hasExplicitOwnerApproval: true,
      }).mode,
    ).toBe("explicit_owner_approval");

    // 2. Executive Attention Manager Triage Matrix
    expect(ga.triageAttentionItem({ category: "routine_info", isQuietHours: false }).deliveryMode).toBe(
      "bundle_in_briefing",
    );
    expect(ga.triageAttentionItem({ category: "financial_issue", isQuietHours: true }).deliveryMode).toBe(
      "immediate_push",
    );
    expect(ga.triageAttentionItem({ category: "approval_needed", isQuietHours: false }).deliveryMode).toBe(
      "immediate_push",
    );

    // 3. Verified Prepaid Wallet Balance Registry overrides caller-supplied flag
    await app.services.financial.setPolicy({
      workspaceId: ws.id,
      prepaidOnly: true,
      dailyCapCents: 500,
      weeklyCapCents: 2000,
      monthlyCapCents: 5000,
    });
    app.services.financial.registerVerifiedPrepaidWallet("neokens", 150);
    expect(app.services.financial.getVerifiedPrepaidWalletBalance("neokens")).toBe(150);

    await expect(
      app.services.financial.reserveBudget({
        workspaceId: ws.id,
        idempotencyKey: "wallet-over-balance",
        provider: "neokens",
        estimatedCostCents: 200,
        prepaidWalletVerified: true, // caller claims true, but registered wallet only has 150¢!
      }),
    ).rejects.toThrow(/verified prepaid provider wallet/);

    const okWalletRes = await app.services.financial.reserveBudget({
      workspaceId: ws.id,
      idempotencyKey: "wallet-within-balance",
      provider: "neokens",
      estimatedCostCents: 100,
      prepaidWalletVerified: false, // verified wallet registry has 150¢ >= 100¢
    });
    expect(okWalletRes.status).toBe("held");

    // 4. Digital Twin rejects unprofitable unit economics
    expect(() =>
      runBusinessDigitalTwinSimulation({
        workspaceId: ws.id,
        offerName: "Unprofitable Offer",
        observedPriceCents: 1000,
        observedFulfillmentCostCents: 980,
        observedPaymentFeeBps: 500, // 50¢ fee -> -30¢ contribution
        monthlyFixedOverheadCents: 1000,
        assumedConversionRate: 0.05,
        assumedTrafficPerMonth: 1000,
        targetMonthlyNetProfitCents: 50000,
      }),
    ).toThrow(/Non-positive unit contribution/);

    // 5. Integrity Release Gate detects commit-stale certification evidence automatically
    await app.services.integrity.recordEvidence({
      workspaceId: ws.id,
      actorUserId: "daniela",
      capabilityId: "core.finance.global_governor",
      requirementId: "REQ-FIN-01",
      testId: "test-fin-01",
      environment: "sandbox",
      sourceCommit: "commit-old-111",
      verificationMethod: "sandbox_verification",
      result: "passed",
      evidenceRef: "apps/api/test/financial.test.ts",
    });
    const staleGate = await app.services.integrity.evaluateReleaseGate(
      ws.id,
      "daniela",
      new Date(),
      "commit-new-222",
    );
    const evGate = staleGate.checks.find((c) => c.gateId === "GATE-EVIDENCE-INTEGRITY");
    expect(evGate?.passed).toBe(false);
    expect(evGate?.detail).toContain("staleCommit=1");
  });
});
