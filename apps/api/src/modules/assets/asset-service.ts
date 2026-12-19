import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { NotFoundError, ValidationError } from "../../errors/app-error.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type PrivateAssetType =
  | "digital_product"
  | "art_design"
  | "video"
  | "image"
  | "document"
  | "software_artifact"
  | "agent_evidence";

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "application/json",
  "application/zip",
  "text/plain",
  "text/markdown",
  "text/html",
  "image/png",
  "image/jpeg",
  "image/webp",
  "video/mp4",
  "model/gltf-binary",
]);

export interface PrivateAssetRecord {
  id: string;
  workspaceId: string;
  ownerUserId: string;
  assetType: PrivateAssetType;
  filename: string;
  mimeType: string;
  byteSize: number;
  sha256Checksum: string;
  storageKey: string;
  version: number;
  metadata: Record<string, unknown>;
  createdAt: string;
}

/**
 * Prompt 02 Section 39: Canonical Private Asset Foundation.
 * Enforces workspace isolation, MIME allowlist, SHA-256 integrity, and versioning.
 */
export class PrivateAssetService {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;

  public constructor(db: DatabaseClient, workspaces: WorkspaceService) {
    this.db = db;
    this.workspaces = workspaces;
  }

  public async registerAsset(params: {
    workspaceId: string;
    actorUserId: string;
    assetType: PrivateAssetType;
    filename: string;
    mimeType: string;
    content: Buffer | string;
    version?: number;
    metadata?: Record<string, unknown>;
    now?: Date;
  }): Promise<PrivateAssetRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const safeFilename = params.filename.trim();
    if (!safeFilename || safeFilename.includes("..") || safeFilename.includes("/") || safeFilename.includes("\\")) {
      throw new ValidationError("Invalid asset filename");
    }
    const mimeType = params.mimeType.trim().toLowerCase();
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      throw new ValidationError(`Unsupported asset MIME type: ${mimeType}`);
    }

    const buf = typeof params.content === "string" ? Buffer.from(params.content, "utf8") : params.content;
    const sha256Checksum = createHash("sha256").update(buf).digest("hex");
    const id = randomUUID();
    const version = params.version ?? 1;
    const storageKey = `workspaces/${params.workspaceId}/${params.assetType}/${id}/v${version}/${safeFilename}`;
    const nowIso = (params.now ?? new Date()).toISOString();
    const metadata = params.metadata ?? {};

    await this.db.query(
      `INSERT INTO private_assets
        (id, workspace_id, owner_user_id, asset_type, filename, mime_type, byte_size,
         sha256_checksum, storage_key, version, metadata_json, deleted_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NULL, $12, $13)`,
      [
        id,
        params.workspaceId,
        params.actorUserId,
        params.assetType,
        safeFilename,
        mimeType,
        buf.byteLength,
        sha256Checksum,
        storageKey,
        version,
        JSON.stringify(metadata),
        nowIso,
        nowIso,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      ownerUserId: params.actorUserId,
      assetType: params.assetType,
      filename: safeFilename,
      mimeType,
      byteSize: buf.byteLength,
      sha256Checksum,
      storageKey,
      version,
      metadata,
      createdAt: nowIso,
    };
  }

  public async getAsset(params: {
    workspaceId: string;
    actorUserId: string;
    assetId: string;
  }): Promise<PrivateAssetRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      owner_user_id: string;
      asset_type: PrivateAssetType;
      filename: string;
      mime_type: string;
      byte_size: number | string;
      sha256_checksum: string;
      storage_key: string;
      version: number | string;
      metadata_json: string;
      created_at: string;
    }>(
      `SELECT id, workspace_id, owner_user_id, asset_type, filename, mime_type, byte_size,
              sha256_checksum, storage_key, version, metadata_json, created_at
       FROM private_assets
       WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
      [params.assetId, params.workspaceId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError(`Private asset not found in workspace: ${params.assetId}`);
    }
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      ownerUserId: row.owner_user_id,
      assetType: row.asset_type,
      filename: row.filename,
      mimeType: row.mime_type,
      byteSize: Number(row.byte_size),
      sha256Checksum: row.sha256_checksum,
      storageKey: row.storage_key,
      version: Number(row.version),
      metadata: JSON.parse(row.metadata_json) as Record<string, unknown>,
      createdAt: row.created_at,
    };
  }
}
