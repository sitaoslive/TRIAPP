import type { SlashCommandEngine } from "../agent-manager/slash-commands.js";
import type { AgentManifestRegistry } from "../agents/agent-registry.js";
import type { CommerceAndFinancialLedger } from "../commerce/commerce-ledger.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import type { ScopedMemoryService } from "../memory/memory-service.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type JarvisIntent =
  | "EMERGENCY_PAUSE_PAID"
  | "QUERY_PROFIT_LOSS"
  | "QUERY_ACTIVE_AGENTS"
  | "QUERY_PERSONAL_PRIORITIES"
  | "SLASH_COMMAND"
  | "REQUIRES_LLM_PLANNING";

export interface JarvisCommandResult {
  intent: JarvisIntent;
  language: "es" | "en";
  workspaceId: string;
  executedDeterministically: boolean;
  summary: string;
  data: Record<string, unknown>;
}

/**
 * Prompt 03 Sections 12, 15, 57, 61: Bilingual (ES/EN) TRI / JARVIS Command Router.
 * Routes deterministic owner commands directly to authoritative backend services
 * without fabricating metrics or invoking unnecessary paid AI calls.
 */
export class JarvisCommandRouter {
  private readonly workspaces: WorkspaceService;
  private readonly emergency: EmergencyControlsService;
  private readonly commerce: CommerceAndFinancialLedger;
  private readonly agents: AgentManifestRegistry;
  private readonly memory: ScopedMemoryService;
  private readonly slashCommands: SlashCommandEngine | undefined;

  public constructor(deps: {
    workspaces: WorkspaceService;
    emergency: EmergencyControlsService;
    commerce: CommerceAndFinancialLedger;
    agents: AgentManifestRegistry;
    memory: ScopedMemoryService;
    slashCommands?: SlashCommandEngine;
  }) {
    this.workspaces = deps.workspaces;
    this.emergency = deps.emergency;
    this.commerce = deps.commerce;
    this.agents = deps.agents;
    this.memory = deps.memory;
    this.slashCommands = deps.slashCommands;
  }

  public async execute(params: {
    workspaceId: string;
    actorUserId: string;
    command: string;
  }): Promise<JarvisCommandResult> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const normalized = params.command.trim().toLowerCase();
    const isSpanish =
      /\b(pausa|cuanto|ganancia|agentes|prioridades|gastado|deten|todas|mis)\b/.test(normalized);
    const language: "es" | "en" = isSpanish ? "es" : "en";

    if (this.slashCommands && this.slashCommands.isSlashCommand(params.command)) {
      const result = await this.slashCommands.execute({
        workspaceId: params.workspaceId,
        actorUserId: params.actorUserId,
        rawCommand: params.command,
      });
      return {
        intent: "SLASH_COMMAND",
        language,
        workspaceId: params.workspaceId,
        executedDeterministically: true,
        summary: result.summary,
        data: {
          command: result.command,
          argument: result.argument,
          marginalCostCents: result.marginalCostCents,
          ...result.data,
        },
      };
    }

    if (
      normalized.includes("pause all paid") ||
      normalized.includes("pausa todas las operaciones pagadas") ||
      normalized.includes("deten todas las operaciones pagadas")
    ) {
      await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
      const control = await this.emergency.setControl({
        scopeType: "global_paid_execution",
        scopeId: "global",
        halted: true,
        reason: `JARVIS voice/text command: ${params.command.trim()}`,
        updatedBy: params.actorUserId,
      });
      return {
        intent: "EMERGENCY_PAUSE_PAID",
        language,
        workspaceId: params.workspaceId,
        executedDeterministically: true,
        summary:
          language === "es"
            ? "Todas las operaciones pagadas han sido pausadas inmediatamente."
            : "All paid operations have been halted immediately.",
        data: { control },
      };
    }

    if (
      normalized.includes("how much profit") ||
      normalized.includes("how much have we spent") ||
      normalized.includes("cuanto hemos gastado") ||
      normalized.includes("ganancia")
    ) {
      await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
      const pnl = await this.commerce.computeVerifiedProfitLoss(params.workspaceId);
      return {
        intent: "QUERY_PROFIT_LOSS",
        language,
        workspaceId: params.workspaceId,
        executedDeterministically: true,
        summary:
          language === "es"
            ? `Ingresos cobrados verificados: ${pnl.collectedRevenueCents}¢; utilidad neta: ${pnl.netProfitCents}¢.`
            : `Verified collected revenue: ${pnl.collectedRevenueCents}¢; net profit: ${pnl.netProfitCents}¢.`,
        data: { pnl },
      };
    }

    if (
      normalized.includes("which agents are working") ||
      normalized.includes("que agentes estan") ||
      normalized.includes("agentes activos")
    ) {
      const manifests = this.agents.list();
      return {
        intent: "QUERY_ACTIVE_AGENTS",
        language,
        workspaceId: params.workspaceId,
        executedDeterministically: true,
        summary:
          language === "es"
            ? `${manifests.length} agentes núcleo registrados (${manifests.map((m) => m.name).join(", ")}).`
            : `${manifests.length} core agents registered (${manifests.map((m) => m.name).join(", ")}).`,
        data: { agents: manifests },
      };
    }

    if (
      normalized.includes("personal priorities") ||
      normalized.includes("mis prioridades")
    ) {
      const records = await this.memory.queryWorkspaceMemories({
        workspaceId: params.workspaceId,
        actorUserId: params.actorUserId,
      });
      return {
        intent: "QUERY_PERSONAL_PRIORITIES",
        language,
        workspaceId: params.workspaceId,
        executedDeterministically: true,
        summary:
          language === "es"
            ? `Se recuperaron ${records.length} registros de memoria autorizados para este workspace.`
            : `Retrieved ${records.length} authorized memory records for this workspace.`,
        data: { records },
      };
    }

    return {
      intent: "REQUIRES_LLM_PLANNING",
      language,
      workspaceId: params.workspaceId,
      executedDeterministically: false,
      summary:
        language === "es"
          ? "Este comando requiere un proveedor de Model Gateway / Hermes comisionado; permanece en modo fail-closed."
          : "This command requires a commissioned Model Gateway / Hermes provider; failing closed.",
      data: { command: params.command.trim() },
    };
  }
}
