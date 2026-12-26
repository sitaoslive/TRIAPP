import { createHash, randomUUID } from "node:crypto";
import {
  HermesChannelSchema,
  HermesDispatchRecordSchema,
  type HermesChannel,
  type HermesDispatchRecord,
} from "@triapp/contracts";
import type { DatabaseClient } from "../../db/types.js";
import { AppError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { GovernanceService } from "../governance/governance-service.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { HermesSessionService } from "./hermes-session-service.js";
import { assertSafeOutboundUrl } from "../security/outbound-url.js";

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
    // C-018: credentials (shared secret) only to https public hosts.
    this.url = config.url?.trim() ? assertSafeOutboundUrl(config.url, "hermes-webhook") : undefined;
    this.secret = config.secret?.trim() || undefined;
    this.verified = Boolean(this.url);
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 15000;
  }
  public async send(input: { workspaceId: string; recipient: string; subject?: string; body: string; idempotencyKey: string }): Promise<{ providerMessageId: string }> {
    if (!this.url) throw new PolicyBlockedError("Hermes webhook transport not configured", "TRANSPORT_UNCONFIGURED", 503);
    const response = await this.fetchImpl(this.url, { redirect: "error",
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": input.idempotencyKey,
        ...(this.secret ? { "X-Internal-Worker-Secret": this.secret } : {}) },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      // Retryable transport failure (distinct from unconfigured/policy blocks).
      throw new AppError({ code: "SERVICE_UNAVAILABLE", statusCode: 502,
        message: `Hermes webhook HTTP ${response.status}` });
    }
    const payload = await response.json().catch(() => ({})) as { id?: string; providerMessageId?: string };
    const providerMessageId = payload.providerMessageId ?? payload.id;
    if (typeof providerMessageId !== "string" || !providerMessageId.trim()) {
      throw new AppError({ code: "SERVICE_UNAVAILABLE", statusCode: 502,
        message: "Hermes relay returned no provider message ID; delivery is unverified" });
    }
    return { providerMessageId: providerMessageId.trim() };
  }
}

/**
 * B-004 channel transport for email/sms/push via an operator-configured
 * provider relay endpoint (https, SSRF-guarded). This is a real HTTP
 * transport to the operator's relay — delivery is proven only by its 2xx;
 * unconfigured channels stay blocked, never simulated.
 */
export class HttpChannelHermesTransport implements HermesTransportAdapter {
  public readonly verified: boolean;
  private readonly url: string | undefined;
  private readonly secret: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  public constructor(
    public readonly channel: HermesChannel,
    config: { url?: string; secret?: string; fetchImpl?: typeof fetch; timeoutMs?: number },
  ) {
    this.url = config.url?.trim() ? assertSafeOutboundUrl(config.url, `hermes-${channel}`) : undefined;
    this.secret = config.secret?.trim() || undefined;
    this.verified = Boolean(this.url);
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 15000;
  }
  public async send(input: { workspaceId: string; recipient: string; subject?: string; body: string; idempotencyKey: string }): Promise<{ providerMessageId: string }> {
    if (!this.url) {
      throw new PolicyBlockedError(
        `Hermes ${this.channel} transport not configured`, "TRANSPORT_UNCONFIGURED", 503);
    }
    const response = await this.fetchImpl(this.url, { redirect: "error", method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": input.idempotencyKey,
        ...(this.secret ? { "X-Internal-Worker-Secret": this.secret } : {}) },
      body: JSON.stringify({ channel: this.channel, ...input }),
      signal: AbortSignal.timeout(this.timeoutMs) });
    if (!response.ok) {
      throw new AppError({ code: "SERVICE_UNAVAILABLE", statusCode: 502,
        message: `Hermes ${this.channel} relay HTTP ${response.status}` });
    }
    const payload = await response.json().catch(() => ({})) as { id?: string; providerMessageId?: string };
    const providerMessageId = payload.providerMessageId ?? payload.id;
    if (typeof providerMessageId !== "string" || !providerMessageId.trim()) {
      throw new AppError({ code: "SERVICE_UNAVAILABLE", statusCode: 502,
        message: "Hermes relay returned no provider message ID; delivery is unverified" });
    }
    return { providerMessageId: providerMessageId.trim() };
  }
}

