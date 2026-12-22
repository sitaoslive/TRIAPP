import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { AuthorizationError, ConflictError, ValidationError } from "../../errors/app-error.js";
import { verifyGhlEd25519WebhookSignature } from "../intelligence/source-of-truth-registry.js";
import type { EventOutboxService } from "../events/outbox-service.js";

export interface WebhookIngestInput {
  provider: string;
  externalEventId: string;
  workspaceId: string;
  rawPayload: string;
  signatureHex: string;
  timestampSeconds: number;
  /**
   * C-007 deprecated: caller-supplied secret is honored ONLY in the test
   * sandbox. In every other environment the secret must come from server
   * configuration (providerSecrets); a mismatched caller secret is rejected.
   */
  signingSecret?: string;
  maxSkewSeconds?: number;
  now?: Date;
}

export interface WebhookIngestResult {
  receiptId: string;
  provider: string;
  externalEventId: string;
  status: "accepted" | "duplicate";
  payloadSha256: string;
}

/**
 * Prompt 02 Section 31: Secure External Webhook Intake Framework.
 * Verifies HMAC-SHA256 signature, timestamp replay window, and durable deduplication.
 */
export class WebhookGateway {
  private readonly db: DatabaseClient;
  private readonly outbox: EventOutboxService;
  private readonly providerSecrets: Readonly<Record<string, string>>;

  public constructor(
    db: DatabaseClient,
    outbox: EventOutboxService,
    options: { providerSecrets?: Readonly<Record<string, string>> } = {},
  ) {
    this.db = db;
    this.outbox = outbox;
    this.providerSecrets = Object.fromEntries(
      Object.entries(options.providerSecrets ?? {})
        .filter(([, v]) => v.trim().length >= 16)
        .map(([k, v]) => [k.trim().toLowerCase(), v]),
    );
  }

