import { createHmac, timingSafeEqual } from "node:crypto";
import { AppError, AuthorizationError, ConflictError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
    throw new ValidationError("Integration baseUrl must start with http:// or https://");
  }
  return trimmed;
}

export interface IntegrationHealthSnapshot {
  id: string;
  configured: boolean;
  healthState: "unverified" | "authentication_required";
  detail: string;
}

/**
 * Master Directive Part IX (Section 18): GoHighLevel REST v2 Adapter.
 * Supports contacts upsert, opportunity creation, and Social Planner scheduling.
 * Fails closed when GHL_API_KEY or GHL_LOCATION_ID is missing.
 */
export class GhlRestV2Adapter {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly locationId: string | undefined;
  private readonly ownerWorkspaceId: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  public constructor(config: {
    baseUrl?: string;
    apiKey?: string;
    locationId?: string;
    ownerWorkspaceId?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }) {
    this.baseUrl = normalizeUrl(config.baseUrl ?? "https://services.leadconnectorhq.com");
    this.apiKey = config.apiKey?.trim() || undefined;
    this.locationId = config.locationId?.trim() || undefined;
    this.ownerWorkspaceId = config.ownerWorkspaceId?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 20_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey && this.locationId);
  }

  public getHealth(): IntegrationHealthSnapshot {
    return {
      id: "ghl_v2",
      configured: this.isConfigured(),
      healthState: this.isConfigured() ? "unverified" : "authentication_required",
      detail: this.isConfigured()
        ? "GHL v2 credentials present; ready for authorized API execution"
        : "GHL_API_KEY or GHL_LOCATION_ID missing (fail-closed)",
    };
  }

  private requireAuth(): { apiKey: string; locationId: string } {
    if (!this.apiKey || !this.locationId) {
      throw new PolicyBlockedError(
        "GoHighLevel v2 integration is not configured (GHL_API_KEY / GHL_LOCATION_ID missing)",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    return { apiKey: this.apiKey, locationId: this.locationId };
  }

  /** Read-only inventory from the configured sub-account; never interpret a
   * successful read as authorization to publish or mutate provider resources. */
  public async discoverResources(input: {
    workspaceId: string;
    resource: "funnels" | "products" | "workflows" | "pipelines" | "social_accounts";
    offset: number;
    limit: number;
  }) {
    const { apiKey, locationId } = this.requireAuth();
    if (!this.ownerWorkspaceId || input.workspaceId !== this.ownerWorkspaceId) {
      throw new AuthorizationError("GHL discovery is restricted to the configured owner workspace");
    }
    if (!Number.isInteger(input.offset) || input.offset < 0 || !Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100) {
      throw new ValidationError("Invalid resource discovery pagination");
    }
    const endpoints = {
      funnels: "/funnels/funnel/list",
      products: "/products",
      workflows: "/workflows",
      pipelines: "/opportunities/pipelines",
      social_accounts: `/social-media-posting/${encodeURIComponent(locationId)}/accounts`,
    };
    const url = new URL(this.baseUrl + endpoints[input.resource]);
    const paginated = input.resource === "funnels" || input.resource === "products";
    if (input.resource !== "social_accounts") url.searchParams.set("locationId", locationId);
    if (paginated) {
      url.searchParams.set("offset", String(input.offset));
      url.searchParams.set("limit", String(input.limit));
    }
    const res = await this.fetchImpl(url, {
      method: "GET", headers: { Authorization: `Bearer ${apiKey}`, Version: "v3", Accept: "application/json" },
      redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: res.status === 429 ? 429 : 502,
        message: `GHL ${input.resource} discovery failed (HTTP ${res.status})` });
    }
    const data = await res.json() as Record<string, unknown>;
    const results = data.results as Record<string, unknown> | undefined;
    const items = input.resource === "social_accounts" ? results?.accounts : data[input.resource];
    // Reject malformed or failed provider replies rather than claiming an empty inventory.
    if (data.success === false || !Array.isArray(items)) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL discovery response did not contain a verified resource list" });
    }
    const records = items.map((item: Record<string, unknown>) => {
      const id = item.id ?? item._id;
      if (typeof id !== "string" || !id || (typeof item.locationId === "string" && item.locationId !== locationId)) {
        throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL discovery returned an invalid or foreign resource identifier" });
      }
      // Expose inventory identifiers only; never echo account tokens or arbitrary provider payloads.
      return { id, name: typeof item.name === "string" ? item.name : null,
        status: typeof item.status === "string" ? item.status : null,
        platform: typeof item.platform === "string" ? item.platform : null,
        ...(Array.isArray(item.stages) ? { stages: item.stages.map((stage: Record<string, unknown>) => ({ id: stage.id, name: stage.name })) } : {}) };
    });
    return { resource: input.resource, locationId, records, retrievedAtUtc: new Date().toISOString(),
      paginated, offset: paginated ? input.offset : null, limit: paginated ? input.limit : null,
      total: typeof data.count === "number" ? data.count : null,
      // A full page is not proof that there are no further records.
      nextOffset: paginated && records.length === input.limit ? input.offset + records.length : null,
      verification: "provider_read_only" as const };
  }

  public async upsertContact(input: {
    name: string;
    email?: string;
    phone?: string;
    tags?: string[];
  }): Promise<{ contactId: string }> {
    const { apiKey, locationId } = this.requireAuth();
    const res = await this.fetchImpl(`${this.baseUrl}/contacts/upsert`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Version: "2021-07-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        locationId,
        name: input.name,
        ...(input.email ? { email: input.email } : {}),
        ...(input.phone ? { phone: input.phone } : {}),
        ...(input.tags ? { tags: input.tags } : {}),
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: res.status === 429 ? 429 : 502,
        message: `GHL contact upsert failed (HTTP ${res.status})`,
      });
    }
    const payload = (await res.json()) as { contact?: { id?: string } };
    const contactId = payload.contact?.id;
    if (!contactId) {
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: 502,
        message: "GHL contact upsert returned no contact.id",
      });
    }
    return { contactId };
  }

  public async scheduleSocialPost(input: {
    accountIds: string[];
    summary: string;
    mediaUrls: string[];
    scheduleDateIso: string;
  }): Promise<{ postId: string; status: string }> {
    const { apiKey, locationId } = this.requireAuth();
    const res = await this.fetchImpl(`${this.baseUrl}/social-media-posting/${locationId}/posts`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Version: "2021-07-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        accountIds: input.accountIds,
        summary: input.summary,
        media: input.mediaUrls.map((url) => ({ url })),
        scheduleDate: input.scheduleDateIso,
        status: "scheduled",
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: res.status === 429 ? 429 : 502,
        message: `GHL Social Planner schedule failed (HTTP ${res.status})`,
      });
    }
    const payload = (await res.json()) as { results?: { post?: { _id?: string; status?: string } } };
    const postId = payload.results?.post?._id;
    if (!postId) {
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: 502,
        message: "GHL Social Planner returned no post identifier",
      });
    }
    return { postId, status: payload.results?.post?.status ?? "scheduled" };
  }
}

