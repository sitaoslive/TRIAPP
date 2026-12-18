import { AgentManifestSchema, type AgentManifest } from "@triapp/contracts";
import { ConflictError, NotFoundError } from "../../errors/app-error.js";

/**
 * Prompt 02 Sections 34–35: Validated Agent Manifest Registry & 5 Canonical Core Agents.
 */
export const CORE_AGENT_MANIFESTS: readonly AgentManifest[] = [
  AgentManifestSchema.parse({
    schemaVersion: 1,
    agentId: "agent-apex-omni",
    name: "APEX",
    mission: "Executive intent understanding, mission prioritization, and strategic planning",
    responsibility:
      "Decompose owner objectives into bounded projects and missions without bypassing Financial Governor or approvals",
    toolAllowlist: ["mission.propose", "memory.query", "project.plan"],
    maxAutonomyLevel: 3,
    maxCostCentsPerRun: 200,
    maxTurns: 15,
  }),
  AgentManifestSchema.parse({
    schemaVersion: 1,
    agentId: "agent-trinity-personal",
    name: "TRINITY",
    mission: "Private owner personal assistance and operational coordination in Personal HQ",
    responsibility:
      "Prepare owner daily briefings while keeping Personal HQ strictly isolated from commercial and client workspaces",
    toolAllowlist: ["memory.query", "memory.store", "briefing.prepare"],
    maxAutonomyLevel: 2,
    maxCostCentsPerRun: 100,
    maxTurns: 10,
  }),
  AgentManifestSchema.parse({
    schemaVersion: 1,
    agentId: "agent-nexus-orchestrator",
    name: "NEXUS",
    mission: "Deterministic durable mission orchestration, leases, retries, and recovery",
    responsibility:
      "Manage persistent job leases, heartbeats, transactional outbox delivery, and budget-gated execution",
    toolAllowlist: ["nexus.job.submit", "nexus.job.lease", "nexus.heartbeat.record"],
    maxAutonomyLevel: 3,
    maxCostCentsPerRun: 500,
    maxTurns: 25,
  }),
  AgentManifestSchema.parse({
    schemaVersion: 1,
    agentId: "agent-sentinel-verifier",
    name: "SENTINEL",
    mission: "Independent verification, security inspection, and quality gate enforcement",
    responsibility:
      "Verify deliverable contracts, file integrity, and test evidence; block acceptance on any critical defect",
    toolAllowlist: ["sentinel.inspect", "audit.read", "asset.verify"],
    maxAutonomyLevel: 2,
    maxCostCentsPerRun: 100,
    maxTurns: 15,
  }),
  AgentManifestSchema.parse({
    schemaVersion: 1,
    agentId: "agent-finance-governor",
    name: "FINANCE",
    mission: "Financial interpretation, budget governance, and exact P&L reconciliation",
    responsibility:
      "Enforce USD $5/day prepaid-only spending ceiling and reconcile verified payments, refunds, fees, and costs",
    toolAllowlist: ["finance.policy.read", "finance.pnl.compute", "finance.reconcile"],
    maxAutonomyLevel: 2,
    maxCostCentsPerRun: 50,
    maxTurns: 10,
  }),
];

export class AgentManifestRegistry {
  private readonly manifests = new Map<string, AgentManifest>();

  public constructor(initial: readonly AgentManifest[] = CORE_AGENT_MANIFESTS) {
    for (const manifest of initial) {
      this.register(manifest);
    }
  }

  public register(raw: unknown): AgentManifest {
    const parsed = AgentManifestSchema.parse(raw);
    if (this.manifests.has(parsed.agentId)) {
      throw new ConflictError(`Duplicate agent manifest ID: ${parsed.agentId}`);
    }
    this.manifests.set(parsed.agentId, parsed);
    return parsed;
  }

  public get(agentId: string): AgentManifest {
    const found = this.manifests.get(agentId);
    if (!found) {
      throw new NotFoundError(`Agent manifest not found: ${agentId}`);
    }
    return found;
  }

  public list(): AgentManifest[] {
    return [...this.manifests.values()];
  }

  public isToolAllowed(agentId: string, toolName: string): boolean {
    const manifest = this.get(agentId);
    return manifest.toolAllowlist.includes(toolName);
  }
}
