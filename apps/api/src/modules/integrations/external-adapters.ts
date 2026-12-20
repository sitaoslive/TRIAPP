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
 * Supports contacts upsert, CRM readback, inventory and Social Planner scheduling.
 * Fails closed when GHL_API_KEY or GHL_LOCATION_ID is missing.
 */
export class GhlRestV2Adapter {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly locationId: string | undefined;
  private readonly workspaceId: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  public constructor(config: {
    baseUrl?: string;
    apiKey?: string;
    locationId?: string;
    workspaceId?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }) {
    this.baseUrl = normalizeUrl(config.baseUrl ?? "https://services.leadconnectorhq.com");
    this.apiKey = config.apiKey?.trim() || undefined;
    this.locationId = config.locationId?.trim() || undefined;
    this.workspaceId = config.workspaceId?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 20_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  public getConfiguredLocationId(): string | undefined { return this.locationId; }
  public getConfiguredWorkspaceId(): string | undefined { return this.workspaceId; }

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

  /** A single sub-account credential is never shared across TRIAPP workspaces. */
  public assertWorkspaceBinding(workspaceId: string, locationId?: string): string {
    const auth = this.requireAuth();
    if (!this.workspaceId) throw new PolicyBlockedError("GHL_WORKSPACE_ID is not configured", "TRANSPORT_UNCONFIGURED", 503);
    if (this.workspaceId !== workspaceId || (locationId !== undefined && locationId !== auth.locationId)) {
      throw new AuthorizationError("GHL location is not authorized for this workspace");
    }
    return auth.locationId;
  }

  private async requestV3(path: string, options: RequestInit = {}): Promise<Record<string, unknown>> {
    const { apiKey } = this.requireAuth();
    const response = await this.fetchImpl(this.baseUrl + path, {
      ...options, headers: { ...options.headers, Authorization: `Bearer ${apiKey}`, Version: "v3", Accept: "application/json" },
      redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new AppError({ code: "INTERNAL_ERROR", statusCode: response.status === 429 ? 429 : 502, message: `GHL API request failed (HTTP ${response.status})` });
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || Array.isArray(body) || (body as Record<string, unknown>).success === false) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL API response invalid or unsuccessful" });
    }
    return body as Record<string, unknown>;
  }

  private cleanDiscoveryResources(items: unknown, locationId: string) {
    if (!Array.isArray(items)) throw new ValidationError("GHL resource collection missing");
    const records = items.map((item: unknown) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new ValidationError("Invalid GHL resource");
      const row = item as Record<string, unknown>;
      if (row.locationId !== undefined && row.locationId !== locationId) throw new AuthorizationError("GHL returned a mismatched location");
      const id = row.id ?? row._id;
      if (typeof id !== "string" || !id.trim()) throw new ValidationError("GHL resource has no identifier");
      return { id, name: typeof row.name === "string" ? row.name : null,
        status: typeof row.status === "string" ? row.status : null,
        platform: typeof row.platform === "string" ? row.platform : null,
        active: typeof row.active === "boolean" ? row.active : null,
        isExpired: typeof row.isExpired === "boolean" ? row.isExpired : null,
        stages: Array.isArray(row.stages) ? row.stages.map((stage: unknown) => {
          if (!stage || typeof stage !== "object" || Array.isArray(stage)) throw new ValidationError("Invalid GHL pipeline stage");
          const st = stage as Record<string, unknown>;
          if (typeof st.id !== "string" || !st.id.trim()) throw new ValidationError("GHL pipeline stage has no identifier");
          return { id: st.id, name: typeof st.name === "string" ? st.name : null };
        }) : undefined };
    });
    if (new Set(records.map(row => row.id)).size !== records.length) throw new ConflictError("GHL discovery returned duplicate resource identifiers");
    return records;
  }

