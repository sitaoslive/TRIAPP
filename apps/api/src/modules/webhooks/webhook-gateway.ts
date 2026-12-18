import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { AuthorizationError, ValidationError } from "../../errors/app-error.js";
import type { EventOutboxService } from "../events/outbox-service.js";

export interface WebhookIngestInput {
  provider: string;
  externalEventId: string;
  workspaceId: string;
  rawPayload: string;
  signatureHex: string;
  timestampSeconds: number;
  signingSecret: string;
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

  public constructor(db: DatabaseClient, outbox: EventOutboxService) {
    this.db = db;
    this.outbox = outbox;
  }

  public static signPayload(timestampSeconds: number, rawPayload: string, secret: string): string {
    return createHmac("sha256", secret).update(`${timestampSeconds}.${rawPayload}`).digest("hex");
  }

  public async ingest(input: WebhookIngestInput): Promise<WebhookIngestResult> {
    if (!input.provider.trim() || !input.externalEventId.trim() || !input.signingSecret.trim()) {
      throw new ValidationError("provider, externalEventId, and signingSecret are required");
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
      input.signingSecret,
    );
    const expectedBuf = Buffer.from(expectedHex, "utf8");
    const providedBuf = Buffer.from(input.signatureHex.trim(), "utf8");
    const valid =
      expectedBuf.length === providedBuf.length && timingSafeEqual(expectedBuf, providedBuf);

    if (!valid) {
      throw new AuthorizationError(
        "Webhook signature verification failed",
        "AUTHORIZATION_DENIED",
      );
    }

    const payloadSha256 = createHash("sha256").update(input.rawPayload).digest("hex");

    const existing = await this.db.query<{ id: string; payload_sha256: string }>(
      `SELECT id, payload_sha256 FROM webhook_receipts WHERE provider = $1 AND external_event_id = $2`,
      [input.provider.trim(), input.externalEventId.trim()],
    );
    if (existing.rows[0]) {
      return {
        receiptId: existing.rows[0].id,
        provider: input.provider.trim(),
        externalEventId: input.externalEventId.trim(),
        status: "duplicate",
        payloadSha256: existing.rows[0].payload_sha256,
      };
    }

    const receiptId = randomUUID();
    const nowIso = now.toISOString();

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

    return {
      receiptId,
      provider: input.provider.trim(),
      externalEventId: input.externalEventId.trim(),
      status: "accepted",
      payloadSha256,
    };
  }
}