/**
 * Master Directive Part VI & XIII: Stripe Checkout & Cryptographic HMAC-SHA256 Webhook Verifier.
 */
export class StripeHttpAdapter {
  private readonly baseUrl: string;
  private readonly secretKey: string | undefined;
  private readonly webhookSecret: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  public constructor(config: {
    baseUrl?: string;
    secretKey?: string;
    webhookSecret?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }) {
    this.baseUrl = normalizeUrl(config.baseUrl ?? "https://api.stripe.com/v1");
    this.secretKey = config.secretKey?.trim() || undefined;
    this.webhookSecret = config.webhookSecret?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 20_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  public isConfigured(): boolean {
    return Boolean(this.secretKey);
  }

  public getHealth(): IntegrationHealthSnapshot {
    return {
      id: "stripe",
      configured: this.isConfigured(),
      healthState: this.isConfigured() ? "unverified" : "authentication_required",
      detail: this.isConfigured()
        ? "Stripe secret key configured; webhook signature verification active"
        : "STRIPE_SECRET_KEY missing (fail-closed)",
    };
  }

  public verifyWebhookSignature(
    rawBody: string,
    signatureHeader: string,
    toleranceSeconds = 300,
    nowEpochSec = Math.floor(Date.now() / 1000),
  ): boolean {
    if (!this.webhookSecret) {
      throw new PolicyBlockedError(
        "STRIPE_WEBHOOK_SECRET is not configured",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    const parts = Object.fromEntries(
      signatureHeader.split(",").map((kv) => {
        const [k, v] = kv.trim().split("=");
        return [k ?? "", v ?? ""];
      }),
    );
    const timestamp = Number(parts.t);
    const v1 = parts.v1;
    if (!Number.isFinite(timestamp) || !v1) {
      throw new AuthorizationError("Malformed Stripe-Signature header");
    }
    if (Math.abs(nowEpochSec - timestamp) > toleranceSeconds) {
      throw new AuthorizationError("Stripe webhook timestamp outside replay tolerance window");
    }
    const expected = createHmac("sha256", this.webhookSecret)
      .update(`${timestamp}.${rawBody}`)
      .digest("hex");
    const a = Buffer.from(expected, "hex");
    const b = Buffer.from(v1, "hex");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new AuthorizationError("Invalid Stripe webhook HMAC signature");
    }
    return true;
  }

  /** Retrieve processor-authoritative evidence; a signed notification alone is not settlement proof. */
  public async getCapturedPayment(paymentIntentId: string): Promise<{
    amountCents: number; currency: string; feeCents: number; workspaceId: string; orderId: string;
  }> {
    if (!this.secretKey) {
      throw new PolicyBlockedError("Stripe payment reconciliation is not configured", "TRANSPORT_UNCONFIGURED", 503);
    }
    if (!/^pi_[a-zA-Z0-9_]+$/.test(paymentIntentId)) {
      throw new ValidationError("Invalid Stripe payment intent ID");
    }
    const res = await this.fetchImpl(
      `${this.baseUrl}/payment_intents/${encodeURIComponent(paymentIntentId)}?expand[]=latest_charge.balance_transaction`,
      { headers: { Authorization: `Bearer ${this.secretKey}` }, signal: AbortSignal.timeout(this.timeoutMs) },
    );
    if (!res.ok) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "Stripe payment reconciliation failed" });
    }
    const payment = (await res.json()) as {
      id?: string; status?: string; amount_received?: number; currency?: string;
      metadata?: { workspaceId?: string; orderId?: string };
      latest_charge?: { paid?: boolean; captured?: boolean; amount_captured?: number; currency?: string;
        balance_transaction?: { fee?: number; currency?: string } };
    };
    const charge = payment.latest_charge;
    const fee = charge?.balance_transaction?.fee;
    if (payment.id !== paymentIntentId || payment.status !== "succeeded" ||
        charge?.paid !== true || charge.captured !== true ||
        !Number.isSafeInteger(payment.amount_received) || !payment.amount_received ||
        charge.amount_captured !== payment.amount_received || charge.currency !== payment.currency ||
        charge.balance_transaction?.currency !== payment.currency ||
        typeof fee !== "number" || !Number.isSafeInteger(fee) || fee < 0 ||
        !payment.currency || !payment.metadata?.workspaceId || !payment.metadata.orderId) {
      throw new ConflictError("Stripe capture, fee or order evidence is not yet verified");
    }
    return { amountCents: payment.amount_received, currency: payment.currency, feeCents: fee,
      workspaceId: payment.metadata.workspaceId, orderId: payment.metadata.orderId };
  }

  public async createCheckoutSession(input: {
    stripePriceId: string;
    successUrl: string;
    cancelUrl: string;
    clientReferenceId: string;
    idempotencyKey: string;
    workspaceId?: string;
  }): Promise<{ sessionId: string; checkoutUrl: string }> {
    if (!this.secretKey) {
      throw new PolicyBlockedError(
        "Stripe adapter is not configured (STRIPE_SECRET_KEY missing)",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    const form = new URLSearchParams({
      mode: "payment",
      "line_items[0][price]": input.stripePriceId,
      "line_items[0][quantity]": "1",
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      client_reference_id: input.clientReferenceId,
    });
    if (input.workspaceId) {
      for (const prefix of ["metadata", "payment_intent_data[metadata]"]) {
        form.set(`${prefix}[workspaceId]`, input.workspaceId);
        form.set(`${prefix}[orderId]`, input.clientReferenceId);
      }
    }
    const res = await this.fetchImpl(`${this.baseUrl}/checkout/sessions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Idempotency-Key": input.idempotencyKey,
      },
      body: form.toString(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: 502,
        message: `Stripe checkout session creation failed (HTTP ${res.status})`,
      });
    }
    const payload = (await res.json()) as { id?: string; url?: string };
    if (!payload.id || !payload.url) {
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: 502,
        message: "Stripe returned malformed checkout session payload",
      });
    }
    return { sessionId: payload.id, checkoutUrl: payload.url };
  }
}

/**
 * Master Directive Part X (Section 22): ElevenLabs Real-Time Voice Synthesis Adapter.
 */
export class ElevenLabsHttpAdapter {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly defaultVoiceId: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  public constructor(config: {
    baseUrl?: string;
    apiKey?: string;
    defaultVoiceId?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }) {
    this.baseUrl = normalizeUrl(config.baseUrl ?? "https://api.elevenlabs.io/v1");
    this.apiKey = config.apiKey?.trim() || undefined;
    this.defaultVoiceId = config.defaultVoiceId?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 25_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey && this.defaultVoiceId);
  }

  public getHealth(): IntegrationHealthSnapshot {
    return {
      id: "elevenlabs",
      configured: this.isConfigured(),
      healthState: this.isConfigured() ? "unverified" : "authentication_required",
      detail: this.isConfigured()
        ? "ElevenLabs API key and voice ID configured"
        : "ELEVENLABS_API_KEY or ELEVENLABS_VOICE_ID missing (fail-closed)",
    };
  }

  public async synthesizeSpeech(input: {
    text: string;
    voiceId?: string;
    modelId?: string;
  }): Promise<{ audioByteLength: number; contentType: string; audioBase64: string }> {
    const voiceId = input.voiceId?.trim() || this.defaultVoiceId;
    if (!this.apiKey || !voiceId) {
      throw new PolicyBlockedError(
        "ElevenLabs voice adapter is not configured (ELEVENLABS_API_KEY / ELEVENLABS_VOICE_ID missing)",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    const res = await this.fetchImpl(`${this.baseUrl}/text-to-speech/${encodeURIComponent(voiceId)}`, {
      method: "POST",
      headers: {
        "xi-api-key": this.apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text: input.text,
        model_id: input.modelId ?? "eleven_multilingual_v2",
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: res.status === 429 ? 429 : 502,
        message: `ElevenLabs synthesis failed (HTTP ${res.status})`,
      });
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      audioByteLength: buf.byteLength,
      contentType: res.headers.get("content-type") ?? "audio/mpeg",
      audioBase64: buf.toString("base64"),
    };
  }
}

/**
 * Master Directive Part VI & Part 04 (Section 13): Apify Authorized Actor Research Adapter.
 */
export interface ApprovedApifyActorPolicy {
  readonly actorId: string;
  readonly purpose: string;
  readonly permittedSources: readonly string[];
  readonly maxItemsAllowed: number;
  readonly maxCostCentsPerRun: number;
  readonly retentionDays: number;
}

/**
 * Section 10: Explicitly allowlisted Apify Actors.
 * Arbitrary marketplace actors fail closed before any outbound API call.
 */
export const APPROVED_APIFY_ACTORS: readonly ApprovedApifyActorPolicy[] = [
  {
    actorId: "apify~google-search-scraper",
    purpose: "Authorized public business discovery via search results",
    permittedSources: ["public_search_index"],
    maxItemsAllowed: 50,
    maxCostCentsPerRun: 50,
    retentionDays: 90,
  },
  {
    actorId: "apify~website-content-crawler",
    purpose: "Public company website brand & product catalog extraction (respecting robots.txt)",
    permittedSources: ["public_company_website"],
    maxItemsAllowed: 25,
    maxCostCentsPerRun: 40,
    retentionDays: 90,
  },
  {
    actorId: "compass~crawler-google-places",
    purpose: "Authorized public local business directory discovery",
    permittedSources: ["public_business_directory"],
    maxItemsAllowed: 50,
    maxCostCentsPerRun: 50,
    retentionDays: 90,
  },
];

export class ApifyHttpAdapter {
  private readonly baseUrl: string;
  private readonly token: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly approvedActorIds: Set<string>;

  public constructor(config: {
    baseUrl?: string;
    token?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    approvedActorIds?: readonly string[];
  }) {
    this.baseUrl = normalizeUrl(config.baseUrl ?? "https://api.apify.com/v2");
    this.token = config.token?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.approvedActorIds = new Set(
      config.approvedActorIds ?? APPROVED_APIFY_ACTORS.map((a) => a.actorId),
    );
  }

  public isActorApproved(actorId: string): boolean {
    return this.approvedActorIds.has(actorId.trim());
  }

  public listApprovedActors(): readonly ApprovedApifyActorPolicy[] {
    return APPROVED_APIFY_ACTORS;
  }

  public isConfigured(): boolean {
    return Boolean(this.token);
  }

  public getHealth(): IntegrationHealthSnapshot {
    return {
      id: "apify",
      configured: this.isConfigured(),
      healthState: this.isConfigured() ? "unverified" : "authentication_required",
      detail: this.isConfigured()
        ? "Apify API token configured for authorized Actor runs"
        : "APIFY_API_TOKEN missing (fail-closed)",
    };
  }

  public async runActorAndFetchDataset(input: {
    actorId: string;
    actorInput: Record<string, unknown>;
    maxItems?: number;
  }): Promise<{ runId: string; datasetId: string; items: Record<string, unknown>[] }> {
    if (!this.token) {
      throw new PolicyBlockedError(
        "Apify adapter is not configured (APIFY_API_TOKEN missing)",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    if (!this.isActorApproved(input.actorId)) {
      throw new PolicyBlockedError(
        `Apify actor "${input.actorId}" is not in the authorized actor allowlist (Section 10)`,
        "APPROVAL_REQUIRED",
        403,
      );
    }
    const runRes = await this.fetchImpl(
      `${this.baseUrl}/acts/${encodeURIComponent(input.actorId)}/runs?waitForFinish=60`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(input.actorInput),
        signal: AbortSignal.timeout(this.timeoutMs),
      },
    );
    if (!runRes.ok) {
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: 502,
        message: `Apify Actor run failed (HTTP ${runRes.status})`,
      });
    }
    const runPayload = (await runRes.json()) as {
      data?: { id?: string; defaultDatasetId?: string };
    };
    const runId = runPayload.data?.id;
    const datasetId = runPayload.data?.defaultDatasetId;
    if (!runId || !datasetId) {
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: 502,
        message: "Apify run returned missing id or defaultDatasetId",
      });
    }

    const limit = Math.min(Math.max(1, input.maxItems ?? 50), 200);
    const itemsRes = await this.fetchImpl(
      `${this.baseUrl}/datasets/${encodeURIComponent(datasetId)}/items?limit=${limit}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${this.token}` },
        signal: AbortSignal.timeout(this.timeoutMs),
      },
    );
    if (!itemsRes.ok) {
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: 502,
        message: `Apify dataset retrieval failed (HTTP ${itemsRes.status})`,
      });
    }
    const items = (await itemsRes.json()) as Record<string, unknown>[];
    return { runId, datasetId, items: Array.isArray(items) ? items : [] };
  }
}

/**
 * Render Native Cloud OS (Section 11): Primary Render Workflows Execution Adapter
 * with strictly opt-in emergency n8n webhook failover backup (disabled by default).
 * Render is ALWAYS attempted first; backup failover executes ONLY when Render fails
 * or is unconfigured AND N8N_BACKUP_ENABLED=true with N8N_BACKUP_WEBHOOK_URL configured.
 */
export class RenderWorkflowsAdapter {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly serviceId: string | undefined;
  private readonly backupEnabled: boolean;
  private readonly backupWebhookUrl: string | undefined;
  private readonly backupSigningSecret: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  public constructor(config: {
    baseUrl?: string;
    apiKey?: string;
    serviceId?: string;
    backupEnabled?: boolean;
    backupWebhookUrl?: string;
    backupSigningSecret?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }) {
    this.baseUrl = normalizeUrl(config.baseUrl ?? "https://api.render.com/v1");
    this.apiKey = config.apiKey?.trim() || undefined;
    this.serviceId = config.serviceId?.trim() || undefined;
    this.backupEnabled = config.backupEnabled ?? false;
    this.backupWebhookUrl = config.backupWebhookUrl?.trim() || undefined;
    this.backupSigningSecret = config.backupSigningSecret?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 20_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey && this.serviceId);
  }

  public isBackupConfigured(): boolean {
    return Boolean(this.backupEnabled && this.backupWebhookUrl);
  }

  public getHealth(): IntegrationHealthSnapshot {
    const backupNote = this.isBackupConfigured()
      ? " (emergency n8n failover backup armed)"
      : " (n8n backup disabled)";
    return {
      id: "render_workflows",
      configured: this.isConfigured(),
      healthState: this.isConfigured() ? "unverified" : "authentication_required",
      detail: this.isConfigured()
        ? `Render Workflows API key and service ID configured; Render is primary${backupNote}`
        : `RENDER_API_KEY or RENDER_WORKFLOW_SERVICE_ID missing (falls back cleanly to persistent NEXUS worker)${backupNote}`,
    };
  }

  private async dispatchEmergencyBackup(
    input: {
      missionId: string;
      taskId: string;
      workspaceId: string;
      idempotencyKey: string;
      taskName: string;
      artifactRefs: string[];
    },
    primaryFailureReason: string,
  ): Promise<{ renderRunId: string; status: string; executionBackend: "n8n_emergency_backup" }> {
    if (!this.backupEnabled || !this.backupWebhookUrl) {
      throw new PolicyBlockedError(
        "Emergency backup webhook is disabled; Render/NEXUS remains primary",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    const body = JSON.stringify({
      failoverReason: primaryFailureReason,
      missionId: input.missionId,
      taskId: input.taskId,
      workspaceId: input.workspaceId,
      taskName: input.taskName,
      artifactRefs: input.artifactRefs,
    });
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Trinity-Backup-Origin": "render_failover",
      "Idempotency-Key": input.idempotencyKey,
    };
    if (this.backupSigningSecret) {
      headers["X-Trinity-Signature"] = createHmac("sha256", this.backupSigningSecret)
        .update(body)
        .digest("hex");
    }
    const res = await this.fetchImpl(this.backupWebhookUrl, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: 502,
        message: `Emergency failover backup dispatch also failed (HTTP ${res.status})`,
      });
    }
    let payload: { id?: string; executionId?: string; status?: string } = {};
    try {
      payload = (await res.json()) as { id?: string; executionId?: string; status?: string };
    } catch {
      payload = {};
    }
    return {
      renderRunId: payload.executionId ?? payload.id ?? `bkp-${input.taskId}`,
      status: payload.status ?? "queued_via_emergency_backup",
      executionBackend: "n8n_emergency_backup",
    };
  }

  public async dispatchTask(input: {
    missionId: string;
    taskId: string;
    workspaceId: string;
    idempotencyKey: string;
    taskName: string;
    artifactRefs: string[];
  }): Promise<{ renderRunId: string; status: string; executionBackend?: "render_primary" | "n8n_emergency_backup" }> {
    if (!this.apiKey || !this.serviceId) {
      if (this.isBackupConfigured()) {
        return this.dispatchEmergencyBackup(input, "render_unconfigured");
      }
      throw new PolicyBlockedError(
        "Render Workflows adapter is not configured (RENDER_API_KEY / RENDER_WORKFLOW_SERVICE_ID missing); use persistent NEXUS worker fallback",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    const body = JSON.stringify({
      serviceId: this.serviceId,
      missionId: input.missionId,
      taskId: input.taskId,
      workspaceId: input.workspaceId,
      taskName: input.taskName,
      artifactRefs: input.artifactRefs,
    });
    const signature = createHmac("sha256", this.apiKey).update(body).digest("hex");

    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/workflows/${encodeURIComponent(this.serviceId)}/runs`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          "X-Trinity-Signature": signature,
          "Idempotency-Key": input.idempotencyKey,
        },
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      if (this.isBackupConfigured()) {
        return this.dispatchEmergencyBackup(
          input,
          err instanceof Error ? err.message : "render_network_error",
        );
      }
      throw err;
    }

    if (!res.ok) {
      if (res.status >= 500 && this.isBackupConfigured()) {
        return this.dispatchEmergencyBackup(input, `render_http_${res.status}`);
      }
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: res.status === 429 ? 429 : 502,
        message: `Render Workflows dispatch failed (HTTP ${res.status})`,
      });
    }
    const payload = (await res.json()) as { id?: string; status?: string };
    return {
      renderRunId: payload.id ?? `rnd-${input.taskId}`,
      status: payload.status ?? "queued",
      executionBackend: "render_primary",
    };
  }
}
