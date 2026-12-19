import { buildOperationalGraph, type OperationalGraph } from "./operational-graph.js";
import type { GovernedExecutionProtocol } from "../protocol/execution-protocol.js";
import type { CanonicalModelGateway, VerifiedModelDescriptor } from "../providers/model-gateway.js";
import { NATIVE_WORKFLOW_CATALOG, type NativeWorkflowDefinition } from "../workflows/native-workflow-catalog.js";
import type { DatabaseClient } from "../../db/types.js";
import type { AgentManifestRegistry } from "../agents/agent-registry.js";
import type { McpServerRegistry } from "../mcp/mcp-registry.js";

export interface CapabilityStoreSnapshot {
  generatedAt: string;
  operationalGraph: OperationalGraph;
  executableCapabilities: Array<ReturnType<GovernedExecutionProtocol["listRegisteredCapabilities"]>[number] & {
    version: string;
    status: "registered_unverified" | "completed_execution_record";
    lastVerifiedExecution: string | null;
    evidence: string | null;
  }>;
  reviewedModels: VerifiedModelDescriptor[];
  workflowCatalog: Array<NativeWorkflowDefinition & { status: "catalogued_unverified" }>;
  skillCatalog: Array<{ skillId: string; version: string; lifecycle: string; requiredTools: string[] }>;
  database: { status: string; engine: string };
  coreAgents: Array<{
    agentId: string;
    name: string;
    maxAutonomyLevel: number;
    maxCostCentsPerRun: number;
    toolAllowlist: string[];
  }>;
  mcpServers: Array<{
    serverId: string;
    name: string;
    pinnedVersion: string;
    enabled: boolean;
    executionStatus: "registered_not_commissioned";
  }>;
  skills: {
    certified: number;
    experimental: number;
  };
  externalProviders: Array<{
    id: string;
    status: "configured" | "unconfigured_fail_closed";
  }>;
}

/**
 * Prompt 03 Sections 40 & 56: Live Private Capability Store.
 * Reports actual runtime capability state and never claims unconfigured providers are active.
 */
export class CapabilityStoreService {
  private readonly db: DatabaseClient;
  private readonly agents: AgentManifestRegistry;
  private readonly mcpServers: McpServerRegistry;
  private readonly protocol: GovernedExecutionProtocol;
  private readonly models: CanonicalModelGateway;

  public constructor(
    db: DatabaseClient,
    agents: AgentManifestRegistry,
    mcpServers: McpServerRegistry,
    protocol: GovernedExecutionProtocol,
    models: CanonicalModelGateway,
  ) {
    this.db = db;
    this.agents = agents;
    this.mcpServers = mcpServers;
    this.protocol = protocol;
    this.models = models;
  }

  public async getSnapshot(
    workspaceId: string,
    env: Record<string, string | undefined> = process.env,
  ): Promise<CapabilityStoreSnapshot> {
    const dbHealth = await this.db.healthCheck();
    const servers = await this.mcpServers.listServers(workspaceId);
    const skills = await this.db.query<{ skill_id: string; version: string; lifecycle_status: string; required_tools_json: string }>(
      "SELECT skill_id, version, lifecycle_status, required_tools_json FROM skills_registry WHERE workspace_id = $1 ORDER BY skill_id, version", [workspaceId],
    );
    // Only NEXUS completion with an independently passed SENTINEL inspection is execution evidence.
    const completedJobs = await this.db.query<{ id: string; job_type: string; updated_at: string; result_json: string }>(
      "SELECT id, job_type, updated_at, result_json FROM nexus_jobs WHERE workspace_id = $1 AND status = 'completed' AND job_type LIKE 'protocol:%' ORDER BY updated_at DESC LIMIT 250", [workspaceId],
    );
    const executableCapabilities = await Promise.all(this.protocol.listRegisteredCapabilities().map(async descriptor => {
      let evidence: string | null = null;
      let lastVerifiedExecution: string | null = null;
      for (const job of completedJobs.rows) {
        if (job.job_type !== `protocol:${descriptor.capabilityId}`) continue;
        let result: { sentinelInspectionId?: unknown };
        try { result = JSON.parse(job.result_json) as typeof result; } catch { continue; }
        if (typeof result?.sentinelInspectionId !== "string") continue;
        const inspection = await this.db.query("SELECT id FROM quality_inspections WHERE id = $1 AND workspace_id = $2 AND target_id = $3 AND passed = $4", [result.sentinelInspectionId, workspaceId, job.id, true]);
        if (!inspection.rowCount) continue;
        evidence = `nexus:${job.id}:sentinel:${result.sentinelInspectionId}`;
        lastVerifiedExecution = String(job.updated_at);
        break;
      }
      return { ...descriptor, version: "1.0.0", status: evidence ? "completed_execution_record" as const : "registered_unverified" as const, lastVerifiedExecution, evidence };
    }));

    const skillCounts = await this.db.query<{ lifecycle_status: string; cnt: number | string }>(
      `SELECT lifecycle_status, COUNT(*) AS cnt
       FROM skills_registry
       WHERE workspace_id = $1
       GROUP BY lifecycle_status`,
      [workspaceId],
    );
    let certified = 0;
    let experimental = 0;
    for (const row of skillCounts.rows) {
      if (row.lifecycle_status === "certified") certified = Number(row.cnt);
      if (row.lifecycle_status === "experimental") experimental = Number(row.cnt);
    }

    const checkEnv = (key: string): "configured" | "unconfigured_fail_closed" =>
      env[key] && env[key].trim().length > 0 ? "configured" : "unconfigured_fail_closed";

    const snapshot: Omit<CapabilityStoreSnapshot, "operationalGraph"> = {
      generatedAt: new Date().toISOString(),
      executableCapabilities,
      reviewedModels: this.models.listReviewedModels(),
      workflowCatalog: NATIVE_WORKFLOW_CATALOG.map(workflow => ({ ...workflow, status: "catalogued_unverified" as const })),
      skillCatalog: skills.rows.map(skill => ({ skillId: skill.skill_id, version: skill.version, lifecycle: skill.lifecycle_status, requiredTools: JSON.parse(skill.required_tools_json) as string[] })) ,
      database: { status: dbHealth.status, engine: dbHealth.engine },
      coreAgents: this.agents.list().map((a) => ({
        agentId: a.agentId,
        name: a.name,
        maxAutonomyLevel: a.maxAutonomyLevel,
        maxCostCentsPerRun: a.maxCostCentsPerRun,
        toolAllowlist: [...a.toolAllowlist],
      })),
      mcpServers: servers.map((s) => ({
        serverId: s.serverId,
        name: s.name,
        pinnedVersion: s.pinnedVersion,
        enabled: s.enabled,
        executionStatus: "registered_not_commissioned" as const,
      })),
      skills: { certified, experimental },
      externalProviders: [
        { id: "neokens", status: checkEnv("NEOKENS_API_KEY") },
        { id: "omniroute", status: checkEnv("OMNIROUTE_API_KEY") },
        { id: "ltx", status: checkEnv("LTX_API_KEY") },
        { id: "openai", status: checkEnv("OPENAI_API_KEY") },
        { id: "elevenlabs", status: checkEnv("ELEVENLABS_API_KEY") },
        { id: "stripe", status: checkEnv("STRIPE_SECRET_KEY") },
        { id: "ghl", status: checkEnv("GHL_API_KEY") },
        { id: "render_workflows", status: checkEnv("RENDER_API_KEY") },
        { id: "apify", status: checkEnv("APIFY_API_TOKEN") },
      ],
    };
    return { ...snapshot, operationalGraph: buildOperationalGraph(workspaceId, snapshot) };
  }
}
