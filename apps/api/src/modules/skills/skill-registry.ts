import type { DatabaseClient } from "../../db/types.js";
import { AuthorizationError, NotFoundError, ValidationError } from "../../errors/app-error.js";
import type { AgentManifestRegistry } from "../agents/agent-registry.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type SkillLifecycleStatus = "experimental" | "certified" | "deprecated" | "revoked";

export interface SkillRecord {
  skillId: string;
  version: string;
  workspaceId: string;
  category: string;
  purpose: string;
  procedure: string[];
  requiredTools: string[];
  maxCostCents: number;
  lifecycleStatus: SkillLifecycleStatus;
  provenance: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Prompt 03 Sections 42–43: Universal Skill System & Governed Skill Learning.
 * New/learned skills ALWAYS start as `experimental` and require owner promotion
 * after verifying that required tools do not expand agent permissions.
 */
export class SkillRegistryService {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly agents: AgentManifestRegistry;

  public constructor(
    db: DatabaseClient,
    workspaces: WorkspaceService,
    agents: AgentManifestRegistry,
  ) {
    this.db = db;
    this.workspaces = workspaces;
    this.agents = agents;
  }

  public async registerExperimentalSkill(params: {
    skillId: string;
    version: string;
    workspaceId: string;
    actorUserId: string;
    category: string;
    purpose: string;
    procedure: string[];
    requiredTools: string[];
    maxCostCents: number;
    provenance: string;
    now?: Date;
  }): Promise<SkillRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    if (!params.skillId.trim() || !params.version.trim() || params.procedure.length === 0) {
      throw new ValidationError("skillId, version, and non-empty procedure are required");
    }
    if (params.maxCostCents > 500 || params.maxCostCents < 0) {
      throw new ValidationError("Skill maxCostCents must be between 0 and 500 cents");
    }

    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO skills_registry
        (skill_id, version, workspace_id, category, purpose, procedure_json, required_tools_json,
         max_cost_cents, lifecycle_status, provenance, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'experimental', $9, $10, $11)`,
      [
        params.skillId.trim(),
        params.version.trim(),
        params.workspaceId,
        params.category.trim(),
        params.purpose.trim(),
        JSON.stringify(params.procedure),
        JSON.stringify(params.requiredTools),
        params.maxCostCents,
        params.provenance.trim(),
        nowIso,
        nowIso,
      ],
    );

    return {
      skillId: params.skillId.trim(),
      version: params.version.trim(),
      workspaceId: params.workspaceId,
      category: params.category.trim(),
      purpose: params.purpose.trim(),
      procedure: params.procedure,
      requiredTools: params.requiredTools,
      maxCostCents: params.maxCostCents,
      lifecycleStatus: "experimental",
      provenance: params.provenance.trim(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  public async promoteSkill(params: {
    skillId: string;
    version: string;
    workspaceId: string;
    ownerUserId: string;
    targetAgentId: string;
    now?: Date;
  }): Promise<SkillRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.ownerUserId, "owner");

    const existing = await this.db.query<{
      skill_id: string;
      version: string;
      workspace_id: string;
      category: string;
      purpose: string;
      procedure_json: string;
      required_tools_json: string;
      max_cost_cents: number | string;
      lifecycle_status: SkillLifecycleStatus;
      provenance: string;
      created_at: string;
    }>(
      `SELECT skill_id, version, workspace_id, category, purpose, procedure_json, required_tools_json,
              max_cost_cents, lifecycle_status, provenance, created_at
       FROM skills_registry
       WHERE skill_id = $1 AND version = $2 AND workspace_id = $3`,
      [params.skillId, params.version, params.workspaceId],
    );
    const row = existing.rows[0];
    if (!row) {
      throw new NotFoundError(`Skill not found: ${params.skillId}@${params.version}`);
    }

    const requiredTools = JSON.parse(row.required_tools_json) as string[];
    for (const tool of requiredTools) {
      if (!this.agents.isToolAllowed(params.targetAgentId, tool)) {
        throw new AuthorizationError(
          `Skill cannot expand permissions: tool '${tool}' is not in ${params.targetAgentId} allowlist`,
          "AUTHORIZATION_DENIED",
        );
      }
    }

    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `UPDATE skills_registry
       SET lifecycle_status = 'certified', updated_at = $1
       WHERE skill_id = $2 AND version = $3 AND workspace_id = $4`,
      [nowIso, params.skillId, params.version, params.workspaceId],
    );

    return {
      skillId: row.skill_id,
      version: row.version,
      workspaceId: row.workspace_id,
      category: row.category,
      purpose: row.purpose,
      procedure: JSON.parse(row.procedure_json) as string[],
      requiredTools,
      maxCostCents: Number(row.max_cost_cents),
      lifecycleStatus: "certified",
      provenance: row.provenance,
      createdAt: row.created_at,
      updatedAt: nowIso,
    };
  }
}
