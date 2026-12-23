import { randomUUID } from "node:crypto";
import {
  WorkspaceMembershipSchema,
  WorkspaceRoleSchema,
  WorkspaceSchema,
  type Workspace,
  type WorkspaceMembership,
  type WorkspaceRole,
} from "@triapp/contracts";
import type { DatabaseClient } from "../../db/types.js";
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../errors/app-error.js";

const ROLE_RANK: Record<WorkspaceRole, number> = {
  viewer: 10,
  member: 20,
  admin: 30,
  owner: 40,
};

export function hasRequiredRole(actual: WorkspaceRole, minimum: WorkspaceRole): boolean {
  return ROLE_RANK[actual] >= ROLE_RANK[minimum];
}

export interface CreateWorkspaceInput {
  slug: string;
  name: string;
  ownerUserId: string;
}

export class WorkspaceService {
  private readonly db: DatabaseClient;

  public constructor(db: DatabaseClient) {
    this.db = db;
  }

  public async createWorkspace(input: CreateWorkspaceInput): Promise<{
    workspace: Workspace;
    membership: WorkspaceMembership;
  }> {
    const slug = input.slug.trim().toLowerCase();
    const name = input.name.trim();
    const ownerUserId = input.ownerUserId.trim();

    if (!/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/.test(slug)) {
      throw new ValidationError(
        "Workspace slug must be 3-64 lowercase alphanumeric/hyphen characters",
      );
    }
    if (!name || name.length > 120) {
      throw new ValidationError("Workspace name must be between 1 and 120 characters");
    }
    if (!ownerUserId) {
      throw new ValidationError("ownerUserId is required");
    }

    const existing = await this.db.query<{ id: string }>(
      "SELECT id FROM workspaces WHERE slug = $1",
      [slug],
    );
    if (existing.rows.length > 0) {
      throw new ConflictError(`Workspace slug "${slug}" already exists`);
    }

    const id = randomUUID();
    const now = new Date().toISOString();

    await this.db.withTransaction(async (tx) => {
      await tx.query(
        "INSERT INTO workspaces (id, slug, name, created_at) VALUES ($1, $2, $3, $4)",
        [id, slug, name, now],
      );
      await tx.query(
        "INSERT INTO workspace_memberships (workspace_id, user_id, role, created_at) VALUES ($1, $2, $3, $4)",
        [id, ownerUserId, "owner", now],
      );
    });

    return {
      workspace: WorkspaceSchema.parse({ id, slug, name, createdAt: now }),
      membership: WorkspaceMembershipSchema.parse({
        workspaceId: id,
        userId: ownerUserId,
        role: "owner",
        createdAt: now,
      }),
    };
  }

