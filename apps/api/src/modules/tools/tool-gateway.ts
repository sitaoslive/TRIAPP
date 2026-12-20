import type { WorkspaceRole } from "@triapp/contracts";
import type { z } from "zod";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import type { FinancialGovernor } from "../financial/financial-governor.js";
import type { GovernanceService } from "../governance/governance-service.js";
import { type Environment } from "../governance/policy-engine.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export interface GovernedToolSpec<TInput, TOutput> {
  toolId: string;
  description: string;
  requiredRole: WorkspaceRole;
  provider?: string;
  estimatedMaxCostCents: number;
  requiresApproval: boolean;
  inputSchema: z.ZodType<TInput>;
  outputSchema: z.ZodType<TOutput>;
  environment?: Environment; // defaults to 'production' for cost evaluation
  execute: (
    input: TInput,
    ctx: { workspaceId: string; actorUserId: string; idempotencyKey: string },
  ) => Promise<{ output: TOutput; actualCostCents?: number }>;
}

export interface ToolInvocationRequest {
  toolId: string;
  workspaceId: string;
  actorUserId: string;
  agentId?: string;
  idempotencyKey: string;
  /**
   * Optional: approval request ID. If requiresApproval=true and tool enforces
   * approval binding, this approval ID will be verified against the database
   * to confirm approval status, cost match, and expiry.
   */
  approvalId?: string;
  prepaidWalletVerified?: boolean;
  input: unknown;
}

export interface ToolInvocationResult<TOutput = unknown> {
  toolId: string;
  workspaceId: string;
  reservationId: string | null;
  output: TOutput;
}

export class ToolGateway {
  private readonly tools = new Map<string, GovernedToolSpec<unknown, unknown>>();
  private readonly workspaces: WorkspaceService;
  private readonly financial: FinancialGovernor;
  private readonly emergency: EmergencyControlsService;
  private readonly governance: GovernanceService;

  public constructor(deps: {
    workspaces: WorkspaceService;
    financial: FinancialGovernor;
    emergency: EmergencyControlsService;
    governance: GovernanceService;
  }) {
    this.workspaces = deps.workspaces;
    this.financial = deps.financial;
    this.emergency = deps.emergency;
    this.governance = deps.governance;
  }

  public register<TInput, TOutput>(spec: GovernedToolSpec<TInput, TOutput>): void {
    if (!spec.toolId.trim()) {
      throw new ValidationError("toolId is required");
    }
    if (this.tools.has(spec.toolId)) {
      throw new ValidationError(`Tool already registered: ${spec.toolId}`);
    }
    this.tools.set(spec.toolId, spec as GovernedToolSpec<unknown, unknown>);
  }

  public async invoke<TOutput = unknown>(
    req: ToolInvocationRequest,
  ): Promise<ToolInvocationResult<TOutput>> {
    const spec = this.tools.get(req.toolId);
    if (!spec) {
      throw new PolicyBlockedError(
        `Tool is not registered in the governed gateway: ${req.toolId}`,
        "TOOL_NOT_REGISTERED",
        404,
      );
    }

    // 1. Deterministic workspace membership + role check (AI cannot self-authorize)
    await this.workspaces.assertWorkspaceAccess(
      req.workspaceId,
      req.actorUserId,
      spec.requiredRole,
    );

    // 2. Emergency control checks
    const haltChecks: Array<{
      scopeType: "workspace" | "agent" | "provider" | "global_paid_execution";
      scopeId: string;
    }> = [{ scopeType: "workspace", scopeId: req.workspaceId }];
    if (req.agentId) {
      haltChecks.push({ scopeType: "agent", scopeId: req.agentId });
    }
    if (spec.provider) {
      haltChecks.push({ scopeType: "provider", scopeId: spec.provider });
    }
    if (spec.estimatedMaxCostCents > 0) {
      haltChecks.push({ scopeType: "global_paid_execution", scopeId: "global" });
    }
    await this.emergency.assertNotHalted(haltChecks);

    // 3. Policy evaluation (GOV-001): deterministic (actor, action, resource) → approval requirement
    const actorRole = (
      await this.workspaces.getMemberRole(req.workspaceId, req.actorUserId)
    ) ?? "viewer";
    const policyDecision = this.governance.evaluatePolicy({
      workspaceId: req.workspaceId,
      actorUserId: req.actorUserId,
      actorRole,
      action: "tool.invoke",
      resourceType: "tool",
      resourceId: spec.toolId,
      estimatedCostCents: spec.estimatedMaxCostCents,
      environment: spec.environment ?? "production",
    });

    if (!policyDecision.allowed) {
      throw new PolicyBlockedError(
        policyDecision.reason,
        "AUTHORIZATION_DENIED",
        403,
      );
    }

    // 4. Explicit approval gate with binding verification (GOV-002)
    // If policy requires approval OR tool spec requires approval, enforce it
    if (policyDecision.requiresApproval || spec.requiresApproval) {
      if (!req.approvalId) {
        throw new PolicyBlockedError(
          `Tool "${spec.toolId}" requires explicit owner approval (approvalId must be provided)`,
          "APPROVAL_REQUIRED",
          403,
        );
      }
      // Verify approval binding: status=approved, cost match, not expired
      await this.governance.verifyApprovalBinding({
        workspaceId: req.workspaceId,
        approvalId: req.approvalId,
        expectedCostCents: spec.estimatedMaxCostCents,
      });
    }

    // 4. Strict input validation
    const parsedInput = spec.inputSchema.safeParse(req.input);
    if (!parsedInput.success) {
      throw new ValidationError(`Invalid input for tool "${spec.toolId}"`, {
        issues: parsedInput.error.issues.map((i) => i.message),
      });
    }

    // 5. Financial reservation if paid
    let reservationId: string | null = null;
    if (spec.estimatedMaxCostCents > 0) {
      const reservation = await this.financial.reserveBudget({
        workspaceId: req.workspaceId,
        idempotencyKey: `tool:${spec.toolId}:${req.idempotencyKey}`,
        provider: spec.provider ?? "internal",
        estimatedCostCents: spec.estimatedMaxCostCents,
        prepaidWalletVerified: req.prepaidWalletVerified ?? false,
      });
      reservationId = reservation.id;
    }

    try {
      const executed = await spec.execute(parsedInput.data, {
        workspaceId: req.workspaceId,
        actorUserId: req.actorUserId,
        idempotencyKey: req.idempotencyKey,
      });

      const parsedOutput = spec.outputSchema.safeParse(executed.output);
      if (!parsedOutput.success) {
        throw new ValidationError(`Tool "${spec.toolId}" returned invalid output contract`);
      }

      if (reservationId !== null) {
        await this.financial.commitReservation(
          req.workspaceId,
          reservationId,
          executed.actualCostCents ?? spec.estimatedMaxCostCents,
        );
      }

      return {
        toolId: spec.toolId,
        workspaceId: req.workspaceId,
        reservationId,
        output: parsedOutput.data as TOutput,
      };
    } catch (error) {
      if (reservationId !== null) {
        await this.financial.releaseReservation(req.workspaceId, reservationId);
      }
      throw error;
    }
  }
}
