import { describe, expect, it } from "vitest";
import {
  AuthPrincipalSchema,
  AutonomyLevelSchema,
  CONTRACT_SCHEMA_VERSION,
  EmergencyControlScopeSchema,
  HealthLiveResponseSchema,
  HealthReadyResponseSchema,
  HermesChannelSchema,
  MemoryRecordSchema,
  MissionContractSchema,
  PublicErrorEnvelopeSchema,
  QualityInspectionContractSchema,
} from "@triapp/contracts";

/**
 * Part 06 Section 10: Automated Contract Compatibility & Non-Breaking Schema Tests.
 * Fails immediately if a required field is removed, renamed, or an enum shrinks incompatibly.
 */
describe("Part 06 Section 10 — Contract Compatibility & Backward-Compatibility Guards", () => {
  it("preserves backward compatibility of HealthLive, HealthReady, AuthPrincipal, and PublicErrorEnvelope contracts", () => {
    const live = HealthLiveResponseSchema.parse({
      status: "ok",
      service: "triapp-api",
      version: "0.1.0",
      uptimeSeconds: 42,
      timestamp: "2026-12-18T19:00:00.000Z",
    });
    expect(live.status).toBe("ok");

    const ready = HealthReadyResponseSchema.parse({
      status: "ready",
      service: "triapp-api",
      version: "0.1.0",
      timestamp: "2026-12-18T19:00:00.000Z",
      checks: {
        database: { status: "up", engine: "postgres", latencyMs: 12 },
      },
    });
    expect(ready.checks.database.status).toBe("up");

    const principal = AuthPrincipalSchema.parse({
      userId: "owner-1",
      tokenId: "jti-1",
      issuer: "trinity-rebirth",
      audience: "trinity-api",
      issuedAt: 1700000000,
      expiresAt: 1700000900,
    });
    expect(principal.userId).toBe("owner-1");

    const err = PublicErrorEnvelopeSchema.parse({
      error: {
        code: "RATE_LIMITED",
        message: "Too many requests",
        requestId: "req-1",
        retryable: true,
      },
    });
    expect(err.error.code).toBe("RATE_LIMITED");
    expect(err.error.retryable).toBe(true);
  });

  it("locks required enums and versioned fields for Mission, SENTINEL QualityInspection, Memory, Hermes, and EmergencyControl contracts", () => {
    expect(CONTRACT_SCHEMA_VERSION).toBe(1);
    expect(AutonomyLevelSchema.parse(0)).toBe(0);
    expect(AutonomyLevelSchema.parse(5)).toBe(5);
    expect(() => AutonomyLevelSchema.parse(6)).toThrow();

    for (const ch of ["email", "sms", "push", "webhook"] as const) {
      expect(HermesChannelSchema.parse(ch)).toBe(ch);
    }

    for (const scope of [
      "global_paid_execution",
      "global_external_comms",
      "global_autonomous_missions",
      "workspace",
      "project",
      "agent",
      "provider",
    ] as const) {
      expect(EmergencyControlScopeSchema.parse(scope)).toBe(scope);
    }

    const mission = MissionContractSchema.parse({
      schemaVersion: 1,
      id: "m-1",
      workspaceId: "ws-1",
      projectId: "proj-1",
      objective: "Launch Trinity To Start",
      priority: "high",
      autonomyLevel: 2,
      budgetCapCents: 500,
      status: "proposed",
      stopConditions: ["daily_budget_exhausted"],
      createdAt: "2026-12-18T19:00:00.000Z",
    });
    expect(mission.budgetCapCents).toBe(500);

    const inspection = QualityInspectionContractSchema.parse({
      schemaVersion: 1,
      id: "qi-1",
      workspaceId: "ws-1",
      targetType: "creative_asset",
      targetId: "asset-1",
      inspector: "SENTINEL",
      passed: true,
      criticalDefects: [],
      evidenceSummary: "Verified product fidelity",
      inspectedAt: "2026-12-18T19:00:00.000Z",
    });
    expect(inspection.inspector).toBe("SENTINEL");

    const mem = MemoryRecordSchema.parse({
      schemaVersion: 1,
      id: "mem-1",
      workspaceId: "ws-1",
      category: "executive",
      epistemicType: "verified_fact",
      provenance: "owner_direct",
      confidence: 1,
      sensitivity: "owner_private",
      content: "USD $5/day prepaid ceiling",
      archived: false,
      createdAt: "2026-12-18T19:00:00.000Z",
    });
    expect(mem.sensitivity).toBe("owner_private");
  });
});
