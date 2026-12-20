import { createHmac, timingSafeEqual } from "node:crypto";
import { AppError, AuthorizationError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";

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
 * Supports contacts upsert, CRM readback, inventory and Social Planner scheduling.
 * Fails closed when GHL_API_KEY or GHL_LOCATION_ID is missing.
 */
export class GhlRestV2Adapter {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly locationId: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  public constructor(config: {
    baseUrl?: string;
    apiKey?: string;
    locationId?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }) {
    this.baseUrl = normalizeUrl(config.baseUrl ?? "https://services.leadconnectorhq.com");
    this.apiKey = config.apiKey?.trim() || undefined;
    this.locationId = config.locationId?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 20_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  public getConfiguredLocationId(): string | undefined { return this.locationId; }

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


  /** Catalog writes are only invoked by the approved product factory; no retry on uncertainty. */
  public async createHiddenCatalogProduct(input: { name: string; description: string; productType: "DIGITAL" | "PHYSICAL" | "SERVICE" }) {
    const { apiKey, locationId } = this.requireAuth();
    const response = await this.fetchImpl(`${this.baseUrl}/products`, {
      method: "POST", headers: { Authorization: `Bearer ${apiKey}`, Version: "v3", "Content-Type": "application/json" },
      body: JSON.stringify({ ...input, locationId, availableInStore: false }),
      redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: `GHL product creation unconfirmed (HTTP ${response.status})` });
    const row = await response.json() as Record<string, unknown>;
    if (typeof row?._id !== "string" || !row._id) throw new ValidationError("Missing GHL product ID");
    return row._id;
  }

  public async verifyHiddenCatalogProduct(productId: string, name: string, productType: string) {
    const { apiKey, locationId } = this.requireAuth();
    const url = new URL(`${this.baseUrl}/products/${encodeURIComponent(productId)}`);
    url.searchParams.set("locationId", locationId);
    const response = await this.fetchImpl(url, { headers: { Authorization: `Bearer ${apiKey}`, Version: "v3" }, redirect: "error", signal: AbortSignal.timeout(this.timeoutMs) });
    if (!response.ok) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL product readback failed" });
    const row = await response.json() as Record<string, unknown>;
    if (row?._id !== productId || row.locationId !== locationId || row.name !== name ||
      row.productType !== productType || row.availableInStore !== false) {
      throw new ValidationError("GHL product identity, location, type or hidden status not verified");
    }
  }

  public async createCatalogOneTimePrice(productId: string, priceCents: number) {
    const { apiKey } = this.requireAuth();
    if (!Number.isSafeInteger(priceCents) || priceCents <= 0) throw new ValidationError("Invalid catalog price");
    const response = await this.fetchImpl(`${this.baseUrl}/products/${encodeURIComponent(productId)}/price`, {
      method: "POST", headers: { Authorization: `Bearer ${apiKey}`, Version: "v3", "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Standard", type: "one_time", currency: "USD", amount: priceCents / 100 }),
      redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: `GHL price creation unconfirmed (HTTP ${response.status})` });
  }

  /** Provider readback for a mapped CRM record, returning no private contact fields. */
  public async readMappedCrmEntity(entityType: "contact" | "opportunity", externalId: string) {
    const {apiKey, locationId} = this.requireAuth();
    if (!externalId.trim() || externalId.length > 200) throw new ValidationError("Invalid external entity identifier");
    const collection = entityType === "contact" ? "contacts" : "opportunities";
    const response = await this.fetchImpl(`${this.baseUrl}/${collection}/${encodeURIComponent(externalId)}`, {
      method: "GET", headers: {Authorization: `Bearer ${apiKey}`, Version: "2021-07-28"}, redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new AppError({code:"INTERNAL_ERROR", statusCode: response.status === 429 ? 429 : 502, message:`GHL CRM readback failed (HTTP ${response.status})`});
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object") throw new ValidationError("Invalid CRM readback response");
    const row = (payload as Record<string, unknown>)[entityType];
    if (!row || typeof row !== "object") throw new ValidationError("Missing CRM readback entity");
    const record = row as Record<string, unknown>;
    if (record.id !== externalId || record.locationId !== locationId) throw new AuthorizationError("CRM readback identity/location mismatch");
    return {locationId, externalId, entityType, dnd: entityType === "contact" && record.dnd === true};
  }

  /** Strictly read-only commercial inventory. No contacts, payment records or credentials are returned. */
  public async readCommercialInventory() {
    const { apiKey, locationId } = this.requireAuth();
    const request = async (path: string, method: "GET" | "POST" = "GET", body?: object) => {
      const url = new URL(`${this.baseUrl}${path}`);
      url.searchParams.set("locationId", locationId);
      const response = await this.fetchImpl(url, {
        method,
        headers: { Authorization: `Bearer ${apiKey}`, Version: "2021-07-28", "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) throw new AppError({ code: "INTERNAL_ERROR", statusCode: response.status === 429 ? 429 : 502, message: `GHL inventory request failed (HTTP ${response.status})` });
      const data: unknown = await response.json();
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new ValidationError("Malformed GHL inventory response");
      return data as Record<string, unknown>;
    };
    const list = (data: Record<string, unknown>, key: string) => {
      const items = data[key];
      if (!Array.isArray(items)) throw new ValidationError(`GHL inventory missing ${key}`);
      return items.map((item: unknown) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) throw new ValidationError(`Malformed GHL ${key} item`);
        const row = item as Record<string, unknown>;
        const id = row.id ?? row._id;
        if (typeof id !== "string" || !id || typeof row.name !== "string" || !row.name) throw new ValidationError(`GHL ${key} item missing id/name`);
        return { id, name: row.name, status: typeof row.status === "string" ? row.status : null };
      });
    };
    const [workflowData, funnelData, productData, pipelineData] = await Promise.all([
      request("/workflows/search", "POST", { limit: 100 }),
      request("/funnels/funnel/list?type=funnel&limit=100"),
      request("/products/?limit=100&offset=0"),
      request("/opportunities/pipelines"),
    ]);
    const workflows = list(workflowData, "workflows");
    const funnels = list(funnelData, "funnels");
    const products = list(productData, "products");
    const pipelines = list(pipelineData, "pipelines");
    // Do not certify a truncated response; this account currently has fewer than 100 items per collection.
    const complete = [workflows, funnels, products].every(items => items.length < 100)
      && typeof workflowData.total === "number" && workflowData.total === workflows.length
      && typeof funnelData.count === "number" && funnelData.count === funnels.length
      && Array.isArray(productData.total) && (productData.total[0] as { total?: number } | undefined)?.total === products.length;
    return { locationId, complete, workflows, funnels, products, pipelines };
  }

  /** Bounded price readback, in integer minor units; never alters a live catalog. */
  public async readProductPrices(productId: string) {
    const {apiKey, locationId} = this.requireAuth();
    if (!productId.trim() || productId.length > 200) throw new ValidationError("Invalid product identifier");
    const url = new URL(`${this.baseUrl}/products/${encodeURIComponent(productId)}/price`);
    url.searchParams.set("locationId", locationId);
    url.searchParams.set("limit", "100");
    url.searchParams.set("offset", "0");
    const response = await this.fetchImpl(url, {method:"GET", headers:{Authorization:`Bearer ${apiKey}`, Version:"2021-07-28"}, redirect:"error", signal:AbortSignal.timeout(this.timeoutMs)});
    if (!response.ok) throw new AppError({code:"INTERNAL_ERROR", statusCode:response.status === 429 ? 429 : 502, message:`GHL price readback failed (HTTP ${response.status})`});
    const data = await response.json() as {prices?: unknown; total?: unknown} | null;
    if (!data || !Array.isArray(data.prices)) throw new ValidationError("Missing product prices");
    const prices = data.prices.map((item: unknown) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new ValidationError("Malformed price");
      const row = item as Record<string, unknown>;
      const id = row._id ?? row.id;
      if (row.locationId !== undefined && row.locationId !== locationId) throw new AuthorizationError("Price location mismatch");
      const product = row.productId ?? row.product;
      if (product !== undefined && product !== productId && (!(typeof product === "object" && product !== null) || (product as Record<string,unknown>)._id !== productId)) throw new AuthorizationError("Price product mismatch");
      if (typeof id !== "string" || !id || typeof row.currency !== "string" || typeof row.type !== "string" || typeof row.amount !== "number" || !Number.isFinite(row.amount) || row.amount < 0) throw new ValidationError("Malformed price fields");
      const currency = row.currency.toUpperCase();
      // The audit currently certifies USD only. Do not infer minor units for other currencies.
      const amountCents = currency === "USD" && Number.isSafeInteger(Math.round(row.amount * 100)) && Math.abs(row.amount * 100 - Math.round(row.amount * 100)) < 1e-6 ? Math.round(row.amount * 100) : null;
      return {id, currency, type:row.type, amountCents};
    });
    const total = Array.isArray(data.total) ? (data.total[0] as {total?:unknown} | undefined)?.total : data.total;
    const complete = total === prices.length && prices.length < 100 && new Set(prices.map(p => p.id)).size === prices.length;
    return {locationId, productId, complete, prices};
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

  public async createCheckoutSession(input: {
    stripePriceId: string;
    successUrl: string;
    cancelUrl: string;
    clientReferenceId: string;
    idempotencyKey: string;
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
