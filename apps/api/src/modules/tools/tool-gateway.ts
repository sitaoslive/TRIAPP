import { createHash, randomUUID } from "node:crypto";
import type { WorkspaceRole } from "@triapp/contracts";
import type { z } from "zod";
import type { DatabaseClient } from "../../db/types.js";
import { BudgetPolicyError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { Logger } from "../../logging/logger.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import { isAmbiguousProviderOutcome, type FinancialGovernor } from "../financial/financial-governor.js";
import type { GovernanceService } from "../governance/governance-service.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export interface GovernedToolSpec<TInput, TOutput> {
  toolId: string;
  description: string;
  requiredRole: WorkspaceRole;
  provider?: string;
  estimatedMaxCostCents: number;
  requiresApproval: boolean;
  /** Evidence classification; side-effecting tools must declare it. */
  riskLevel?: "read_only" | "write_internal" | "external_side_effect" | "financial";
  inputSchema: z.ZodType<TInput>;
  outputSchema: z.ZodType<TOutput>;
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
  /** C-007/C-008: single-use approval id; approvedByOwner boolean is test-sandbox only. */
  approvalId?: string;
  /** Approval binding target when it differs from the idempotency key
   * (agent runtime: deterministic per run+tool, known before the model
   * proposes the call, while idempotency stays per-turn). */
  approvalTargetId?: string;
  approvedByOwner?: boolean;
  prepaidWalletVerified?: boolean;
  input: unknown;
}

export interface ToolInvocationResult<TOutput = unknown> {
  toolId: string;
  workspaceId: string;
  reservationId: string | null;
  output: TOutput;
  actualCostCents: number;
  costSource: "verified_free" | "provider_reported" | "conservative_estimate";
  evidenceId: string | null;
  correlationId: string;
}

export class ToolGateway {
  private readonly tools = new Map<string, GovernedToolSpec<unknown, unknown>>();
  private readonly workspaces: WorkspaceService;
  private readonly financial: FinancialGovernor;
  private readonly emergency: EmergencyControlsService;
  private readonly db: DatabaseClient | undefined;
  private readonly logger: Logger | undefined;
  private readonly governance: GovernanceService | undefined;

  public constructor(deps: {
    workspaces: WorkspaceService;
    financial: FinancialGovernor;
    emergency: EmergencyControlsService;
    db?: DatabaseClient;
    logger?: Logger;
    governance?: GovernanceService;
  }) {
    this.workspaces = deps.workspaces;
    this.financial = deps.financial;
    this.emergency = deps.emergency;
    this.db = deps.db;
    this.logger = deps.logger;
    this.governance = deps.governance;
  }

  public listTools(): Array<{ toolId: string; description: string; estimatedMaxCostCents: number; requiresApproval: boolean; riskLevel: string }> {
    return [...this.tools.values()].map((t) => ({
      toolId: t.toolId, description: t.description,
      estimatedMaxCostCents: t.estimatedMaxCostCents, requiresApproval: t.requiresApproval,
      riskLevel: t.riskLevel ?? (t.requiresApproval ? "write_internal" : "read_only"),
    })).sort((a, b) => a.toolId.localeCompare(b.toolId));
  }

  public hasTool(toolId: string): boolean { return this.tools.has(toolId); }