  /** Bounded, explicitly selected read-only inventory page. No provider payloads or credentials are exposed. */
  public async discoverResourcePage(input: {
    workspaceId: string;
    resource: "funnels" | "products" | "workflows" | "pipelines" | "social_accounts";
    offset: number;
    limit: number;
  }) {
    const locationId = this.assertWorkspaceBinding(input.workspaceId);
    if (!Number.isSafeInteger(input.offset) || input.offset < 0 || !Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 100) {
      throw new ValidationError("Invalid resource discovery pagination");
    }
    const endpoints = {
      funnels: "/funnels/funnel/list", products: "/products",
      workflows: "/workflows", pipelines: "/opportunities/pipelines",
      social_accounts: `/social-media-posting/${encodeURIComponent(locationId)}/accounts`,
    };
    const paginated = input.resource === "funnels" || input.resource === "products";
    if (!paginated && input.offset !== 0) throw new ValidationError("Selected resource does not support offset pagination");
    const query = new URLSearchParams();
    if (input.resource !== "social_accounts") query.set("locationId", locationId);
    if (paginated) {
      query.set("offset", String(input.offset));
      query.set("limit", String(input.limit));
    }
    const path = endpoints[input.resource] + (query.size ? "?" + query.toString() : "");
    const data = await this.requestV3(path, {method: "GET"});
    if (data.locationId !== undefined && data.locationId !== locationId) throw new AuthorizationError("GHL returned a mismatched location");
    const items = input.resource === "social_accounts" ? (data.results as Record<string, unknown> | undefined)?.accounts : data[input.resource];
    // Current funnel contract can return a single object; preserve that shape without claiming completeness.
    const collection = input.resource === "funnels" && items && typeof items === "object" && !Array.isArray(items) ? [items] : items;
    const records = this.cleanDiscoveryResources(collection, locationId);
    // Do not certify completeness based on a short page alone; providers return different total shapes.
    const rawTotal = data.count ?? (Array.isArray(data.total) ? (data.total[0] as { total?: unknown } | undefined)?.total : data.total);
    const total = typeof rawTotal === "number" && Number.isSafeInteger(rawTotal) && rawTotal >= 0 ? rawTotal : null;
    const end = input.offset + records.length;
    if (paginated && (!Number.isSafeInteger(end) || records.length > input.limit || (total !== null && records.length > 0 && total < end))) throw new ConflictError("GHL discovery returned inconsistent pagination");
    if (paginated && total !== null && records.length === 0 && input.offset < total) throw new ConflictError("GHL discovery returned empty page before reported total");
    const nextOffset = paginated && records.length > 0 && (total !== null ? end < total : records.length === input.limit) ? end : null;
    return { resource: input.resource, locationId, records, retrievedAtUtc: new Date().toISOString(),
      paginated, offset: paginated ? input.offset : null, limit: paginated ? input.limit : null, total, nextOffset,
      complete: paginated ? input.offset === 0 && total !== null && end === total : false,
      verification: "provider_read_only" as const };
  }

  public async discoverResources(workspaceId: string) {
    const locationId = this.assertWorkspaceBinding(workspaceId);
    const tasks = [
      ["pipelines", "pipelines"], ["workflows", "workflows"],
      ["socialAccounts", "social_accounts"], ["funnels", "funnels"], ["products", "products"],
    ] as const;
    const groups = await Promise.all(tasks.map(async ([kind, resource]) => {
      try {
        const page = await this.discoverResourcePage({workspaceId, resource, offset: 0, limit: 50});
        return { kind, status: "verified" as const, resources: page.records, total: page.total, nextOffset: page.nextOffset };
      } catch {
        return { kind, status: "unavailable" as const, resources: null, total: null, nextOffset: null };
      }
    }));
    return { locationId, checkedAt: new Date().toISOString(), complete: false, groups,
      note: "Bounded read-only inventory; funnels and products are first page only; unavailable groups are not empty inventories." };
  }

  public async getSocialPost(workspaceId: string, postId: string) {
    const locationId = this.assertWorkspaceBinding(workspaceId);
    if (!postId.trim()) throw new ValidationError("GHL post identifier required");
    const data = await this.requestV3(`/social-media-posting/${encodeURIComponent(locationId)}/posts/${encodeURIComponent(postId)}`);
    const post = (data.results as Record<string, unknown> | undefined)?.post as Record<string, unknown> | undefined;
    if (data.success !== true || !post || post._id !== postId || post.locationId !== locationId || typeof post.status !== "string") {
      throw new ConflictError("GHL post identity or provider status could not be verified");
    }
    return post;
  }

  public async uploadApprovedMedia(workspaceId: string, file: { content: Uint8Array; mimeType: string; filename: string }) {
    this.assertWorkspaceBinding(workspaceId);
    if (!["image/jpeg", "image/png", "video/mp4"].includes(file.mimeType) || file.content.byteLength === 0 || file.content.byteLength > 16 * 1024 * 1024) {
      throw new ValidationError("Unsupported or oversized approved social media");
    }
    const data = new FormData();
    data.append("file", new Blob([new Uint8Array(file.content)], { type: file.mimeType }), file.filename);
    data.append("hosted", "false");
    const result = await this.requestV3("/medias/upload-file", { method: "POST", body: data });
    if (typeof result.fileId !== "string" || typeof result.url !== "string" || !result.url.startsWith("https://")) {
      throw new ConflictError("GHL media upload did not return an HTTPS media identifier");
    }
    return { fileId: result.fileId, url: result.url };
  }