export function hermesDispatchApprovalPayload(input: {
  channel: string; recipient: string; body: string;
}): { channel: string; recipient: string; bodySha256: string } {
  return { channel: input.channel, recipient: input.recipient.trim().toLowerCase(),
    bodySha256: createHash("sha256").update(input.body).digest("hex") };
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
  /** C-008: single-use approval for this external send. Required when the
   * router is composed with governance (production). */
  approvalId?: string;
  actorUserId?: string;
  /** Internal only: outbox sink already consumed the approval. */
  approvalAlreadyConsumed?: boolean;
}

export class HermesRouter {
  private readonly db: DatabaseClient;
  private readonly transports = new Map<HermesChannel, HermesTransportAdapter>();
  private readonly quietHours: QuietHoursConfig;
  private readonly governance: GovernanceService | undefined;
  private readonly outbox: EventOutboxService | undefined;
  private readonly sessions: HermesSessionService | undefined;

  public constructor(
    db: DatabaseClient,
    options?: {
      transports?: readonly HermesTransportAdapter[];
      quietHours?: QuietHoursConfig;
      governance?: GovernanceService;
      outbox?: EventOutboxService;
      sessions?: HermesSessionService;
    },
  ) {
    this.db = db;
    this.quietHours = options?.quietHours ?? DEFAULT_QUIET_HOURS;
    this.governance = options?.governance;
    this.outbox = options?.outbox;
    this.sessions = options?.sessions;
    for (const adapter of options?.transports ?? []) {
      this.transports.set(adapter.channel, adapter);
    }
  }

