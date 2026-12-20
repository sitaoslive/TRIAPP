import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { ValidationError } from "../../errors/app-error.js";
import { detectPromptInjection, sanitizeDocumentText } from "../security/untrusted-content.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

const ALLOWED_DOC_MIMES = new Set([
  "text/plain",
  "text/markdown",
  "application/json",
  "text/csv",
  "text/html",
]);

const MAX_DOC_BYTES = 512 * 1024; // 512 KiB

export interface IngestedDocumentRecord {
  id: string;
  workspaceId: string;
  filename: string;
  mimeType: string;
  contentSha256: string;
  byteSize: number;
  sourceAttribution: string;
  parsedText: string;
  /** C-017: stored text is data-only; signals quarantine it from instruction use. */
  trustLevel: "untrusted_data_only";
  injectionSignals: string[];
  deduplicated: boolean;
  createdAt: string;
}

/**
 * Prompt 03 Sections 25 & 38: Secure Knowledge Document Ingestion.
 * Validates MIME & size, hashes content for workspace deduplication, and strips
 * control/script payloads so untrusted documents never become trusted instructions.
 */
export class DocumentIngestionService {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;

  public constructor(db: DatabaseClient, workspaces: WorkspaceService) {
    this.db = db;
    this.workspaces = workspaces;
  }

  public async ingest(params: {
    workspaceId: string;
    actorUserId: string;
    filename: string;
    mimeType: string;
    sourceAttribution: string;
    rawContent: string;
    now?: Date;
  }): Promise<IngestedDocumentRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const mimeType = params.mimeType.trim().toLowerCase();
    if (!ALLOWED_DOC_MIMES.has(mimeType)) {
      throw new ValidationError(`Unsupported document MIME type: ${mimeType}`);
    }
    const byteSize = Buffer.byteLength(params.rawContent, "utf8");
    if (byteSize === 0 || byteSize > MAX_DOC_BYTES) {
      throw new ValidationError(`Document size must be between 1 and ${MAX_DOC_BYTES} bytes`);
    }

    const sanitized = sanitizeDocumentText(params.rawContent);
    const injectionSignals = detectPromptInjection(sanitized).signals;
    const contentSha256 = createHash("sha256").update(sanitized).digest("hex");

    const existing = await this.db.query<{
      id: string;
      filename: string;
      mime_type: string;
      byte_size: number | string;
      source_attribution: string;
      parsed_text: string;
      created_at: string;
    }>(
      `SELECT id, filename, mime_type, byte_size, source_attribution, parsed_text, created_at
       FROM knowledge_documents
       WHERE workspace_id = $1 AND content_sha256 = $2`,
      [params.workspaceId, contentSha256],
    );
    if (existing.rows[0]) {
      const row = existing.rows[0];
      return {
        id: row.id,
        workspaceId: params.workspaceId,
        filename: row.filename,
        mimeType: row.mime_type,
        contentSha256,
        byteSize: Number(row.byte_size),
        sourceAttribution: row.source_attribution,
        parsedText: row.parsed_text,
        trustLevel: "untrusted_data_only",
        injectionSignals: detectPromptInjection(row.parsed_text).signals,
        deduplicated: true,
        createdAt: row.created_at,
      };
    }

    const id = randomUUID();
    const createdAt = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO knowledge_documents
        (id, workspace_id, filename, mime_type, content_sha256, byte_size, source_attribution, parsed_text, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        params.workspaceId,
        params.filename.trim(),
        mimeType,
        contentSha256,
        byteSize,
        params.sourceAttribution.trim(),
        sanitized,
        createdAt,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      filename: params.filename.trim(),
      mimeType,
      contentSha256,
      byteSize,
      sourceAttribution: params.sourceAttribution.trim(),
      parsedText: sanitized,
      trustLevel: "untrusted_data_only",
      injectionSignals,
      deduplicated: false,
      createdAt,
    };
  }
}
