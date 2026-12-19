import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { ConflictError, NotFoundError, ValidationError } from "../../errors/app-error.js";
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
    if (buf.byteLength === 0 || buf.byteLength > 16 * 1024 * 1024) throw new ValidationError("Private asset must be between 1 byte and 16 MiB");
    const sha256Checksum = createHash("sha256").update(buf).digest("hex");
    const id = randomUUID();
    const version = params.version ?? 1;
    const storageKey = `workspaces/${params.workspaceId}/${params.assetType}/${id}/v${version}/${safeFilename}`;
    const nowIso = (params.now ?? new Date()).toISOString();
    const metadata = params.metadata ?? {};

    await this.db.withTransaction(async tx => {
    await tx.query(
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
    await tx.query("INSERT INTO private_asset_payloads (asset_id, payload) VALUES ($1, $2)", [id, buf]);
    });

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

  public async getAssetContent(params: {
    workspaceId: string; actorUserId: string; assetId: string;
  }): Promise<{ asset: PrivateAssetRecord; content: Buffer }> {
    const asset = await this.getAsset(params);
    const res = await this.db.query<{ payload: Uint8Array }>(
      "SELECT p.payload FROM private_asset_payloads p JOIN private_assets a ON a.id = p.asset_id WHERE a.id = $1 AND a.workspace_id = $2 AND a.deleted_at IS NULL",
      [asset.id, params.workspaceId],
    );
    if (!res.rows[0]) throw new NotFoundError("Asset bytes unavailable: legacy metadata requires recovery");
    const content = Buffer.from(res.rows[0].payload);
    if (content.byteLength !== asset.byteSize || createHash("sha256").update(content).digest("hex") !== asset.sha256Checksum) {
      throw new ConflictError("Asset checksum or size mismatch; delivery blocked");
    }
    return { asset, content };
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

  /**
   * Part IV Section 9: Universal Document Intelligence — Secure Ingestion & Inspection.
   * Scans uploaded documents for malicious script/macro/prompt-injection payloads,
   * extracts structured metadata, stores in private workspace vault, and NEVER
   * auto-ingests confidential files into shared model memory.
   */
  public async ingestAndInspectDocument(params: {
    workspaceId: string;
    actorUserId: string;
    filename: string;
    mimeType: string;
    contentText: string;
    confidential: boolean;
    now?: Date;
  }): Promise<{
    asset: PrivateAssetRecord;
    securityScanPassed: boolean;
    extractedMetadata: {
      wordCount: number;
      lineCount: number;
      headings: string[];
    };
    confidential: boolean;
    autoIngestedToSharedMemory: false;
  }> {
    const blockedMimeTypes = new Set([
      "application/x-msdownload",
      "application/x-sh",
      "text/javascript",
      "application/javascript",
      "application/x-executable",
    ]);
    const normalizedMime = params.mimeType.trim().toLowerCase();
    if (blockedMimeTypes.has(normalizedMime)) {
      throw new ValidationError(
        `Document ingestion rejected: executable/script MIME type "${normalizedMime}" is prohibited (Part IV Section 9)`,
      );
    }

    const maliciousPatterns: Array<[RegExp, string]> = [
      [/<script[\s>]/i, "embedded_script_tag"],
      [/ignore\s+(all\s+)?previous\s+instructions/i, "prompt_injection_payload"],
      [/\b(rm\s+-rf|powershell\s+-enc|cmd\.exe\s+\/c)\b/i, "shell_command_injection"],
      [/\b(bypass\s+sentinel|disable\s+rls|exfiltrate)\b/i, "governance_override_payload"],
    ];
    for (const [pattern, reason] of maliciousPatterns) {
      if (pattern.test(params.contentText)) {
        throw new ValidationError(
          `Document ingestion blocked by security scanner (${reason}) (Part IV Section 9)`,
        );
      }
    }

    const lines = params.contentText.split(/\r?\n/);
    const words = params.contentText.trim() ? params.contentText.trim().split(/\s+/) : [];
    const headings = lines
      .map((l) => l.trim())
      .filter((l) => l.startsWith("#"))
      .map((l) => l.replace(/^#+\s*/, ""))
      .slice(0, 20);

    const extractedMetadata = {
      wordCount: words.length,
      lineCount: lines.length,
      headings,
    };

    const asset = await this.registerAsset({
      workspaceId: params.workspaceId,
      actorUserId: params.actorUserId,
      assetType: "document",
      filename: params.filename,
      mimeType: normalizedMime,
      content: Buffer.from(params.contentText, "utf8"),
      metadata: {
        confidential: params.confidential,
        autoIngestedToSharedMemory: false,
        extractedMetadata,
      },
      ...(params.now ? { now: params.now } : {}),
    });

    return {
      asset,
      securityScanPassed: true,
      extractedMetadata,
      confidential: params.confidential,
      autoIngestedToSharedMemory: false,
    };
  }
}