  /** Parse TRINITY_WEBHOOK_SECRETS_JSON ({"provider":"secret",...}); invalid = empty (fail-closed). */
  public static providerSecretsFromEnv(
    env: Record<string, string | undefined> = process.env,
  ): Record<string, string> {
    const raw = env.TRINITY_WEBHOOK_SECRETS_JSON?.trim();
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      return Object.fromEntries(
        Object.entries(parsed as Record<string, unknown>)
          .filter(([, v]) => typeof v === "string" && v.length >= 16) as Array<[string, string]>,
      );
    } catch { return {}; }
  }

  public static signPayload(timestampSeconds: number, rawPayload: string, secret: string): string {
    return createHmac("sha256", secret).update(`${timestampSeconds}.${rawPayload}`).digest("hex");
  }

  public async ingestGhl(input: { rawBody: string; signatureBase64: string; publicKeyPem: string; expectedLocationId?: string; now?: Date }) {
    if (!input.expectedLocationId || !verifyGhlEd25519WebhookSignature(input)) throw new AuthorizationError("GHL signature or configured location missing/invalid");
    let body: unknown;
    try { body = JSON.parse(input.rawBody); } catch { throw new ValidationError("Malformed signed GHL JSON"); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ValidationError("Invalid GHL webhook body");
    const data = body as Record<string, unknown>;
    if (data.locationId !== input.expectedLocationId) throw new AuthorizationError("GHL location mismatch");
    const type = data.type;
    const supported = ["ContactCreate", "ContactUpdate", "ContactDelete", "ContactDndUpdate", "OpportunityCreate", "OpportunityUpdate", "OpportunityDelete", "OpportunityStageUpdate", "OpportunityStatusUpdate"];
    if (typeof type !== "string" || !supported.includes(type)) throw new ValidationError("Unsupported GHL notification type; payment authority remains with processor");
    if (data.origin === "triapp_sync") return { accepted: true, ignoredLoop: true, verifiedEd25519: true, status: "ignored_loop" as const };
    if (typeof data.id !== "string" || !data.id.trim() || data.id.length > 200) throw new ValidationError("GHL external entity id required");
    const entityType = type.startsWith("Contact") ? "contact" : "opportunity";
    const externalId = data.id;
    const locationId = input.expectedLocationId;
    const now = input.now ?? new Date();
    const digest = createHash("sha256").update(input.rawBody).digest("hex");
    const eventId = `${locationId}:${digest}`;
    return this.db.withTransaction(async tx => {
      const mappings = await tx.query<{ id: string; workspace_id: string; internal_entity_id: string; sync_status: string; last_verified_at: string | null }>(
        `SELECT id, workspace_id, internal_entity_id, sync_status, last_verified_at FROM integration_sync_mappings
         WHERE external_provider = 'ghl' AND external_account_id = $1 AND external_entity_type = $2 AND external_entity_id = $3 AND source_of_truth = 'ghl' AND last_verified_at IS NOT NULL`,
        [locationId, entityType, externalId],
      );
      const mapping = mappings.rows[0];
      if (mappings.rows.length !== 1 || !mapping || !["synced", "pending_verification"].includes(mapping.sync_status)) throw new ConflictError("GHL entity has no unique trusted workspace mapping; reconciliation required");
      if (data.workspaceId !== undefined && data.workspaceId !== mapping.workspace_id) throw new AuthorizationError("Webhook workspace conflicts with trusted mapping");
      const receiptId = randomUUID();
      const inserted = await tx.query(
        `INSERT INTO webhook_receipts (id, provider, external_event_id, workspace_id, signature_verified, payload_sha256, status, received_at)
         VALUES ($1, 'ghl', $2, $3, $4, $5, 'accepted', $6) ON CONFLICT (provider, external_event_id) DO NOTHING`,
        [receiptId, eventId, mapping.workspace_id, true, digest, now.toISOString()],
      );
      if (inserted.rowCount === 0) return { accepted: true, ignoredLoop: false, verifiedEd25519: true, status: "duplicate" as const };
      await tx.query("UPDATE integration_sync_mappings SET sync_status = 'pending_verification', last_known_version = last_known_version + 1, conflict_state = NULL WHERE id = $1 AND workspace_id = $2", [mapping.id, mapping.workspace_id]);
      await this.outbox.enqueue({ eventId: `webhook.ghl:${eventId}`, workspaceId: mapping.workspace_id, eventType: "webhook.ghl.received", payload: { receiptId, locationId, entityType, externalId, internalEntityId: mapping.internal_entity_id, notificationType: type, payloadSha256: digest, requiresReadback: true }, now }, tx);
      return { accepted: true, ignoredLoop: false, verifiedEd25519: true, status: "accepted" as const, receiptId, reconciliationRequired: true };
    });
  }

  public async ingest(input: WebhookIngestInput): Promise<WebhookIngestResult> {
    if (!input.provider.trim() || !input.externalEventId.trim() || !input.workspaceId.trim()) {
      throw new ValidationError("provider, externalEventId and workspaceId are required");
    }
    if (!Number.isInteger(input.timestampSeconds) || input.timestampSeconds <= 0) {
      throw new ValidationError("timestampSeconds must be a positive integer epoch");
    }
    if (input.maxSkewSeconds !== undefined &&
        (!Number.isFinite(input.maxSkewSeconds) || input.maxSkewSeconds < 0 || input.maxSkewSeconds > 3600)) {
      throw new ValidationError("maxSkewSeconds must be between 0 and 3600");
    }
    if (!/^[0-9a-fA-F]+$/.test(input.signatureHex.trim())) {
      throw new AuthorizationError("Webhook signature is not hex; rejected", "AUTHORIZATION_DENIED");
    }
    if (input.provider.trim().toLowerCase() === "ghl") throw new AuthorizationError("GHL must use the signed location-bound native webhook endpoint");
    // C-007: secret comes from server config, never from the caller.
    const serverSecret = this.providerSecrets[input.provider.trim().toLowerCase()];
    let signingSecret: string;
    if (serverSecret) {
      if (input.signingSecret && input.signingSecret !== serverSecret) {
        throw new AuthorizationError(
          "Caller-supplied signingSecret does not match server configuration; rejected",
          "AUTHORIZATION_DENIED",
        );
      }
      signingSecret = serverSecret;
    } else if (input.signingSecret?.trim() && process.env.NODE_ENV === "test") {
      signingSecret = input.signingSecret; // sandbox-only legacy path
    } else {
      throw new AuthorizationError(
        `No server-side webhook secret configured for provider "${input.provider.trim()}"; ingestion fails closed`,
        "AUTHORIZATION_DENIED",
      );
    }

    const now = input.now ?? new Date();
    const maxSkew = input.maxSkewSeconds ?? 300;
    const nowSeconds = Math.floor(now.getTime() / 1000);
    if (Math.abs(nowSeconds - input.timestampSeconds) > maxSkew) {
      throw new AuthorizationError(
        "Webhook timestamp outside allowed replay window",
        "AUTHORIZATION_DENIED",
      );
    }

    const expectedHex = WebhookGateway.signPayload(
      input.timestampSeconds,
      input.rawPayload,
      signingSecret,
    );
    const expectedBuf = Buffer.from(expectedHex, "utf8");
    const providedBuf = Buffer.from(input.signatureHex.trim().toLowerCase(), "utf8");
    const valid =
      expectedBuf.length === providedBuf.length && timingSafeEqual(expectedBuf, providedBuf);

    if (!valid) {
      throw new AuthorizationError(
        "Webhook signature verification failed",
        "AUTHORIZATION_DENIED",
      );
    }

    const payloadSha256 = createHash("sha256").update(input.rawPayload).digest("hex");

    const findExisting = async (): Promise<WebhookIngestResult | null> => {
      const existing = await this.db.query<{
        id: string; payload_sha256: string; workspace_id: string;
      }>(
        `SELECT id, payload_sha256, workspace_id FROM webhook_receipts WHERE provider = $1 AND external_event_id = $2`,
        [input.provider.trim(), input.externalEventId.trim()],
      );
      const row = existing.rows[0];
      if (!row) return null;
      // Same event id carrying a DIFFERENT payload or workspace is not a
      // benign replay — it is a forgery/confusion attempt. Reject loudly
      // instead of silently acknowledging it as a duplicate.
      if (row.payload_sha256 !== payloadSha256 || row.workspace_id !== input.workspaceId) {
        throw new ConflictError(
          "Webhook event id already recorded with a different payload or workspace; rejected",
          "IDEMPOTENCY_CONFLICT",
        );
      }
      return {
        receiptId: row.id,
        provider: input.provider.trim(),
        externalEventId: input.externalEventId.trim(),
        status: "duplicate",
        payloadSha256: row.payload_sha256,
      };
    };
    const duplicate = await findExisting();
    if (duplicate) return duplicate;

    const receiptId = randomUUID();
    const nowIso = now.toISOString();

    try {
      await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO webhook_receipts
          (id, provider, external_event_id, workspace_id, signature_verified, payload_sha256, status, received_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'accepted', $7)`,
        [
          receiptId,
          input.provider.trim(),
          input.externalEventId.trim(),
          input.workspaceId,
          true,
          payloadSha256,
          nowIso,
        ],
      );
      await this.outbox.enqueue(
        {
          eventId: `webhook.${input.provider.trim()}:${input.externalEventId.trim()}`,
          workspaceId: input.workspaceId,
          eventType: `webhook.${input.provider.trim()}.received`,
          payload: {
            receiptId,
            provider: input.provider.trim(),
            externalEventId: input.externalEventId.trim(),
            payloadSha256,
          },
          now,
        },
        tx,
      );
      });
    } catch (err) {
      // Concurrent duplicate delivery: the unique (provider,
      // external_event_id) guard fired. Resolve as duplicate (or payload
      // conflict) instead of surfacing a raw DB error / double-processing.
      // DB layers wrap errors (e.g. "SQLite query failed"); walk the cause
      // chain for the underlying constraint message.
      const messages: string[] = [];
      let cursor: unknown = err;
      while (cursor instanceof Error) {
        messages.push(cursor.message);
        cursor = cursor.cause;
      }
      if (/unique|duplicate key/i.test(messages.join(" | "))) {
        const raced = await findExisting();
        if (raced) return raced;
      }
      throw err;
    }

    return {
      receiptId,
      provider: input.provider.trim(),
      externalEventId: input.externalEventId.trim(),
      status: "accepted",
      payloadSha256,
    };
  }
}