  public transportStatus(): Array<{
    channel: HermesChannel; configured: boolean; verified: boolean;
    verification: "configured_not_live_verified" | "unconfigured";
  }> {
    // Honest labeling (B-004): `verified` means a transport is configured with
    // credentials/URL; live delivery is only proven by a successful dispatch.
    return (["email", "sms", "push", "webhook"] as HermesChannel[]).map((channel) => {
      const adapter = this.transports.get(channel);
      const configured = Boolean(adapter?.verified);
      return { channel, configured, verified: configured,
        verification: configured ? "configured_not_live_verified" as const : "unconfigured" as const };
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
    if (existing.rows[0] && existing.rows[0].status === "sent") {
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

    // 4. C-008 approval gate (production composition wires governance):
    // external send consumes a single-use, payload-bound approval. Policy
    // blocks above run first so they never burn the approval.
    if (this.governance && !input.approvalAlreadyConsumed) {
      if (!input.approvalId) {
        await this.recordDispatch({ workspaceId: input.workspaceId,
          idempotencyKey: input.idempotencyKey, channel, recipient,
          status: "failed", reason: "approval_required", nowIso }).catch(() => undefined);
        throw new PolicyBlockedError(
          "Hermes dispatch requires a consumable approvalId (external send approval)",
          "APPROVAL_REQUIRED", 403);
      }
      await this.governance.consumeApprovalForExecution({
        workspaceId: input.workspaceId, approvalId: input.approvalId,
        consumedBy: input.actorUserId ?? "hermes-router",
        actionType: "hermes.dispatch", targetId: input.idempotencyKey,
        payload: hermesDispatchApprovalPayload({ channel, recipient, body: input.body }),
      });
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
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (workspace_id, idempotency_key) DO UPDATE SET
         channel = EXCLUDED.channel, recipient = EXCLUDED.recipient,
         status = EXCLUDED.status, reason = EXCLUDED.reason
       WHERE hermes_dispatches.status <> 'sent'`,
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
    const persisted = await this.db.query<{
      id: string; created_at: string; status: string; reason: string | null;
    }>(
      `SELECT id, created_at, status, reason FROM hermes_dispatches
       WHERE workspace_id = $1 AND idempotency_key = $2`,
      [params.workspaceId, params.idempotencyKey],
    );
    const row = persisted.rows[0];
    return HermesDispatchRecordSchema.parse({
      id: row?.id ?? id,
      workspaceId: params.workspaceId,
      idempotencyKey: params.idempotencyKey,
      channel: params.channel,
      recipient: params.recipient,
      status: row?.status ?? params.status,
      reason: row ? row.reason : params.reason,
      createdAt: row?.created_at ?? params.nowIso,
    });
  }

  /**
   * B-004/A-005 inbound receive (operator-relayed): deduplicated by external
   * message id, opt-out/complaint immediately suppresses the sender, the
   * message is labeled untrusted (never executed as instructions), an
   * outbox event is emitted for governed downstream handling, and an
   * optional Hermes session is checkpointed for recovery.
   */
  public async receiveInbound(input: {
    workspaceId: string; channel: HermesChannel; sender: string; body: string;
    externalMessageId: string; sessionId?: string; actorUserId?: string; now?: Date;
  }): Promise<{ accepted: boolean; deduplicated: boolean; suppressed: boolean;
    classification: "opt_out" | "complaint" | "interested" | "uncertain";
    outboxEventId: string | null }> {
    const channel = HermesChannelSchema.parse(input.channel);
    const sender = input.sender.trim().toLowerCase();
    if (!sender || !input.body.trim() || !input.externalMessageId.trim()) {
      throw new ValidationError("sender, body, and externalMessageId are required");
    }
    const now = input.now ?? new Date();
    const lower = input.body.trim().toLowerCase();
    const classification = /\b(unsubscribe|opt out|opt-out|stop contacting|remove me|no me escriban|dar de baja)\b/.test(lower)
      ? "opt_out" as const
      : /\b(spam|report|complaint|denuncia)\b/.test(lower) ? "complaint" as const
      : /\b(interested|me interesa|precio|price)\b/.test(lower) ? "interested" as const
      : "uncertain" as const;
    const auditId = `hermes-inbound:${input.workspaceId}:${channel}:${input.externalMessageId.trim()}`;
    const inserted = await this.db.query(
      `INSERT INTO audit_logs (id, workspace_id, actor_id, action, resource_type, resource_id, outcome, metadata_json, created_at)
       VALUES ($1,$2,$3,'hermes.message.received','hermes_inbound',$4,'allowed',$5,$6)
       ON CONFLICT (id) DO NOTHING`,
      [auditId, input.workspaceId, input.actorUserId ?? "hermes-inbound-relay",
       input.externalMessageId.trim(),
       JSON.stringify({ channel, sender, classification, trust: "untrusted_external_content",
         bodySha256: createHash("sha256").update(input.body).digest("hex") }),
       now.toISOString()],
    );
    if (inserted.rowCount === 0) {
      return { accepted: true, deduplicated: true,
        suppressed: await this.isSuppressed(input.workspaceId, channel, sender),
        classification, outboxEventId: null };
    }
    const suppressed = classification === "opt_out" || classification === "complaint";
    if (suppressed) {
      await this.suppressRecipient({ workspaceId: input.workspaceId, channel,
        recipient: sender, reason: `inbound_${classification}`, now });
    }
    let outboxEventId: string | null = null;
    if (this.outbox) {
      const eventId = `hermes-received:${input.workspaceId}:${input.externalMessageId.trim()}`;
      await this.outbox.enqueue({ eventId, workspaceId: input.workspaceId,
        eventType: "hermes.message.received",
        payload: { channel, sender, classification, suppressed,
          trust: "untrusted_external_content", body: input.body.slice(0, 4000),
          externalMessageId: input.externalMessageId.trim() }, now });
      outboxEventId = eventId;
    }
    if (input.sessionId && this.sessions && input.actorUserId) {
      await this.sessions.checkpointSession({ sessionId: input.sessionId,
        workspaceId: input.workspaceId, actorUserId: input.actorUserId,
        turn: { role: "external_untrusted", content: input.body.slice(0, 4000) }, now });
    }
    return { accepted: true, deduplicated: false, suppressed, classification, outboxEventId };
  }

  /**
   * Bounded retry dispatch (B-004): retries transport failures with the SAME
   * idempotency key (receiver deduplicates), never retries policy blocks
   * (suppressed/quiet-hours/unconfigured are terminal until config changes).
   */
  public async dispatchWithBoundedRetry(
    input: HermesDispatchInput & { maxAttempts?: number; sleepImpl?: (ms: number) => Promise<void> },
  ): Promise<HermesDispatchRecord & { attempts: number }> {
    const maxAttempts = Math.max(1, Math.min(input.maxAttempts ?? 3, 5));
    const sleep = input.sleepImpl ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    let lastError: unknown;
    let approvalConsumed = input.approvalAlreadyConsumed ?? false;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const record = await this.dispatch({ ...input, approvalAlreadyConsumed: approvalConsumed });
        return { ...record, attempts: attempt };
      } catch (error) {
        lastError = error;
        const code = (error as { code?: string }).code;
        approvalConsumed = true;
        if (code === "RECIPIENT_SUPPRESSED" || code === "QUIET_HOURS_BLOCKED"
          || code === "TRANSPORT_UNCONFIGURED" || code === "APPROVAL_REQUIRED"
          || code === "AUTHORIZATION_DENIED" || attempt >= maxAttempts) {
          throw error;
        }
        await sleep(Math.min(250 * 2 ** (attempt - 1), 4000));
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Hermes dispatch failed");
  }
}

/**
 * Outbox consumer for Hermes (A-005): `hermes.dispatch.requested` events are
 * dispatched through the governed router; any other event type is rejected
 * so the outbox records a failure instead of fake-publishing. Wire as the
 * sink (or compose with the audit sink) in app composition.
 */
export function createHermesOutboxSink(hermes: HermesRouter, governance?: GovernanceService): (event: {
  eventId: string; workspaceId: string; eventType: string; payload: Record<string, unknown>;
}) => Promise<void> {
  return async (event) => {
    if (event.eventType !== "hermes.dispatch.requested") {
      throw new PolicyBlockedError(
        `Hermes outbox sink cannot consume ${event.eventType}`, "TRANSPORT_UNCONFIGURED", 503);
    }
    const p = event.payload as { channel?: string; recipient?: string; body?: string;
      subject?: string; respectQuietHours?: boolean; approvedByOwner?: boolean; approvalId?: string; actorUserId?: string };
    // C-008: external send requires a consumable approval; the payload
    // boolean is honored only in the test sandbox.
    if (p.approvalId && governance) {
      await governance.consumeApprovalForExecution({
        workspaceId: event.workspaceId, approvalId: p.approvalId,
        consumedBy: p.actorUserId ?? "hermes-outbox-sink",
        actionType: "hermes.dispatch", targetId: event.eventId,
        payload: hermesDispatchApprovalPayload({ channel: p.channel ?? "webhook",
          recipient: p.recipient ?? "", body: p.body ?? "" }),
      });
    } else if (!(p.approvedByOwner === true && process.env.NODE_ENV === "test")) {
      throw new PolicyBlockedError(
        "hermes.dispatch.requested requires a consumable approvalId (external send approval)",
        "APPROVAL_REQUIRED", 403);
    }
    const channel = HermesChannelSchema.parse(p.channel ?? "webhook");
    await hermes.dispatchWithBoundedRetry({
      workspaceId: event.workspaceId,
      idempotencyKey: event.eventId,
      channel,
      recipient: String(p.recipient ?? ""),
      body: String(p.body ?? ""),
      ...(p.subject ? { subject: p.subject } : {}),
      respectQuietHours: p.respectQuietHours ?? true,
      approvalAlreadyConsumed: true,
    });
  };
}
