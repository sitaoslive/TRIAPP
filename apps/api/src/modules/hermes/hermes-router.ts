import { randomUUID } from "node:crypto";
import {
  HermesChannelSchema,
  HermesDispatchRecordSchema,
  type HermesChannel,
  type HermesDispatchRecord,
} from "@triapp/contracts";
import type { DatabaseClient } from "../../db/types.js";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";

export interface HermesTransportAdapter {
  readonly channel: HermesChannel;
  readonly verified: boolean;
  send(input: {
    workspaceId: string;
    recipient: string;
    subject?: string;
    body: string;
    idempotencyKey: string;
  }): Promise<{ providerMessageId: string }>;
}

/** Real webhook transport (B-004). verified=true only when URL configured;
 * delivery requires 2xx from receiver; idempotency key forwarded. */
export class WebhookHermesTransport implements HermesTransportAdapter {
  public readonly channel = "webhook" as const;
  public readonly verified: boolean;
  private readonly url: string | undefined;
  private readonly secret: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  public constructor(config: { url?: string; secret?: string; fetchImpl?: typeof fetch; timeoutMs?: number }) {
    this.url = config.url?.trim() || undefined;
    if (this.url && !this.url.startsWith("http://") && !this.url.startsWith("https://")) {
      throw new ValidationError("Hermes webhook url must start with http:// or https://");
    }
    this.secret = config.secret?.trim() || undefined;
    this.verified = Boolean(this.url);
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 15000;
  }
  public async send(input: { workspaceId: string; recipient: string; subject?: string; body: string; idempotencyKey: string }): Promise<{ providerMessageId: string }> {
    if (!this.url) throw new PolicyBlockedError("Hermes webhook transport not configured", "TRANSPORT_UNCONFIGURED", 503);
    const response = await this.fetchImpl(this.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": input.idempotencyKey,
        ...(this.secret ? { "X-Internal-Worker-Secret": this.secret } : {}) },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new PolicyBlockedError(`Hermes webhook HTTP ${response.status}`, "TRANSPORT_UNCONFIGURED", 502);
    const payload = await response.json().catch(() => ({})) as { id?: string; providerMessageId?: string };
    return { providerMessageId: payload.providerMessageId ?? payload.id ?? input.idempotencyKey };
  }
}

export interface QuietHoursConfig {
  timeZone: string;
  startHour: number; // inclusive, e.g. 20 (8 PM)
  endHour: number; // exclusive, e.g. 6 (6 AM)
}

export const DEFAULT_QUIET_HOURS: QuietHoursConfig = {
  timeZone: "America/New_York",
  startHour: 20,
  endHour: 6,
};

export function isWithinQuietHours(date: Date, config: QuietHoursConfig = DEFAULT_QUIET_HOURS): boolean {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: config.timeZone,
    hour: "numeric",
    hour12: false,
  });
  const hourStr = formatter.format(date);
  const hour = Number.parseInt(hourStr, 10) % 24;

  if (config.startHour > config.endHour) {
    // Overnight window, e.g. 20:00 -> 06:00
    return hour >= config.startHour || hour < config.endHour;
  }
  return hour >= config.startHour && hour < config.endHour;
}

export interface HermesDispatchInput {
  workspaceId: string;
  idempotencyKey: string;
  channel: HermesChannel;
  recipient: string;
  subject?: string;
  body: string;
  respectQuietHours?: boolean;
  now?: Date;
}

export class HermesRouter {
  private readonly db: DatabaseClient;
  private readonly transports = new Map<HermesChannel, HermesTransportAdapter>();
  private readonly quietHours: QuietHoursConfig;

  public constructor(
    db: DatabaseClient,
    options?: {
      transports?: readonly HermesTransportAdapter[];
      quietHours?: QuietHoursConfig;
    },
  ) {
    this.db = db;
    this.quietHours = options?.quietHours ?? DEFAULT_QUIET_HOURS;
    for (const adapter of options?.transports ?? []) {
      this.transports.set(adapter.channel, adapter);
    }
  }

  public transportStatus(): Array<{ channel: HermesChannel; configured: boolean; verified: boolean }> {
    return (["email", "sms", "push", "webhook"] as HermesChannel[]).map((channel) => {
      const adapter = this.transports.get(channel);
      return { channel, configured: Boolean(adapter), verified: adapter?.verified ?? false };
    });
  }

  public registerTransport(adapter: HermesTransportAdapter): void {
    this.transports.set(adapter.channel, adapter);
  }

