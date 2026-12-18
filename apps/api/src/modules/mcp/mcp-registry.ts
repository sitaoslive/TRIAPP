import type { DatabaseClient } from "../../db/types.js";
import { ValidationError } from "../../errors/app-error.js";

export interface McpServerRecord {
  serverId: string;
  name: string;
  sourceRepo: string;
  pinnedVersion: string;
  license: string;
  permissionScope: string;
  networkPolicy: string;
  costPolicy: string;
  timeoutMs: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Prompt 03 Section 21: Governed MCP Capability Framework.
 * Every MCP server must be version-pinned, license-verified, and explicitly enabled.
 */
export class McpServerRegistry {
  private readonly db: DatabaseClient;

  public constructor(db: DatabaseClient) {
    this.db = db;
  }

  public async registerServer(params: {
    serverId: string;
    name: string;
    sourceRepo: string;
    pinnedVersion: string;
    license: string;
    permissionScope: string;
    networkPolicy: string;
    costPolicy: string;
    timeoutMs?: number;
    enabled?: boolean;
    now?: Date;
  }): Promise<McpServerRecord> {
    if (
      !params.serverId.trim() ||
      !params.sourceRepo.trim() ||
      !params.pinnedVersion.trim() ||
      !params.license.trim()
    ) {
      throw new ValidationError("serverId, sourceRepo, pinnedVersion, and license are required");
    }
    if (params.pinnedVersion.trim().toLowerCase() === "latest") {
      throw new ValidationError("MCP servers must be pinned to an explicit version or commit SHA, never 'latest'");
    }
    const timeoutMs = params.timeoutMs ?? 15000;
    const enabled = params.enabled ?? false;
    const nowIso = (params.now ?? new Date()).toISOString();

    await this.db.query(
      `INSERT INTO mcp_servers
        (server_id, name, source_repo, pinned_version, license, permission_scope,
         network_policy, cost_policy, timeout_ms, enabled, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (server_id) DO UPDATE SET
         name = EXCLUDED.name,
         pinned_version = EXCLUDED.pinned_version,
         license = EXCLUDED.license,
         permission_scope = EXCLUDED.permission_scope,
         network_policy = EXCLUDED.network_policy,
         cost_policy = EXCLUDED.cost_policy,
         timeout_ms = EXCLUDED.timeout_ms,
         enabled = EXCLUDED.enabled,
         updated_at = EXCLUDED.updated_at`,
      [
        params.serverId.trim(),
        params.name.trim(),
        params.sourceRepo.trim(),
        params.pinnedVersion.trim(),
        params.license.trim(),
        params.permissionScope.trim(),
        params.networkPolicy.trim(),
        params.costPolicy.trim(),
        timeoutMs,
        enabled,
        nowIso,
        nowIso,
      ],
    );

    return {
      serverId: params.serverId.trim(),
      name: params.name.trim(),
      sourceRepo: params.sourceRepo.trim(),
      pinnedVersion: params.pinnedVersion.trim(),
      license: params.license.trim(),
      permissionScope: params.permissionScope.trim(),
      networkPolicy: params.networkPolicy.trim(),
      costPolicy: params.costPolicy.trim(),
      timeoutMs,
      enabled,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  public async listServers(): Promise<McpServerRecord[]> {
    const res = await this.db.query<{
      server_id: string;
      name: string;
      source_repo: string;
      pinned_version: string;
      license: string;
      permission_scope: string;
      network_policy: string;
      cost_policy: string;
      timeout_ms: number | string;
      enabled: boolean | number;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT server_id, name, source_repo, pinned_version, license, permission_scope,
              network_policy, cost_policy, timeout_ms, enabled, created_at, updated_at
       FROM mcp_servers ORDER BY server_id ASC`,
    );
    return res.rows.map((r) => ({
      serverId: r.server_id,
      name: r.name,
      sourceRepo: r.source_repo,
      pinnedVersion: r.pinned_version,
      license: r.license,
      permissionScope: r.permission_scope,
      networkPolicy: r.network_policy,
      costPolicy: r.cost_policy,
      timeoutMs: Number(r.timeout_ms),
      enabled: Boolean(r.enabled),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }
}
