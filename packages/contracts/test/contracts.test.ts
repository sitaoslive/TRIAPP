import { describe, expect, it } from "vitest";
import {
  AgentManifestSchema,
  ApprovalContractSchema,
  AssetContractSchema,
  AuthPrincipalSchema,
  BudgetPolicySchema,
  CapabilityContractSchema,
  DomainEventEnvelopeSchema,
  EmergencyControlRecordSchema,
  EntitlementContractSchema,
  ExecutionAttemptSchema,
  FinancialTransactionSchema,
  MemoryRecordSchema,
  MissionContractSchema,
  NotificationContractSchema,
  OrderContractSchema,
  ProductContractSchema,
  ProjectContractSchema,
  ProviderJobContractSchema,
  QualityInspectionContractSchema,
  TaskContractSchema,
  ToolDefinitionContractSchema,
  WorkspaceSchema,
} from "../src/index.js";

const ISO = "2026-12-18T12:00:00.000Z";

describe("Section 10: All 21 versioned domain contracts", () => {
  it("validates every canonical Section 10 contract cleanly", () => {
    expect(
      AuthPrincipalSchema.parse({
        userId: "u-1",
        tokenId: "t-1",
        issuer: "trinity-rebirth",
        audience: "trinity-api",
        issuedAt: 1700000000,
        expiresAt: 1700000900,
      }).userId,
    ).toBe("u-1");

    expect(
      WorkspaceSchema.parse({ id: "ws-1", slug: "atome-design", name: "Atomé Design", createdAt: ISO }).slug,
    ).toBe("atome-design");

    expect(
      ProjectContractSchema.parse({
        schemaVersion: 1,
        id: "proj-1",
        workspaceId: "ws-1",
        name: "Sculpture Series 01",
        objective: "Design modular 3D sculpture",
        status: "active",
        createdAt: ISO,
        updatedAt: ISO,
      }).status,
    ).toBe("active");

    expect(
      MissionContractSchema.parse({
        schemaVersion: 1,
        id: "mis-1",
        workspaceId: "ws-1",
        projectId: "proj-1",
        objective: "Deliver first verified profitable sale",
        priority: "critical",
        autonomyLevel: 2,
        budgetCapCents: 500,
        status: "approved",
        stopConditions: ["budget_exhausted"],
        createdAt: ISO,
      }).autonomyLevel,
    ).toBe(2);

    expect(
      TaskContractSchema.parse({
        schemaVersion: 1,
        id: "task-1",
        workspaceId: "ws-1",
        missionId: "mis-1",
        title: "Verify checkout",
        dependsOnTaskIds: [],
        assignedCapabilityId: "CAP-COMMERCE",
        status: "pending",
        createdAt: ISO,
      }).status,
    ).toBe("pending");

    expect(
      ExecutionAttemptSchema.parse({
        schemaVersion: 1,
        id: "exec-1",
        workspaceId: "ws-1",
        taskId: "task-1",
        workerId: "nexus-1",
        attemptNumber: 1,
        status: "started",
        startedAt: ISO,
        finishedAt: null,
        evidenceRef: null,
      }).attemptNumber,
    ).toBe(1);

    expect(
      AgentManifestSchema.parse({
        schemaVersion: 1,
        agentId: "sentinel",
        name: "SENTINEL",
        mission: "Independent verification",
        responsibility: "Block unverified releases",
        toolAllowlist: ["inspect.artifact"],
        maxAutonomyLevel: 2,
        maxCostCentsPerRun: 50,
        maxTurns: 10,
      }).agentId,
    ).toBe("sentinel");

    expect(
      ToolDefinitionContractSchema.parse({
        schemaVersion: 1,
        toolId: "research.apify",
        description: "Run governed research actor",
        requiredRole: "admin",
        estimatedMaxCostCents: 25,
        timeoutMs: 30000,
        requiresApproval: true,
        idempotent: true,
      }).toolId,
    ).toBe("research.apify");

    expect(
      CapabilityContractSchema.parse({
        schemaVersion: 1,
        capabilityId: "CAP-FIN-GOVERNOR",
        ownerComponent: "FINANCE",
        verificationState: "tested",
      }).ownerComponent,
    ).toBe("FINANCE");

    expect(
      MemoryRecordSchema.parse({
        schemaVersion: 1,
        id: "mem-1",
        workspaceId: "ws-1",
        category: "financial",
        epistemicType: "verified_fact",
        provenance: "stripe:ch_123",
        confidence: 1,
        sensitivity: "confidential",
        content: "Verified net settlement $13.00",
        createdAt: ISO,
      }).epistemicType,
    ).toBe("verified_fact");

    expect(
      AssetContractSchema.parse({
        schemaVersion: 1,
        id: "asset-1",
        workspaceId: "ws-1",
        projectId: "proj-1",
        mediaType: "video",
        storagePath: "private/ws-1/ad-01.mp4",
        sha256: "a".repeat(64),
        version: 1,
        createdAt: ISO,
      }).mediaType,
    ).toBe("video");

    expect(
      DomainEventEnvelopeSchema.parse({
        schemaVersion: 1,
        eventId: "evt-1",
        workspaceId: "ws-1",
        eventType: "payment.verified",
        occurredAt: ISO,
        payload: { orderId: "ord-1" },
      }).eventType,
    ).toBe("payment.verified");

    expect(
      ApprovalContractSchema.parse({
        schemaVersion: 1,
        id: "app-1",
        workspaceId: "ws-1",
        actionType: "publish.campaign",
        requestedBy: "apex",
        status: "pending",
        decidedBy: null,
        decidedAt: null,
        createdAt: ISO,
      }).status,
    ).toBe("pending");

    expect(
      BudgetPolicySchema.parse({
        workspaceId: "ws-1",
        prepaidOnly: true,
        dailyCapCents: 500,
        weeklyCapCents: 3500,
        monthlyCapCents: 15000,
        updatedAt: ISO,
      }).dailyCapCents,
    ).toBe(500);

    expect(
      FinancialTransactionSchema.parse({
        schemaVersion: 1,
        id: "tx-1",
        workspaceId: "ws-1",
        projectId: null,
        category: "settled_cash",
        amountCents: 1300,
        currency: "USD",
        externalRef: "stripe:pi_1",
        verified: true,
        occurredAt: ISO,
      }).amountCents,
    ).toBe(1300);

    expect(
      ProductContractSchema.parse({
        schemaVersion: 1,
        id: "prod-tts",
        workspaceId: "ws-1",
        code: "TRINITY_TO_START",
        name: "TRINITY TO START",
        priceCents: 1300,
        currency: "USD",
        checkoutEnabled: false,
        stripePriceId: null,
      }).priceCents,
    ).toBe(1300);

    expect(
      OrderContractSchema.parse({
        schemaVersion: 1,
        id: "ord-1",
        workspaceId: "ws-1",
        productId: "prod-tts",
        customerRef: "cust-1",
        amountCents: 1300,
        status: "payment_verified",
        externalPaymentId: "pi_1",
        createdAt: ISO,
      }).status,
    ).toBe("payment_verified");

    expect(
      EntitlementContractSchema.parse({
        schemaVersion: 1,
        id: "ent-1",
        workspaceId: "ws-1",
        orderId: "ord-1",
        productId: "prod-tts",
        customerRef: "cust-1",
        status: "active",
        grantedAt: ISO,
      }).status,
    ).toBe("active");

    expect(
      NotificationContractSchema.parse({
        schemaVersion: 1,
        id: "not-1",
        workspaceId: "ws-1",
        priority: "high",
        lockScreenTitle: "Approval required",
        deepLink: "tri://approvals/app-1",
        deduplicationKey: "app-1",
        createdAt: ISO,
      }).priority,
    ).toBe("high");

    expect(
      ProviderJobContractSchema.parse({
        schemaVersion: 1,
        id: "pjob-1",
        workspaceId: "ws-1",
        provider: "neokens",
        externalJobId: null,
        reservationId: "res-1",
        status: "queued",
        actualCostCents: null,
        createdAt: ISO,
      }).provider,
    ).toBe("neokens");

    expect(
      QualityInspectionContractSchema.parse({
        schemaVersion: 1,
        id: "qi-1",
        workspaceId: "ws-1",
        targetType: "software",
        targetId: "commit-eea572f",
        inspector: "SENTINEL",
        passed: true,
        criticalDefects: [],
        evidenceSummary: "29/29 tests passing, 0 static guard violations",
        inspectedAt: ISO,
      }).inspector,
    ).toBe("SENTINEL");

    expect(
      EmergencyControlRecordSchema.parse({
        scopeType: "global_paid_execution",
        scopeId: "global",
        halted: true,
        reason: "Owner emergency pause",
        updatedBy: "owner-1",
        updatedAt: ISO,
      }).halted,
    ).toBe(true);
  });

  it("rejects invalid autonomy levels and non-integer monetary values", () => {
    expect(() =>
      MissionContractSchema.parse({
        schemaVersion: 1,
        id: "m",
        workspaceId: "w",
        projectId: "p",
        objective: "x",
        priority: "high",
        autonomyLevel: 6,
        budgetCapCents: 100,
        status: "proposed",
        stopConditions: ["done"],
        createdAt: ISO,
      }),
    ).toThrow();

    expect(() =>
      FinancialTransactionSchema.parse({
        schemaVersion: 1,
        id: "t",
        workspaceId: "w",
        projectId: null,
        category: "settled_cash",
        amountCents: 12.5,
        currency: "USD",
        externalRef: "x",
        verified: true,
        occurredAt: ISO,
      }),
    ).toThrow();
  });
});

// businesses/ lane configs: isolation walls enforced in CI (config only).
import { join } from "node:path";
import {
  EXPECTED_IDS,
  loadBusinesses,
  validateBusinesses,
} from "../../../businesses/validate.mjs";

describe("businesses/ configs", () => {
  it("has exactly the sixteen isolated lanes, all valid", () => {
    const { errors, count } = validateBusinesses(join(process.cwd(), "businesses"));
    expect(errors).toEqual([]);
    expect(count).toBe(16);
    expect(EXPECTED_IDS).toHaveLength(16);
  });

  it("keeps paused lanes dormant and keywords uniquely owned", () => {
    const entries = loadBusinesses(join(process.cwd(), "businesses"));
    const keywords = entries
      .map((e) => e.cfg.isolation.keyword)
      .filter((k): k is string => k !== null);
    expect(new Set(keywords).size).toBe(keywords.length);
    for (const e of entries)
      if (e.cfg.status === "paused") expect(e.cfg.sales.enabled).toBe(false);
  });
});
