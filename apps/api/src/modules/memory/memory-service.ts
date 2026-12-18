import { randomUUID } from "node:crypto";
import { MemoryRecordSchema, type MemoryRecord } from "@triapp/contracts";
import type { DatabaseClient } from "../../db/types.js";
import { AuthorizationError, ValidationError } from "../../errors/app-error.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export interface StoreMemoryInput {
  workspaceId: string;
  actorUserId: string;
  category: MemoryRecord["category"];
  epistemicType: MemoryRecord["epistemicType"];
  provenance: string;
  confidence: number;
  sensitivity: MemoryRecord["sensitivity"];
  content: string;
  now?: Date;
}

export class ScopedMemoryService {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;

  public constructor(db: DatabaseClient, workspaces: WorkspaceService) {
    this.db = db;
    this.workspaces = workspaces;
  }

  public async store(input: StoreMemoryInput): Promise<MemoryRecord> {
    const membership = await this.workspaces.assertWorkspaceAccess(
      input.workspaceId,
      input.actorUserId,
      "member",
    );
    if (input.sensitivity === "owner_private" && membership.role !== "owner") {
      throw new AuthorizationError(
        "Only workspace owners can store owner_private memories",
        "AUTHORIZATION_DENIED",
      );
    }
    if (!input.provenance.trim() || !input.content.trim()) {
      throw new ValidationError("provenance and content are required");
    }

    const id = randomUUID();
    const createdAt = (input.now ?? new Date()).toISOString();
    const record = MemoryRecordSchema.parse({
      schemaVersion: 1,
      id,
      workspaceId: input.workspaceId,
      category: input.category,
      epistemicType: input.epistemicType,
      provenance: input.provenance.trim(),
      confidence: input.confidence,
      sensitivity: input.sensitivity,
      content: input.content.trim(),
      createdAt,
    });

    await this.db.query(
      `INSERT INTO memory_records
        (id, workspace_id, category, epistemic_type, provenance, confidence, sensitivity, content, archived, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        record.id,
        record.workspaceId,
        record.category,
        record.epistemicType,
        record.provenance,
        record.confidence,
        record.sensitivity,
        record.content,
        false,
        record.createdAt,
      ],
    );

    return record;
  }

  public async queryWorkspaceMemories(params: {
    workspaceId: string;
    actorUserId: string;
    category?: MemoryRecord["category"];
    epistemicType?: MemoryRecord["epistemicType"];
  }): Promise<MemoryRecord[]> {
    const membership = await this.workspaces.assertWorkspaceAccess(
      params.workspaceId,
      params.actorUserId,
      "viewer",
    );

    const rows = await this.db.query<{
      id: string;
      workspace_id: string;
      category: string;
      epistemic_type: string;
      provenance: string;
      confidence: number;
      sensitivity: string;
      content: string;
      created_at: string;
    }>(
      `SELECT id, workspace_id, category, epistemic_type, provenance, confidence, sensitivity, content, created_at
       FROM memory_records
       WHERE workspace_id = $1 AND archived = $2
       ORDER BY created_at ASC`,
      [params.workspaceId, false],
    );

    return rows.rows
      .filter((row) => {
        if (row.sensitivity === "owner_private" && membership.role !== "owner") {
          return false;
        }
        if (params.category && row.category !== params.category) {
          return false;
        }
        if (params.epistemicType && row.epistemic_type !== params.epistemicType) {
          return false;
        }
        return true;
      })
      .map((row) =>
        MemoryRecordSchema.parse({
          schemaVersion: 1,
          id: row.id,
          workspaceId: row.workspace_id,
          category: row.category,
          epistemicType: row.epistemic_type,
          provenance: row.provenance,
          confidence: Number(row.confidence),
          sensitivity: row.sensitivity,
          content: row.content,
          createdAt: row.created_at,
        }),
      );
  }
}
