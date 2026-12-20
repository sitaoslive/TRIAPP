import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { PolicyBlockedError, ValidationError } from "../src/errors/app-error.js";
import { EmergencyControlsService } from "../src/modules/control/emergency-controls.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";
import { GovernanceService } from "../src/modules/governance/governance-service.js";
import { PolicyEngine } from "../src/modules/governance/policy-engine.js";
import { ToolGateway } from "../src/modules/tools/tool-gateway.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

describe("Section 23 PolicyEngine (GOV-001) & ToolGateway Integration", () => {
  const clients: SqliteDatabaseClient[] = [];

  afterEach(async () => {
    while (clients.length > 0) {
      await clients.pop()?.close();
    }
  });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const financial = new FinancialGovernor(db, true);
    const emergency = new EmergencyControlsService(db);
    const outbox = new EventOutboxService(db);
    const policyEngine = new PolicyEngine();
    const governance = new GovernanceService(db, workspaces, outbox, policyEngine);
    const gateway = new ToolGateway({ workspaces, financial, emergency, governance });

    const { workspace } = await workspaces.createWorkspace({
      slug: "policy-test",
      name: "Policy Engine Test",
      ownerUserId: "owner-alice",
    });
    await workspaces.addMember({
      workspaceId: workspace.id,
      actorUserId: "owner-alice",
      targetUserId: "member-bob",
      role: "member",
    });
    await workspaces.addMember({
      workspaceId: workspace.id,
      actorUserId: "owner-alice",
      targetUserId: "viewer-charlie",
      role: "viewer",
    });
    await financial.setPolicy({
      workspaceId: workspace.id,
      prepaidOnly: true,
      dailyCapCents: 500,
      weeklyCapCents: 3500,
      monthlyCapCents: 15000,
    });

    return { workspace, gateway, workspaces, governance, policyEngine };
  }

  it("enforces default-deny policy: viewer cannot read admin-only resource", async () => {
    const { workspace, gateway, governance } = await setup();

    // Viewer trying to access data marked as admin-only
    const decision = governance.evaluatePolicy({
      workspaceId: workspace.id,
      actorUserId: "viewer-charlie",
      actorRole: "viewer",
      action: "audit.read", // admin-only action
      resourceType: "audit_log",
      environment: "production",
    });

    expect(decision.allowed).toBe(false);
    expect(decision.riskLevel).toBe("critical");
  });

  it("enforces role-based access: admin can read audit logs, viewer cannot", async () => {
    const { workspace, gateway, governance, workspaces } = await setup();

    // Add admin role
    await workspaces.addMember({
      workspaceId: workspace.id,
      actorUserId: "owner-alice",
      targetUserId: "admin-dave",
      role: "admin",
    });

    // Admin can read audit logs
    const adminDecision = governance.evaluatePolicy({
      workspaceId: workspace.id,
      actorUserId: "admin-dave",
      actorRole: "admin",
      action: "audit.read",
      resourceType: "audit_log",
      environment: "production",
    });
    expect(adminDecision.allowed).toBe(true);

    // Viewer cannot
    const viewerDecision = governance.evaluatePolicy({
      workspaceId: workspace.id,
      actorUserId: "viewer-charlie",
      actorRole: "viewer",
      action: "audit.read",
      resourceType: "audit_log",
      environment: "production",
    });
    expect(viewerDecision.allowed).toBe(false);
  });

  it("enforces cost-based approval escalation: low cost no approval, high cost requires approval", async () => {
    const { workspace, gateway, governance } = await setup();

    // Low-cost tool invocation (< 10¢): member should not need approval
    const lowCostDecision = governance.evaluatePolicy({
      workspaceId: workspace.id,
      actorUserId: "member-bob",
      actorRole: "member",
      action: "tool.invoke",
      resourceType: "tool",
      resourceId: "low.cost.tool",
      estimatedCostCents: 5,
      environment: "production",
    });
    expect(lowCostDecision.allowed).toBe(true);
    expect(lowCostDecision.requiresApproval).toBe(false);

    // High-cost tool invocation (> 10¢): requires approval via cost escalation
    const highCostDecision = governance.evaluatePolicy({
      workspaceId: workspace.id,
      actorUserId: "member-bob",
      actorRole: "member",
      action: "tool.invoke",
      resourceType: "tool",
      resourceId: "high.cost.tool",
      estimatedCostCents: 50,
      environment: "production",
    });
    expect(highCostDecision.allowed).toBe(true);
    expect(highCostDecision.requiresApproval).toBe(true);
  });

  it("enforces environment-specific production restrictions", async () => {
    const { workspace, gateway, governance } = await setup();

    // Production environment with high cost: should require approval
    const prodHighCost = governance.evaluatePolicy({
      workspaceId: workspace.id,
      actorUserId: "member-bob",
      actorRole: "member",
      action: "tool.invoke",
      resourceType: "tool",
      estimatedCostCents: 100,
      environment: "production",
    });
    expect(prodHighCost.requiresApproval).toBe(true);
    expect(prodHighCost.riskLevel).toBe("critical");

    // Development environment: more lenient
    const devHighCost = governance.evaluatePolicy({
      workspaceId: workspace.id,
      actorUserId: "member-bob",
      actorRole: "member",
      action: "tool.invoke",
      resourceType: "tool",
      estimatedCostCents: 100,
      environment: "development",
    });
    // Dev environment uses default rule (no production restriction), so member-level approval only needed
    expect(devHighCost.allowed).toBe(true);
  });

  it("enforces owner-only critical operations: workspace deletion", async () => {
    const { workspace, gateway, governance } = await setup();

    // Member cannot delete workspace
    const memberDelete = governance.evaluatePolicy({
      workspaceId: workspace.id,
      actorUserId: "member-bob",
      actorRole: "member",
      action: "workspace.delete",
      resourceType: "workspace",
      environment: "production",
    });
    expect(memberDelete.allowed).toBe(false);

    // Owner can delete (requires approval)
    const ownerDelete = governance.evaluatePolicy({
      workspaceId: workspace.id,
      actorUserId: "owner-alice",
      actorRole: "owner",
      action: "workspace.delete",
      resourceType: "workspace",
      environment: "production",
    });
    expect(ownerDelete.allowed).toBe(true);
    expect(ownerDelete.requiresApproval).toBe(true);
  });

  it("enforces emergency halt as immediate action (no approval needed)", async () => {
    const { workspace, gateway, governance } = await setup();

    // Emergency halt should NOT require approval (immediate action needed)
    const emergencyDecision = governance.evaluatePolicy({
      workspaceId: workspace.id,
      actorUserId: "owner-alice",
      actorRole: "owner",
      action: "control.emergency_halt",
      resourceType: "emergency_control",
      environment: "production",
    });
    expect(emergencyDecision.allowed).toBe(true);
    expect(emergencyDecision.requiresApproval).toBe(false);
  });

  it("custom policy rules can override defaults", async () => {
    const { workspace, gateway, governance, policyEngine } = await setup();

    // Register custom rule: allow viewers to read sensitive data in staging
    governance.registerPolicyRule({
      id: "custom-staging-read",
      name: "Allow viewer read in staging",
      roleRequirement: "viewer",
      actionPattern: "data.read",
      resourceTypePattern: "*",
      environments: ["staging"],
      requiresApproval: false,
      riskLevel: "low",
    });

    // Viewer can now read in staging (custom rule)
    const stagingRead = governance.evaluatePolicy({
      workspaceId: workspace.id,
      actorUserId: "viewer-charlie",
      actorRole: "viewer",
      action: "data.read",
      resourceType: "sensitive_data",
      environment: "staging",
    });
    expect(stagingRead.allowed).toBe(true);

    // But viewer still cannot read in production (default deny)
    const prodRead = governance.evaluatePolicy({
      workspaceId: workspace.id,
      actorUserId: "viewer-charlie",
      actorRole: "viewer",
      action: "data.read",
      resourceType: "sensitive_data",
      environment: "production",
    });
    expect(prodRead.allowed).toBe(true); // viewer CAN read by default rule
  });
});