  public async submitApprovedSocialPost(workspaceId: string, input: { accountId: string; platform: string; summary: string; mediaUrl: string; mimeType: string; scheduleDateIso: string; type: "post" | "reel" }) {
    const locationId = this.assertWorkspaceBinding(workspaceId);
    const accounts = await this.requestV3(`/social-media-posting/${encodeURIComponent(locationId)}/accounts`);
    const rows = (accounts.results as Record<string, unknown> | undefined)?.accounts;
    if (!Array.isArray(rows) || !rows.some(row => row.id === input.accountId && row.locationId === locationId && row.platform === input.platform && row.active === true && row.isExpired === false)) {
      throw new AuthorizationError("Social account is not active and authorized in the bound GHL location");
    }
    const response = await this.requestV3(`/social-media-posting/${encodeURIComponent(locationId)}/posts`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountIds: [input.accountId], summary: input.summary, media: [{ url: input.mediaUrl, type: input.mimeType }], scheduleDate: input.scheduleDateIso, status: "scheduled", type: input.type }),
    });
    const post = (response.results as Record<string, unknown> | undefined)?.post as Record<string, unknown> | undefined;
    if (response.success !== true || !post || typeof post._id !== "string" || !post._id) {
      throw new ConflictError("GHL submission has no confirmed post identifier; reconcile manually before retrying");
    }
    return { postId: post._id };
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
      if (!data || typeof data !== "object" || Array.isArray(data) || (data as Record<string, unknown>).success === false) throw new ValidationError("Malformed or unsuccessful GHL inventory response");
      if ((data as Record<string, unknown>).locationId !== undefined && (data as Record<string, unknown>).locationId !== locationId) throw new AuthorizationError("GHL inventory location mismatch");
      return data as Record<string, unknown>;
    };
    const list = (data: Record<string, unknown>, key: string) => {
      const items = data[key];
      if (!Array.isArray(items)) throw new ValidationError(`GHL inventory missing ${key}`);
      const records = items.map((item: unknown) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) throw new ValidationError(`Malformed GHL ${key} item`);
        const row = item as Record<string, unknown>;
        if (row.locationId !== undefined && row.locationId !== locationId) throw new AuthorizationError("GHL inventory resource location mismatch");
        const id = row.id ?? row._id;
        if (typeof id !== "string" || !id || typeof row.name !== "string" || !row.name) throw new ValidationError(`GHL ${key} item missing id/name`);
        return { id, name: row.name, status: typeof row.status === "string" ? row.status : null };
      });
      if (new Set(records.map(row => row.id)).size !== records.length) throw new ConflictError("GHL inventory returned duplicate resource identifiers");
      return records;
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
 * The selected Render account is primary; an ambiguous submission is never
 * automatically retried across accounts. n8n is allowed only before any Render submission.
 */