  public async suppressRecipient(params: {
    workspaceId: string;
    channel: HermesChannel;
    recipient: string;
    reason: string;
    now?: Date;
  }): Promise<void> {
    const channel = HermesChannelSchema.parse(params.channel);
    const recipient = params.recipient.trim().toLowerCase();
    if (!recipient || !params.reason.trim()) {
      throw new ValidationError("recipient and reason are required for suppression");
    }
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO hermes_suppressions (workspace_id, channel, recipient, reason, created_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (workspace_id, channel, recipient) DO UPDATE SET
         reason = EXCLUDED.reason`,
      [params.workspaceId, channel, recipient, params.reason.trim(), nowIso],
    );
  }

  public async isSuppressed(
    workspaceId: string,
    channel: HermesChannel,
    recipient: string,
  ): Promise<boolean> {
    const res = await this.db.query<{ recipient: string }>(
      `SELECT recipient FROM hermes_suppressions
       WHERE workspace_id = $1 AND channel = $2 AND recipient = $3`,
      [workspaceId, channel, recipient.trim().toLowerCase()],
    );
    return res.rows.length > 0;
  }

  public async dispatch(input: HermesDispatchInput): Promise<HermesDispatchRecord> {
    const channel = HermesChannelSchema.parse(input.channel);
    const recipient = input.recipient.trim().toLowerCase();
    if (!recipient || !input.idempotencyKey.trim() || !input.body.trim()) {
      throw new ValidationError("recipient, idempotencyKey, and body are required");
    }

    const existing = await this.db.query<{
      id: string;
      workspace_id: string;
      idempotency_key: string;
      channel: string;
      recipient: string;
      status: string;
      reason: string | null;
      created_at: string;
    }>(
      `SELECT id, workspace_id, idempotency_key, channel, recipient, status, reason, created_at
       FROM hermes_dispatches WHERE workspace_id = $1 AND idempotency_key = $2`,
      [input.workspaceId, input.idempotencyKey],
    );
    if (existing.rows[0]) {
      return HermesDispatchRecordSchema.parse({
        id: existing.rows[0].id,
        workspaceId: existing.rows[0].workspace_id,
        idempotencyKey: existing.rows[0].idempotency_key,
        channel: existing.rows[0].channel,
        recipient: existing.rows[0].recipient,
        status: existing.rows[0].status,
        reason: existing.rows[0].reason,
        createdAt: existing.rows[0].created_at,
      });
    }

    const now = input.now ?? new Date();
    const nowIso = now.toISOString();

    // 1. Suppression / opt-out check
    if (await this.isSuppressed(input.workspaceId, channel, recipient)) {
      await this.recordDispatch({
        workspaceId: input.workspaceId,
        idempotencyKey: input.idempotencyKey,
        channel,
        recipient,
        status: "blocked_suppressed",
        reason: "Recipient is suppressed / opted out",
        nowIso,
      });
      throw new PolicyBlockedError(
        "Dispatch blocked: recipient is suppressed",
        "RECIPIENT_SUPPRESSED",
        409,
      );
    }

    // 2. Quiet-hours check (enabled by default)
    if ((input.respectQuietHours ?? true) && isWithinQuietHours(now, this.quietHours)) {
      await this.recordDispatch({
        workspaceId: input.workspaceId,
        idempotencyKey: input.idempotencyKey,
        channel,
        recipient,
        status: "blocked_quiet_hours",
        reason: `Blocked by quiet hours (${this.quietHours.startHour}:00-${this.quietHours.endHour}:00 ${this.quietHours.timeZone})`,
        nowIso,
      });
      throw new PolicyBlockedError(
        "Dispatch blocked during quiet hours",
        "QUIET_HOURS_BLOCKED",
        409,
      );
    }

    // 3. Fail-closed verified transport check (never simulate delivery)
    const adapter = this.transports.get(channel);
    if (!adapter || !adapter.verified) {
      await this.recordDispatch({
        workspaceId: input.workspaceId,
        idempotencyKey: input.idempotencyKey,
        channel,
        recipient,
        status: "blocked_unconfigured",
        reason: `No verified transport configured for channel "${channel}"`,
        nowIso,
      });
      throw new PolicyBlockedError(
        `Dispatch blocked: no verified transport configured for "${channel}"`,
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }

    try {
      await adapter.send({
        workspaceId: input.workspaceId,
        recipient,
        ...(input.subject !== undefined ? { subject: input.subject } : {}),
        body: input.body,
        idempotencyKey: input.idempotencyKey,
      });
    } catch (error) {
      await this.recordDispatch({
        workspaceId: input.workspaceId, idempotencyKey: input.idempotencyKey,
        channel, recipient, status: "failed",
        reason: error instanceof Error ? error.message.slice(0, 500) : "transport failed",
        nowIso,
      }).catch(() => undefined);
      throw error;
    }

    return this.recordDispatch({
      workspaceId: input.workspaceId,
      idempotencyKey: input.idempotencyKey,
      channel,
      recipient,
      status: "sent",
      reason: null,
      nowIso,
    });
  }

  private async recordDispatch(params: {
    workspaceId: string;
    idempotencyKey: string;
    channel: HermesChannel;
    recipient: string;
    status: "sent" | "blocked_suppressed" | "blocked_quiet_hours" | "blocked_unconfigured" | "failed";
    reason: string | null;
    nowIso: string;
  }): Promise<HermesDispatchRecord> {
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO hermes_dispatches (id, workspace_id, idempotency_key, channel, recipient, status, reason, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        params.workspaceId,
        params.idempotencyKey,
        params.channel,
        params.recipient,
        params.status,
        params.reason,
        params.nowIso,
      ],
    );
    return HermesDispatchRecordSchema.parse({
      id,
      workspaceId: params.workspaceId,
      idempotencyKey: params.idempotencyKey,
      channel: params.channel,
      recipient: params.recipient,
      status: params.status,
      reason: params.reason,
      createdAt: params.nowIso,
    });
  }
}
