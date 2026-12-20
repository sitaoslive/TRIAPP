import type { GovernedExecutionProtocol } from "../protocol/execution-protocol.js";
import type { CapabilityStoreService } from "../capabilities/capability-store.js";
import { createHash } from "node:crypto";
import type { NexusOrchestrator } from "../nexus/nexus-orchestrator.js";
import type { SlashCommandEngine } from "../agent-manager/slash-commands.js";
import type { AgentManifestRegistry } from "../agents/agent-registry.js";
import type { ApexExecutiveEngine } from "../apex/apex-executive-engine.js";
import type { CommerceAndFinancialLedger } from "../commerce/commerce-ledger.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import type { SystemIntegrityEngine } from "../integrity/integrity-engine.js";
import type { ScopedMemoryService } from "../memory/memory-service.js";
import type { ClientAcquisitionFactory } from "../revenue/acquisition-factory.js";
import type { RevenueIntelligenceEngine } from "../revenue/revenue-engine.js";
import type { SkillFactoryEngine } from "../skills/skill-factory.js";
import type { WealthAndExpansionService } from "../wealth/wealth-expansion-service.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type JarvisIntent =
  | "EMERGENCY_PAUSE_PAID"
  | "QUERY_PROFIT_LOSS"
  | "QUERY_ACTIVE_AGENTS"
  | "QUERY_PERSONAL_PRIORITIES"
  | "EXECUTIVE_BRIEFING"
  | "QUERY_TOP_OPPORTUNITIES"
  | "MISSION_PLANNING_QUEUED"
  | "QUERY_SYSTEM_EVIDENCE"
  | "QUERY_OPERATIONAL_CAPABILITIES"
  | "RUN_OPERATIONAL_CHECKS"
  | "COMMERCIAL_ACQUISITION_COMMAND"
  | "WEALTH_CENTER_COMMAND"
  | "SKILL_FACTORY_COMMAND"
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
  private readonly protocol: GovernedExecutionProtocol | undefined;
  private readonly capabilities: CapabilityStoreService | undefined;
  private readonly workspaces: WorkspaceService;
  private readonly nexus: NexusOrchestrator | undefined;
  private readonly emergency: EmergencyControlsService;
  private readonly commerce: CommerceAndFinancialLedger;
  private readonly agents: AgentManifestRegistry;
  private readonly memory: ScopedMemoryService;
  private readonly slashCommands: SlashCommandEngine | undefined;
  private readonly apex: ApexExecutiveEngine | undefined;
  private readonly revenue: RevenueIntelligenceEngine | undefined;
  private readonly integrity: SystemIntegrityEngine | undefined;
  private readonly skillFactory: SkillFactoryEngine | undefined;
  private readonly acquisition: ClientAcquisitionFactory | undefined;
  private readonly wealthExpansion: WealthAndExpansionService | undefined;

  public constructor(deps: {
    capabilities?: CapabilityStoreService;
    protocol?: GovernedExecutionProtocol;
    nexus?: NexusOrchestrator;
    workspaces: WorkspaceService;
    emergency: EmergencyControlsService;
    commerce: CommerceAndFinancialLedger;
    agents: AgentManifestRegistry;
    memory: ScopedMemoryService;
    slashCommands?: SlashCommandEngine;
    apex?: ApexExecutiveEngine;
    revenue?: RevenueIntelligenceEngine;
    integrity?: SystemIntegrityEngine;
    skillFactory?: SkillFactoryEngine;
    acquisition?: ClientAcquisitionFactory;
    wealthExpansion?: WealthAndExpansionService;
  }) {
    this.capabilities = deps.capabilities;
    this.protocol = deps.protocol;
    this.workspaces = deps.workspaces;
    this.nexus = deps.nexus;
    this.emergency = deps.emergency;
    this.commerce = deps.commerce;
    this.agents = deps.agents;
    this.memory = deps.memory;
    this.slashCommands = deps.slashCommands;
    this.apex = deps.apex;
    this.revenue = deps.revenue;
    this.integrity = deps.integrity;
    this.skillFactory = deps.skillFactory;
    this.acquisition = deps.acquisition;
    this.wealthExpansion = deps.wealthExpansion;
  }

  public async execute(params: {
    workspaceId: string;
    actorUserId: string;
    command: string;
  }): Promise<JarvisCommandResult> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const normalized = params.command.trim().toLowerCase();
    const isSpanish =
      /\b(pausa|cuanto|cuánto|ganancia|agentes|prioridades|gastado|deten|detén|todas|mis|dinero|oportunidad|evidencia|roto|hoy|dia|día|resumen)\b/.test(
        normalized,
      );
    const language: "es" | "en" = isSpanish ? "es" : "en";

    if (this.protocol && /^(?:apex[, ]+)?(?:run operational checks|run diagnostics|ejecuta las comprobaciones operativas|ejecuta el diagnóstico|ejecuta diagnostico)[?.!]*$/i.test(normalized)) {
      const spanish = /ejecuta/i.test(normalized);
      // Five-minute deduplication window for repeated voice commands and mobile retries.
      const run = await this.protocol.runOperationalChecks({
        workspaceId: params.workspaceId, actorUserId: params.actorUserId,
        runKey: `owner-diagnostics:${Math.floor(Date.now() / 300_000)}`,
        steps: [
          {stepId:"readiness",capabilityId:"cap:daily-check",producerAgent:"APEX",dependsOn:[],estimatedCostCents:0},
          {stepId:"queue",capabilityId:"nexus.health_check",producerAgent:"APEX",dependsOn:["readiness"],estimatedCostCents:0},
        ],
      });
      const verified = run.receipts.filter(r => r.status === "verified").length;
      return {
        intent: "RUN_OPERATIONAL_CHECKS",
        language: spanish ? "es" : "en",
        workspaceId: params.workspaceId,
        executedDeterministically: true,
        summary: spanish
          ? `Diagnóstico local: ${verified} de ${run.receipts.length} comprobaciones verificadas; sin llamadas pagas ni acciones externas. No certifica servicios en producción.`
          : `Local diagnostics: ${verified} of ${run.receipts.length} checks verified; no paid calls or external actions. This does not certify production services.`,
        data: { run },
      };
    }

    if (this.capabilities && /^(?:what can you execute|show operational capabilities|qué puedes ejecutar|que puedes ejecutar|muestra las capacidades operativas)[?.!]*$/i.test(normalized)) {
      const snapshot = await this.capabilities.getSnapshot(params.workspaceId);
      const registered = snapshot.executableCapabilities.length;
      const verified = snapshot.executableCapabilities.filter(cap => cap.status === "completed_execution_record").length;
      const spanish = /^(qué|que|muestra)/i.test(normalized);
      return {
        intent: "QUERY_OPERATIONAL_CAPABILITIES",
        language: spanish ? "es" : "en",
        workspaceId: params.workspaceId,
        executedDeterministically: true,
        summary: spanish
          ? `Hay ${registered} capacidades registradas en el protocolo; ${verified} tienen un registro de ejecución con inspección. Esto no certifica disponibilidad actual ni autorización.`
          : `There are ${registered} registered protocol capabilities; ${verified} have an inspected execution record. This is not current availability or authorization.`,
        data: { registered, verified, graph: snapshot.operationalGraph },
      };
    }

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

    // Sections 17 & 59: Universal Skill Factory Slash Commands & Voice-First Creation
    if (this.skillFactory) {
      const firstToken = normalized.split(/\s+/)[0] ?? "";
      const skillSlashMap: Record<string, string> = {
        "/proposal": "commercial.client-proposal",
        "/postproduction": "youtube.postproduction",
        "/youtube-deep-dive": "youtube.performance-deep-dive",
        "/podcast-summary": "research.podcast-summary",
        "/client-onboarding": "commercial.client-onboarding",
        "/inbox-review": "executive.inbox-review",
        "/reconcile-finance": "finance.daily-reconciliation",
        "/create-skill": "skill-factory.create",
        "/test-skill": "skill-factory.test",
      };
      if (firstToken === "/daily-briefing" && this.apex) {
        const briefing = await this.apex.generateBriefing({
          workspaceId: params.workspaceId,
          actorUserId: params.actorUserId,
          briefingType: "morning",
          language,
        });
        return {
          intent: "EXECUTIVE_BRIEFING",
          language,
          workspaceId: params.workspaceId,
          executedDeterministically: true,
          summary: briefing.executiveSummary,
          data: { briefing },
        };
      }
      if (skillSlashMap[firstToken]) {
        const mappedSkillId = skillSlashMap[firstToken]!;
        const matches = await this.skillFactory.discoverMatchingSkills({
          workspaceId: params.workspaceId,
          actorUserId: params.actorUserId,
          query: params.command,
        });
        const dashboard = await this.skillFactory.getDashboard(params.workspaceId, params.actorUserId);
        return {
          intent: "SKILL_FACTORY_COMMAND",
          language,
          workspaceId: params.workspaceId,
          executedDeterministically: true,
          summary:
            language === "es"
              ? `Comando de Skill Factory resuelto: ${firstToken} -> ${mappedSkillId} (${matches.length} paquetes coincidentes).`
              : `Skill Factory command resolved: ${firstToken} -> ${mappedSkillId} (${matches.length} matching packages).`,
          data: { command: firstToken, mappedSkillId, matches, dashboard },
        };
      }
      if (
        normalized.includes("turn this process into a skill") ||
        normalized.includes("convierte este proceso en una skill") ||
        normalized.includes("find the repetitive tasks") ||
        normalized.includes("tareas repetitivas")
      ) {
        const dashboard = await this.skillFactory.getDashboard(params.workspaceId, params.actorUserId);
        return {
          intent: "SKILL_FACTORY_COMMAND",
          language,
          workspaceId: params.workspaceId,
          executedDeterministically: true,
          summary:
            language === "es"
              ? `Skill Factory listo (${dashboard.activeSkills} skills activas, ${dashboard.discoveredOpportunities} oportunidades ROI).`
              : `Skill Factory ready (${dashboard.activeSkills} active skills, ${dashboard.discoveredOpportunities} ROI opportunities).`,
          data: { dashboard },
        };
      }
      if (
        normalized.includes("pause all external communications") ||
        normalized.includes("pausa todas las comunicaciones externas")
      ) {
        const paused = await this.skillFactory.emergencyPause({
          workspaceId: params.workspaceId,
          actorUserId: params.actorUserId,
          scope: "workspace",
          reason: `JARVIS command: ${params.command.trim()}`,
        });
        return {
          intent: "SKILL_FACTORY_COMMAND",
          language,
          workspaceId: params.workspaceId,
          executedDeterministically: true,
          summary:
            language === "es"
              ? `Se pausaron ${paused.pausedCount} skills activas en el workspace.`
              : `Paused ${paused.pausedCount} active skills in the workspace.`,
          data: { paused },
        };
      }
    }

    if (
      normalized.includes("pause all paid") ||
      normalized.includes("stop all paid image") ||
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
      normalized.includes("how much money") ||
      normalized.includes("how much have we spent") ||
      normalized.includes("cuanto hemos gastado") ||
      normalized.includes("cuanto dinero") ||
      normalized.includes("cuánto dinero") ||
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

    if (
      this.apex &&
      (normalized.includes("most important thing") ||
        normalized.includes("manage my day") ||
        normalized.includes("morning briefing") ||
        normalized.includes("mas importante") ||
        normalized.includes("más importante") ||
        normalized.includes("organiza mi dia") ||
        normalized.includes("organiza mi día") ||
        normalized.includes("resumen de hoy"))
    ) {
      const briefing = await this.apex.generateBriefing({
        workspaceId: params.workspaceId,
        actorUserId: params.actorUserId,
        briefingType: "morning",
        language,
      });
      return {
        intent: "EXECUTIVE_BRIEFING",
        language,
        workspaceId: params.workspaceId,
        executedDeterministically: true,
        summary: briefing.executiveSummary,
        data: { briefing },
      };
    }

    if (
      this.revenue &&
      (normalized.includes("business opportunity") ||
        normalized.includes("generate money") ||
        normalized.includes("oportunidad de negocio") ||
        normalized.includes("generar dinero"))
    ) {
      const [opportunities, offers] = await Promise.all([
        this.revenue.rankOpportunities(params.workspaceId, params.actorUserId),
        this.revenue.listOffers(params.workspaceId, params.actorUserId),
      ]);
      const top = opportunities.find((o) => o.complianceVerified);
      if (this.nexus && (normalized.includes("generate money") || normalized.includes("generar dinero"))) {
        await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
        await this.emergency.assertNotHalted([
          { scopeType: "global_autonomous_missions", scopeId: "global" },
          { scopeType: "workspace", scopeId: params.workspaceId },
        ]);
        const date = new Date().toISOString().slice(0, 10);
        const hash = createHash("sha256").update(normalized).digest("hex");
        const job = await this.nexus.submitJob({
          workspaceId: params.workspaceId, jobType: "apex.reasoning_plan",
          idempotencyKey: `apex:plan:${date}:${hash}`, estimatedCostCents: 0,
          payload: { actorUserId: params.actorUserId, prompt: params.command.trim(), language,
            opportunities: opportunities.filter(o => o.complianceVerified).slice(0, 10).map(o => ({
              title: o.title, expectedValueScore: o.expectedValueScore,
            })), activeOfferCount: offers.length },
        });
        return { intent: "MISSION_PLANNING_QUEUED", language, workspaceId: params.workspaceId,
          executedDeterministically: true,
          summary: language === "es"
            ? "Plan comercial solicitado. NEXUS verificará el proveedor y SENTINEL revisará el plan; aún no se ejecutó ninguna venta."
            : "Commercial planning queued in NEXUS. Provider reasoning and SENTINEL review are required; no sale or external action has been executed.",
          data: { jobId: job.id, jobStatus: job.status, opportunities, offers },
        };
      }
      return {
        intent: "QUERY_TOP_OPPORTUNITIES",
        language,
        workspaceId: params.workspaceId,
        executedDeterministically: true,
        summary:
          language === "es"
            ? top
              ? `Principal oportunidad verificada: "${top.title}" (EV=${top.expectedValueScore}). Ofertas activas: ${offers.length}.`
              : `No hay oportunidades evaluadas aún; ${offers.length} ofertas verificadas registradas.`
            : top
              ? `Top verified opportunity: "${top.title}" (EV=${top.expectedValueScore}). Active offers: ${offers.length}.`
              : `No evaluated opportunities yet; ${offers.length} verified offers registered.`,
        data: { opportunities, offers },
      };
    }

    // Section 60: Voice-First Outbound Commercial Communications Emergency Pause
    if (
      normalized.includes("pause outbound commercial communications") ||
      normalized.includes("pausa comunicaciones salientes") ||
      normalized.includes("pause all outbound")
    ) {
      await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
      const control = await this.emergency.setControl({
        scopeType: "global_external_comms",
        scopeId: "global",
        halted: true,
        reason: `Voice emergency pause: ${params.command.trim()}`,
        updatedBy: params.actorUserId,
      });
      return {
        intent: "COMMERCIAL_ACQUISITION_COMMAND",
        language,
        workspaceId: params.workspaceId,
        executedDeterministically: true,
        summary:
          language === "es"
            ? "Todas las comunicaciones comerciales salientes han sido pausadas globalmente."
            : "All outbound commercial communications have been paused globally.",
        data: { control },
      };
    }

    // Section 60: Voice-First Commercial Acquisition Management
    if (
      this.acquisition &&
      (normalized.includes("beauty brands") ||
        normalized.includes("creative opportunities") ||
        normalized.includes("monthly content production") ||
        normalized.includes("waiting for delivery") ||
        normalized.includes("marcas de belleza") ||
        normalized.includes("oportunidades creativas"))
    ) {
      const dashboard = await this.acquisition.getAcquisitionDashboard(
        params.workspaceId,
        params.actorUserId,
      );
      return {
        intent: "COMMERCIAL_ACQUISITION_COMMAND",
        language,
        workspaceId: params.workspaceId,
        executedDeterministically: true,
        summary:
          language === "es"
            ? `Fábrica Comercial: ${dashboard.tierAProspects} prospectos Tier A, ${dashboard.certifiedPreviews} previews certificados, ingresos verificados ${dashboard.unitEconomics.verifiedCollectedRevenueCents}¢ (CAC: ${dashboard.unitEconomics.cacStatus}).`
            : `Acquisition Factory: ${dashboard.tierAProspects} Tier A prospects, ${dashboard.certifiedPreviews} certified previews, verified revenue ${dashboard.unitEconomics.verifiedCollectedRevenueCents}¢ (CAC: ${dashboard.unitEconomics.cacStatus}).`,
        data: { dashboard },
      };
    }

    // Part III Section 56 & 62: Wealth Center, Next Financial Milestone & Commercial Readiness
    if (
      this.wealthExpansion &&
      (normalized.includes("wealth center") ||
        normalized.includes("next financial milestone") ||
        normalized.includes("commercial readiness") ||
        normalized.includes("centro de riqueza") ||
        normalized.includes("próximo hito financiero") ||
        normalized.includes("proximo hito financiero"))
    ) {
      const [report, readiness] = await Promise.all([
        this.wealthExpansion.getWealthCenterReport({
          workspaceId: params.workspaceId,
          actorUserId: params.actorUserId,
        }),
        this.wealthExpansion.evaluateCommercialReadiness({
          workspaceId: params.workspaceId,
          actorUserId: params.actorUserId,
        }),
      ]);
      const nextMilestone = report.milestones.find((m) => !m.achieved) ?? report.milestones[0];
      return {
        intent: "WEALTH_CENTER_COMMAND",
        language,
        workspaceId: params.workspaceId,
        executedDeterministically: true,
        summary:
          language === "es"
            ? `Centro de Riqueza (${report.operatingStage}): Utilidad verificada ${report.verifiedFinancials.netProfitCents}¢. Próximo hito: ${nextMilestone?.label ?? "N/A"}. Autonomía comercial completa: ${readiness.fullyAutonomousReady ? "SÍ" : "NO"}.`
            : `Wealth Center (${report.operatingStage}): Verified net profit ${report.verifiedFinancials.netProfitCents}¢. Next milestone: ${nextMilestone?.label ?? "N/A"}. Full commercial readiness: ${readiness.fullyAutonomousReady ? "YES" : "NO"}.`,
        data: { report, readiness },
      };
    }

    if (
      this.integrity &&
      (normalized.includes("everything that is broken") ||
        normalized.includes("show me the evidence") ||
        normalized.includes("esta roto") ||
        normalized.includes("está roto") ||
        normalized.includes("muestrame la evidencia") ||
        normalized.includes("muéstrame la evidencia"))
    ) {
      const probes = await this.integrity.runSyntheticProbes(
        params.workspaceId,
        params.actorUserId,
      );
      const dashboard = await this.integrity.getIntegrityDashboard(
        params.workspaceId,
        params.actorUserId,
      );
      return {
        intent: "QUERY_SYSTEM_EVIDENCE",
        language,
        workspaceId: params.workspaceId,
        executedDeterministically: true,
        summary:
          language === "es"
            ? `Integridad verificada: Release Gate=${dashboard.releaseGate.approvedForProduction ? "APROBADO" : "BLOQUEADO"}, ${dashboard.journeySummary.sandboxVerified} sandbox / ${dashboard.journeySummary.liveVerified} live / ${dashboard.journeySummary.externallyBlocked} bloqueados externamente.`
            : `Integrity verified: Release Gate=${dashboard.releaseGate.approvedForProduction ? "APPROVED" : "BLOCKED"}, ${dashboard.journeySummary.sandboxVerified} sandbox / ${dashboard.journeySummary.liveVerified} live / ${dashboard.journeySummary.externallyBlocked} externally blocked.`,
        data: { probes, dashboard },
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