export class RenderWorkflowsAdapter {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly serviceId: string | undefined;
  private readonly workflowSlug: string | undefined;
  private readonly secondaryApiKey: string | undefined;
  private readonly secondaryWorkflowSlug: string | undefined;
  private readonly activeAccount: "primary" | "secondary";
  private readonly backupEnabled: boolean;
  private readonly backupWebhookUrl: string | undefined;
  private readonly backupSigningSecret: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  public constructor(config: {
    baseUrl?: string; apiKey?: string; serviceId?: string; workflowSlug?: string;
    secondaryApiKey?: string; secondaryWorkflowSlug?: string; activeAccount?: "primary" | "secondary";
    backupEnabled?: boolean; backupWebhookUrl?: string; backupSigningSecret?: string;
    timeoutMs?: number; fetchImpl?: typeof fetch;
  }) {
    this.baseUrl = normalizeUrl(config.baseUrl ?? "https://api.render.com/v1");
    this.apiKey = config.apiKey?.trim() || undefined;
    this.serviceId = config.serviceId?.trim() || undefined;
    this.workflowSlug = config.workflowSlug?.trim() || undefined;
    this.secondaryApiKey = config.secondaryApiKey?.trim() || undefined;
    this.secondaryWorkflowSlug = config.secondaryWorkflowSlug?.trim() || undefined;
    this.activeAccount = config.activeAccount ?? "primary";
    this.backupEnabled = config.backupEnabled ?? false;
    this.backupWebhookUrl = config.backupWebhookUrl?.trim() || undefined;
    this.backupSigningSecret = config.backupSigningSecret?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 20_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  private selectedAccount(): { key?: string; slug?: string } {
    const key = this.activeAccount === "secondary" ? this.secondaryApiKey : this.apiKey;
    const slug = this.activeAccount === "secondary" ? this.secondaryWorkflowSlug : this.workflowSlug;
    return { ...(key ? { key } : {}), ...(slug ? { slug } : {}) };
  }

  public isConfigured(): boolean {
    const {key, slug} = this.selectedAccount();
    return Boolean(key && slug && /^[a-zA-Z0-9][a-zA-Z0-9-]{0,127}$/.test(slug) && !slug.startsWith("wfl-"));
  }

  public isBackupConfigured(): boolean {
    return Boolean(this.backupEnabled && this.backupWebhookUrl?.startsWith("https://") && this.backupSigningSecret && this.backupSigningSecret.length >= 32);
  }

  public getHealth(): IntegrationHealthSnapshot {
    return {
      id: "render_workflows",
      configured: this.isConfigured(),
      healthState: this.isConfigured() ? "unverified" : "authentication_required",
      detail: `Render account: ${this.activeAccount}; workflow slug ${this.isConfigured() ? "configured" : "missing"}; service ID ${this.serviceId ? "set" : "missing"}; n8n emergency backup ${this.isBackupConfigured() ? "armed" : "disabled"}`,
    };
  }

  public async dispatchTask(input: {
    missionId: string; taskId: string; workspaceId: string; idempotencyKey: string;
    taskName: string; artifactRefs: string[];
  }): Promise<{ renderRunId: string; status: string; executionBackend?: "render_primary" | "render_secondary" | "n8n_emergency_backup" }> {
    // Only the actual registered, bounded diagnostic is supported until further
    // handlers receive their own approval, typed contract and runtime proof.
    if (input.taskName !== "system.diagnostic.ping" || input.artifactRefs.length !== 0 ||
        ![input.missionId, input.taskId, input.workspaceId, input.idempotencyKey]
          .every(v => /^[A-Za-z0-9_.:-]{1,128}$/.test(v))) {
      throw new PolicyBlockedError("Render dispatch requires a registered zero-cost diagnostic and opaque IDs", "TOOL_NOT_REGISTERED", 403);
    }
    const envelope = {
      missionId: input.missionId, taskId: input.taskId, workspaceId: input.workspaceId,
      idempotencyKey: input.idempotencyKey, taskName: input.taskName, artifactRefs: [] as string[],
    };
    const account = this.selectedAccount();
    if (!this.isConfigured() || !account.key || !account.slug) {
      // No submission attempted, so this is the only automatic n8n branch.
      // The owner must explicitly configure and arm the emergency webhook.
      if (!this.isBackupConfigured() || !this.backupWebhookUrl || !this.backupSigningSecret) {
        throw new PolicyBlockedError("Render workflow credentials/slug not configured; backup disabled", "TRANSPORT_UNCONFIGURED", 503);
      }
      const body = JSON.stringify(envelope);
      const res = await this.fetchImpl(this.backupWebhookUrl, {
        method: "POST", redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.backupSigningSecret}`,
          "X-Trinity-Signature": createHmac("sha256", this.backupSigningSecret).update(body).digest("hex"),
          "Idempotency-Key": input.idempotencyKey,
        },
        body, signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) throw new AppError({code:"INTERNAL_ERROR",statusCode:502,message:`n8n backup dispatch failed (HTTP ${res.status})`});
      const receipt = await res.json() as {jobId?: unknown; status?: unknown};
      if (typeof receipt.jobId !== "string" || !receipt.jobId || receipt.status !== "submitted") {
        throw new AppError({code:"INTERNAL_ERROR",statusCode:502,message:"n8n did not return a NEXUS submission receipt"});
      }
      return {renderRunId:receipt.jobId,status:"submitted",executionBackend:"n8n_emergency_backup"};
    }
    // Render's idempotency is scoped to a workflow and lasts 24 hours.
    // Use the canonical workspace/mission/task key; never silently change account
    // after possible acceptance. NEXUS also deduplicates independently.
    const renderKey = createHmac("sha256", "triapp-render-dispatch-v1")
      .update(JSON.stringify([input.workspaceId,input.missionId,input.taskId,input.idempotencyKey])).digest("hex");
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/task-runs`, {
        method: "POST", redirect: "error",
        headers: {Authorization:`Bearer ${account.key}`,"Content-Type":"application/json"},
        body: JSON.stringify({task:`${account.slug}/triapp_dispatch`,input:[envelope],idempotencyKey:renderKey}),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new AppError({code:"INTERNAL_ERROR",statusCode:503,message:"Render outcome unknown; reconcile run before any retry or failover"});
    }
    if (!res.ok) {
      throw new AppError({code:"INTERNAL_ERROR",statusCode:res.status===429?429:502,
        message:`Render dispatch rejected (HTTP ${res.status}); reconcile before changing account or activating backup`});
    }
    const payload = await res.json() as {id?:unknown;status?:unknown};
    if (typeof payload.id !== "string" || !payload.id || typeof payload.status !== "string" || !payload.status) {
      throw new AppError({code:"INTERNAL_ERROR",statusCode:502,message:"Render response missing run receipt; reconcile before retry"});
    }
    return {renderRunId:payload.id,status:payload.status,executionBackend:this.activeAccount==="secondary"?"render_secondary":"render_primary"};
  }
}