  private async recordEvidence(params: {
    workspaceId: string; actorUserId: string; toolId: string;
    status: "succeeded" | "blocked" | "failed"; reservationId: string | null;
    input: unknown; output?: unknown; errorCode?: string; riskLevel?: string | undefined;
  }): Promise<string | null> {
    if (!this.db) return null;
    const id = randomUUID();
    const inputHash = createHash("sha256").update(JSON.stringify(params.input ?? null)).digest("hex");
    await this.db.query(
      `INSERT INTO tool_invocations
        (id, workspace_id, actor_id, tool_name, risk_level, status, reservation_id,
         input_hash, output_json, error_code, created_at)
       VALUES ($1,$2,$3,$4,$11,$5,$6,$7,$8,$9,$10)`,
      [id, params.workspaceId, params.actorUserId, params.toolId, params.status,
       params.reservationId, inputHash,
       params.output !== undefined ? JSON.stringify(params.output).slice(0, 8000) : null,
       params.errorCode ?? null, new Date().toISOString(), params.riskLevel ?? "write_internal"],
    ).catch(() => undefined);
    return id;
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

    // 3. Strict input validation (before approval consumption, so a
    // malformed call never burns a single-use approval)
    const parsedInput = spec.inputSchema.safeParse(req.input);
    if (!parsedInput.success) {
      throw new ValidationError(`Invalid input for tool "${spec.toolId}"`, {
        issues: parsedInput.error.issues.map((i) => i.message),
      });
    }

    // 4. C-008 approval gate: a consumable approval bound to this tool +
    // input. The caller boolean is honored ONLY in the test sandbox.
    // Assert (read-only) first so a malformed/unaffordable call never burns
    // the single-use approval; consume atomically after budget reservation,
    // immediately before execution.
    const approvalBinding = {
      workspaceId: req.workspaceId, approvalId: req.approvalId ?? "",
      actionType: `tool:${spec.toolId}`,
      targetId: req.approvalTargetId ?? req.idempotencyKey,
      payload: parsedInput.data, maxCostCents: spec.estimatedMaxCostCents,
    };
    if (spec.requiresApproval) {
      if (req.approvalId && this.governance) {
        await this.governance.assertApprovedForExecution(approvalBinding);
      } else if (!(req.approvedByOwner && process.env.NODE_ENV === "test")) {
        await this.recordEvidence({ workspaceId: req.workspaceId, actorUserId: req.actorUserId,
          toolId: spec.toolId, status: "blocked", reservationId: null, input: req.input,
          errorCode: "APPROVAL_REQUIRED", riskLevel: spec.riskLevel });
        throw new PolicyBlockedError(
          `Tool "${spec.toolId}" requires a consumable owner approval (approvalId)`,
          "APPROVAL_REQUIRED", 403);
      }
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
    if (spec.requiresApproval && req.approvalId && this.governance) {
      try {
        await this.governance.consumeApprovalForExecution({
          ...approvalBinding, consumedBy: req.actorUserId,
        });
      } catch (error) {
        if (reservationId !== null) {
          await this.financial.releaseReservation(req.workspaceId, reservationId).catch(() => undefined);
        }
        throw error;
      }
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

      let actualCostCents = 0;
      let costSource: "verified_free" | "provider_reported" | "conservative_estimate" = "verified_free";
      if (spec.estimatedMaxCostCents > 0) {
        if (executed.actualCostCents !== undefined) {
          if (!Number.isInteger(executed.actualCostCents) || executed.actualCostCents < 0
              || executed.actualCostCents > spec.estimatedMaxCostCents) {
            throw new BudgetPolicyError("Tool reported invalid/over-ceiling cost", "UNKNOWN_COST_BLOCKED");
          }
          actualCostCents = executed.actualCostCents;
          costSource = "provider_reported";
        } else {
          actualCostCents = spec.estimatedMaxCostCents;
          costSource = "conservative_estimate";
        }
      }
      if (reservationId !== null) {
        await this.financial.commitReservation(req.workspaceId, reservationId, actualCostCents);
      }
      const evidenceId = await this.recordEvidence({
        workspaceId: req.workspaceId, actorUserId: req.actorUserId, toolId: spec.toolId,
        status: "succeeded", reservationId, input: req.input, output: parsedOutput.data,
        riskLevel: spec.riskLevel,
      });
      this.logger?.info("tool_invocation", { correlationId: req.idempotencyKey, toolId: spec.toolId,
        workspaceId: req.workspaceId, actualCostCents, costSource, evidenceId });
      return {
        toolId: spec.toolId, workspaceId: req.workspaceId, reservationId,
        output: parsedOutput.data as TOutput, actualCostCents, costSource,
        evidenceId, correlationId: req.idempotencyKey,
      };
    } catch (error) {
      const ambiguous = isAmbiguousProviderOutcome(error)
        || error instanceof BudgetPolicyError || error instanceof PolicyBlockedError;
      if (reservationId !== null && !ambiguous) {
        await this.financial.releaseReservation(req.workspaceId, reservationId).catch(() => undefined);
      } // ambiguous/post-success: hold retained for SENTINEL reconciliation
      await this.recordEvidence({
        workspaceId: req.workspaceId, actorUserId: req.actorUserId, toolId: spec.toolId,
        status: "failed", reservationId, input: req.input,
        errorCode: error instanceof Error ? error.name : "UNKNOWN",
        riskLevel: spec.riskLevel,
      });
      throw error;
    }
  }
}
