import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { BudgetPolicyError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { Logger } from "../../logging/logger.js";
import type { CanonicalModelGateway, ModelTaskTier } from "../providers/model-gateway.js";
import type { ToolGateway } from "../tools/tool-gateway.js";
import type { AgentManifestRegistry } from "./agent-registry.js";

export interface AgentRunRequest {
  agentId: string;
  workspaceId: string;
  actorUserId: string;
  objective: string;
  idempotencyKey: string;
  tier?: ModelTaskTier;
  maxTurns?: number;
  maxCostCents?: number;
  approvalId?: string;
  approvedByOwner?: boolean;
  prepaidWalletVerified?: boolean;
  correlationId?: string;
  /** Wall-clock ceiling for the whole run (bounded loop, AGENTS rule 9). */
  deadlineMs?: number;
}

export interface AgentRunEvidence {
  turn: number;
  kind: "model" | "tool" | "final" | "blocked";
  detail: string;
  costCents: number;
  evidenceId?: string | null;
}

interface ModelAction {
  type: "final" | "tool";
  text?: string;
  toolId?: string;
  input?: unknown;
}

function parseAction(text: string): ModelAction {
  const trimmed = text.trim();
  const jsonText = trimmed.startsWith("{") ? trimmed
    : trimmed.match(/\{[\s\S]*\}/)?.[0];
  if (jsonText) {
    try {
      const parsed = JSON.parse(jsonText) as Record<string, unknown>;
      if (parsed.type === "tool" && typeof parsed.toolId === "string") {
        return { type: "tool", toolId: parsed.toolId, input: parsed.input ?? {} };
      }
      if (parsed.type === "final" && typeof parsed.text === "string") {
        return { type: "final", text: parsed.text };
      }
    } catch { /* fall through to plain final */ }
  }
  return { type: "final", text: trimmed };
}

/**
 * Bounded governed agent loop (B-001). Model proposes JSON actions; only
 * manifest-allowlisted + registered tools execute, through ToolGateway
 * (role/emergency/approval/budget/evidence). Hard turn + cost ceilings.
 * Without a verified model catalog the gateway fails closed — no fake run.
 */
export class GovernedAgentRuntime {
  private readonly agents: AgentManifestRegistry;
  private readonly tools: ToolGateway;
  private readonly gateway: CanonicalModelGateway;
  private readonly db: DatabaseClient | undefined;
  private readonly logger: Logger | undefined;
  private readonly promptHints: ((workspaceId: string, actorUserId: string) => Promise<string[]>) | undefined;

  public constructor(deps: {
    agents: AgentManifestRegistry;
    tools: ToolGateway;
    gateway: CanonicalModelGateway;
    db?: DatabaseClient;
    logger?: Logger;
    /** Closed learning loop (B-009): applied prompt_hint adjustments. */
    promptHints?: (workspaceId: string, actorUserId: string) => Promise<string[]>;
  }) {
    this.agents = deps.agents;
    this.tools = deps.tools;
    this.gateway = deps.gateway;
    this.db = deps.db;
    this.logger = deps.logger;
    this.promptHints = deps.promptHints;
  }

  public readiness(): {
    status: "ready" | "blocked_not_configured";
    registeredTools: string[];
    modelGateway: ReturnType<CanonicalModelGateway["readiness"]>;
    agents: Array<{ agentId: string; allowedTools: string[]; blockedTools: string[] }>;
  } {
    const gw = this.gateway.readiness();
    return {
      status: gw.status === "ready" ? "ready" : "blocked_not_configured",
      registeredTools: this.tools.listTools().map((t) => t.toolId),
      modelGateway: gw,
      agents: this.agents.list().map((a) => ({
        agentId: a.agentId,
        allowedTools: a.toolAllowlist.filter((t) => this.tools.hasTool(t)),
        blockedTools: a.toolAllowlist.filter((t) => !this.tools.hasTool(t)),
      })),
    };
  }

  public async run(request: AgentRunRequest): Promise<{
    runId: string; agentId: string; status: "completed" | "blocked";
    finalText: string; turnsUsed: number; totalCostCents: number;
    evidence: AgentRunEvidence[]; correlationId: string;
  }> {
    const manifest = this.agents.get(request.agentId);
    if (!request.objective.trim() || !request.idempotencyKey.trim()) {
      throw new ValidationError("objective and idempotencyKey are required");
    }
    const maxTurns = Math.max(1, Math.min(request.maxTurns ?? manifest.maxTurns, manifest.maxTurns, 25));
    const maxCost = Math.max(0, Math.min(request.maxCostCents ?? manifest.maxCostCentsPerRun,
      manifest.maxCostCentsPerRun, 500));
    const correlationId = request.correlationId ?? randomUUID();
    const runId = randomUUID();
    const evidence: AgentRunEvidence[] = [];
    let totalCost = 0;
    const hints = this.promptHints
      ? (await this.promptHints(request.workspaceId, request.actorUserId).catch(() => [])).slice(0, 5)
      : [];
    let transcript = `Objective: ${request.objective.trim()}\nAllowed tools: ${manifest.toolAllowlist.join(", ") || "(none)"}`
      + (hints.length ? `\nApplied learning hints (owner-approved): ${hints.map((h) => h.slice(0, 300)).join(" | ")}` : "")
      + `\nRespond ONLY with JSON: {"type":"final","text":"..."} or {"type":"tool","toolId":"...","input":{...}}`;
    const deadlineAt = Date.now() + Math.max(1000, Math.min(request.deadlineMs ?? 120000, 600000));
    const toolCallCounts = new Map<string, number>();

    const finish = async (status: "completed" | "blocked", finalText: string, turns: number) => {
      if (this.db) {
        const hash = createHash("sha256").update(JSON.stringify({ runId, evidence, finalText })).digest("hex");
        await this.db.query(
          `INSERT INTO execution_traces
            (id, workspace_id, project_id, agent_id, capability_id, status, cost_cents,
             duration_ms, error_classification, evidence_ref, recorded_at)
           VALUES ($1,$2,NULL,$3,'agent.governed_run',$4,$5,0,$6,$7,$8)`,
          [runId, request.workspaceId, request.agentId,
           status === "completed" ? "completed" : "blocked", totalCost,
           status === "blocked" ? "AGENT_RUN_BLOCKED" : null,
           `sha256:${hash}`, new Date().toISOString()],
        ).catch(() => undefined);
      }
      this.logger?.info("agent_run_finished", { correlationId, runId, agentId: request.agentId,
        status, turnsUsed: turns, totalCostCents: totalCost });
      return { runId, agentId: request.agentId, status, finalText, turnsUsed: turns,
        totalCostCents: totalCost, evidence, correlationId };
    };

    for (let turn = 1; turn <= maxTurns; turn += 1) {
      if (Date.now() > deadlineAt) {
        evidence.push({ turn, kind: "blocked", detail: "run deadline exceeded", costCents: 0 });
        return finish("blocked", "Bounded loop halted: run deadline exceeded", turn);
      }
      const remaining = maxCost - totalCost;
      let modelResult;
      try {
        modelResult = await this.gateway.execute({
          workspaceId: request.workspaceId,
          idempotencyKey: `${request.idempotencyKey}:turn:${turn}`,
          tier: request.tier ?? "routine",
          requireTools: false,
          maxCostCents: remaining,
          maxOutputTokens: 1024,
          prompt: transcript.slice(-12000),
          prepaidWalletVerified: request.prepaidWalletVerified ?? false,
          correlationId,
        });
      } catch (error) {
        evidence.push({ turn, kind: "blocked",
          detail: error instanceof Error ? error.message : String(error), costCents: 0 });
        if (error instanceof PolicyBlockedError || error instanceof BudgetPolicyError) {
          return finish("blocked", `Blocked: ${error.message}`, turn);
        }
        throw error;
      }
      totalCost += modelResult.actualCostCents;
      evidence.push({ turn, kind: "model",
        detail: `${modelResult.provider}/${modelResult.modelId} costSource=${modelResult.costSource}`,
        costCents: modelResult.actualCostCents });
      if (totalCost > maxCost) {
        return finish("blocked", "Budget ceiling exceeded; run halted", turn);
      }
      const action = parseAction(modelResult.text);
      if (action.type === "final" && !(action.text ?? "").trim()) {
        evidence.push({ turn, kind: "blocked", detail: "model returned empty final", costCents: 0 });
        return finish("blocked", "Model returned an empty final answer; not a fake success", turn);
      }
      if (action.type === "final") {
        evidence.push({ turn, kind: "final", detail: "model final", costCents: 0 });
        return finish("completed", action.text ?? "", turn);
      }
      const toolId = action.toolId ?? "";
      if (!manifest.toolAllowlist.includes(toolId)) {
        evidence.push({ turn, kind: "blocked", detail: `tool not in manifest allowlist: ${toolId}`, costCents: 0 });
        return finish("blocked", `Tool "${toolId}" is not allowlisted for ${request.agentId}`, turn);
      }
      if (!this.tools.hasTool(toolId)) {
        evidence.push({ turn, kind: "blocked", detail: `tool not registered: ${toolId}`, costCents: 0 });
        return finish("blocked", `Tool "${toolId}" is allowlisted but not registered/configured; fail-closed`, turn);
      }
      const callKey = `${toolId}:${JSON.stringify(action.input ?? {})}`;
      const repeats = (toolCallCounts.get(callKey) ?? 0) + 1;
      toolCallCounts.set(callKey, repeats);
      if (repeats > 2) {
        evidence.push({ turn, kind: "blocked", detail: `repeated identical tool call: ${toolId}`, costCents: 0 });
        return finish("blocked", `Loop detected: identical ${toolId} call repeated ${repeats} times`, turn);
      }
      try {
        const toolResult = await this.tools.invoke({
          toolId, workspaceId: request.workspaceId, actorUserId: request.actorUserId,
          agentId: request.agentId,
          idempotencyKey: `${request.idempotencyKey}:tool:${turn}`,
          ...(request.approvalId !== undefined ? { approvalId: request.approvalId } : {}),
          approvedByOwner: request.approvedByOwner ?? false,
          prepaidWalletVerified: request.prepaidWalletVerified ?? false,
          input: action.input ?? {},
        });
        totalCost += toolResult.actualCostCents;
        evidence.push({ turn, kind: "tool", detail: toolId,
          costCents: toolResult.actualCostCents, evidenceId: toolResult.evidenceId });
        if (totalCost > maxCost) return finish("blocked", "Budget ceiling exceeded after tool; run halted", turn);
        transcript += `\nTool ${toolId} result: ${JSON.stringify(toolResult.output).slice(0, 4000)}`;
      } catch (error) {
        evidence.push({ turn, kind: "blocked",
          detail: error instanceof Error ? error.message : String(error), costCents: 0 });
        return finish("blocked", `Tool "${toolId}" blocked: ${error instanceof Error ? error.message : String(error)}`, turn);
      }
    }
    evidence.push({ turn: maxTurns, kind: "blocked", detail: "max turns reached", costCents: 0 });
    return finish("blocked", `Bounded loop halted at maxTurns=${maxTurns} without final answer`, maxTurns);
  }
}