  public async getMembership(
    workspaceId: string,
    userId: string,
  ): Promise<WorkspaceMembership | null> {
    const result = await this.db.query<{
      workspace_id: string;
      user_id: string;
      role: string;
      created_at: string;
    }>(
      "SELECT workspace_id, user_id, role, created_at FROM workspace_memberships WHERE workspace_id = $1 AND user_id = $2",
      [workspaceId, userId],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return WorkspaceMembershipSchema.parse({
      workspaceId: row.workspace_id,
      userId: row.user_id,
      role: row.role,
      createdAt: row.created_at,
    });
  }

  public async assertWorkspaceAccess(
    workspaceId: string,
    userId: string,
    minimumRole: WorkspaceRole = "viewer",
  ): Promise<WorkspaceMembership> {
    const membership = await this.getMembership(workspaceId, userId);
    if (!membership) {
      throw new AuthorizationError(
        "User does not have access to this workspace",
        "WORKSPACE_ACCESS_DENIED",
      );
    }
    if (!hasRequiredRole(membership.role, minimumRole)) {
      throw new AuthorizationError(
        `Action requires at least "${minimumRole}" role in workspace`,
        "AUTHORIZATION_DENIED",
      );
    }
    return membership;
  }

  public async addMember(params: {
    workspaceId: string;
    actorUserId: string;
    targetUserId: string;
    role: WorkspaceRole;
  }): Promise<WorkspaceMembership> {
    const validatedRole = WorkspaceRoleSchema.parse(params.role);
    const actor = await this.assertWorkspaceAccess(
      params.workspaceId,
      params.actorUserId,
      "admin",
    );

    if (validatedRole === "owner" && actor.role !== "owner") {
      throw new AuthorizationError(
        "Only a workspace owner can assign the owner role",
        "AUTHORIZATION_DENIED",
      );
    }

    const existing = await this.getMembership(params.workspaceId, params.targetUserId);
    if (existing) {
      throw new ConflictError("User is already a member of this workspace");
    }

    const now = new Date().toISOString();
    await this.db.query(
      "INSERT INTO workspace_memberships (workspace_id, user_id, role, created_at) VALUES ($1, $2, $3, $4)",
      [params.workspaceId, params.targetUserId, validatedRole, now],
    );

    return WorkspaceMembershipSchema.parse({
      workspaceId: params.workspaceId,
      userId: params.targetUserId,
      role: validatedRole,
      createdAt: now,
    });
  }

  public async listWorkspacesForUser(userId: string): Promise<Workspace[]> {
    const result = await this.db.query<{
      id: string;
      slug: string;
      name: string;
      created_at: string;
    }>(
      `SELECT w.id, w.slug, w.name, w.created_at
       FROM workspaces w
       INNER JOIN workspace_memberships wm ON wm.workspace_id = w.id
       WHERE wm.user_id = $1
       ORDER BY w.created_at ASC
       LIMIT 200`,
      [userId],
    );
    return result.rows.map((row) =>
      WorkspaceSchema.parse({
        id: row.id,
        slug: row.slug,
        name: row.name,
        createdAt: row.created_at,
      }),
    );
  }

  public async getWorkspaceForUser(workspaceId: string, userId: string): Promise<Workspace> {
    await this.assertWorkspaceAccess(workspaceId, userId, "viewer");
    const result = await this.db.query<{
      id: string;
      slug: string;
      name: string;
      created_at: string;
    }>("SELECT id, slug, name, created_at FROM workspaces WHERE id = $1", [workspaceId]);

    const row = result.rows[0];
    if (!row) {
      throw new NotFoundError("Workspace not found");
    }
    return WorkspaceSchema.parse({
      id: row.id,
      slug: row.slug,
      name: row.name,
      createdAt: row.created_at,
    });
  }

  /**
   * Session-bootstrap listing for GET /v1/workspaces (app login flow).
   * The env-configured owner must never be locked out by a missing
   * workspace row or a DB outage right after a valid login:
   * - empty list for the owner -> idempotently create workspace+membership
   * - DB unreachable for the owner -> clearly-labeled degraded workspace
   *   (session establishes honestly; DB-backed screens still fail
   *   individually, nothing is claimed persisted)
   * Non-owners get the plain list; their errors propagate unchanged.
   */
  public async listForSessionBootstrap(
    userId: string,
    ownerUserId: string | undefined,
  ): Promise<{
    workspaces: Array<{ workspace: Workspace; role: WorkspaceRole; degraded?: boolean }>;
    degraded: boolean;
  }> {
    const isOwner = Boolean(ownerUserId?.trim()) && userId === ownerUserId?.trim();
    try {
      const list = await this.listWorkspacesWithRoleForUser(userId);
      if (list.length > 0 || !isOwner) {
        return { workspaces: list, degraded: false };
      }
      const created = await this.ensureOwnerWorkspace(userId);
      return { workspaces: [{ workspace: created, role: "owner" }], degraded: false };
    } catch (error) {
      if (!isOwner) throw error;
      return {
        workspaces: [{
          workspace: WorkspaceSchema.parse({
            id: "owner-bootstrap",
            slug: "owner-bootstrap",
            name: "Trinity Owner (staging degraded)",
            createdAt: new Date(0).toISOString(),
          }),
          role: "owner",
          degraded: true,
        }],
        degraded: true,
      };
    }
  }

  /** Idempotent owner workspace: reuse slug row, ensure owner membership. */
  public async ensureOwnerWorkspace(ownerUserId: string): Promise<Workspace> {
    const slug = "trinity-owner";
    const existing = await this.db.query<{
      id: string; slug: string; name: string; created_at: string;
    }>("SELECT id, slug, name, created_at FROM workspaces WHERE slug = $1", [slug]);
    const row = existing.rows[0];
    if (!row) {
      const created = await this.createWorkspace({
        slug, name: "Trinity Owner", ownerUserId,
      });
      return created.workspace;
    }
    const membership = await this.getMembership(row.id, ownerUserId);
    if (!membership) {
      await this.db.query(
        "INSERT INTO workspace_memberships (workspace_id, user_id, role, created_at) VALUES ($1, $2, $3, $4)",
        [row.id, ownerUserId, "owner", new Date().toISOString()],
      );
    }
    return WorkspaceSchema.parse({
      id: row.id, slug: row.slug, name: row.name, createdAt: row.created_at,
    });
  }

  /** C-011: web contract shape [{ workspace, role }] for GET /v1/workspaces. */
  public async listWorkspacesWithRoleForUser(
    userId: string,
  ): Promise<Array<{ workspace: Workspace; role: WorkspaceRole }>> {
    const result = await this.db.query<{
      id: string;
      slug: string;
      name: string;
      created_at: string;
      role: string;
    }>(
      `SELECT w.id, w.slug, w.name, w.created_at, wm.role
       FROM workspaces w
       INNER JOIN workspace_memberships wm ON wm.workspace_id = w.id
       WHERE wm.user_id = $1
       ORDER BY w.created_at ASC
       LIMIT 200`,
      [userId],
    );
    return result.rows.map((row) => ({
      workspace: WorkspaceSchema.parse({
        id: row.id,
        slug: row.slug,
        name: row.name,
        createdAt: row.created_at,
      }),
      role: WorkspaceRoleSchema.parse(row.role),
    }));
  }
}
