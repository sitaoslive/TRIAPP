import type { DatabaseClient } from "../../db/types.js";
import { CORE_AGENT_MANIFESTS, type AgentManifestRegistry } from "../agents/agent-registry.js";
import type { McpServerRegistry } from "../mcp/mcp-registry.js";

export interface CapabilityStoreSnapshot {
  generatedAt: string;
  database: { status: string; engine: string };
  coreAgents: Array<{
    agentId: string;
    name: string;
    maxAutonomyLevel: number;
    maxCostCentsPerRun: number;
  }>;
  mcpServers: Array<{
    serverId: string;
    name: string;
    pinnedVersion: string;
    enabled: boolean;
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

  public constructor(
    db: DatabaseClient,
    agents: AgentManifestRegistry,
    mcpServers: McpServerRegistry,
  ) {
    this.db = db;
    this.agents = agents;
    this.mcpServers = mcpServers;
  }

  public async getSnapshot(
    workspaceId: string,
    env: Record<string, string | undefined> = process.env,
  ): Promise<CapabilityStoreSnapshot> {
    const dbHealth = await this.db.healthCheck();
    const servers = await this.mcpServers.listServers();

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

    return {
      generatedAt: new Date().toISOString(),
      database: { status: dbHealth.status, engine: dbHealth.engine },
      // Core agents only (commercial specialists are listed via /v1/agents).
      coreAgents: this.agents.list()
        .filter((a) => CORE_AGENT_MANIFESTS.some((c) => c.agentId === a.agentId))
        .map((a) => ({
        agentId: a.agentId,
        name: a.name,
        maxAutonomyLevel: a.maxAutonomyLevel,
          maxCostCentsPerRun: a.maxCostCentsPerRun,
        })),
      mcpServers: servers.map((s) => ({
        serverId: s.serverId,
        name: s.name,
        pinnedVersion: s.pinnedVersion,
        enabled: s.enabled,
      })),
      skills: { certified, experimental },
      externalProviders: [
        { id: "neokens", status: checkEnv("NEOKENS_API_KEY") },
        { id: "openai", status: checkEnv("OPENAI_API_KEY") },
        { id: "elevenlabs", status: checkEnv("ELEVENLABS_API_KEY") },
        { id: "stripe", status: checkEnv("STRIPE_SECRET_KEY") },
        { id: "ghl", status: checkEnv("GHL_API_KEY") },
        { id: "render_workflows", status: checkEnv("RENDER_API_KEY") },
        { id: "apify", status: checkEnv("APIFY_API_TOKEN") },
      ],
    };
  }
}
