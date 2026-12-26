import { createVerify, timingSafeEqual } from "node:crypto";
import { AppError, AuthorizationError, ConflictError, ValidationError } from "../../errors/app-error.js";
import {
  EventDedupeLedger,
  approvalRequired,
  blockedUnconfigured,
  deriveIdempotencyKey,
  normalizeBaseUrl,
  requireNonEmpty,
  resilientFetch,
  type CostAttributionHook,
} from "./http-client.js";

/**
 * B-010 — Complete GoHighLevel (LeadConnector) REST v2 adapter, fail-closed.
 *
 * Real API shapes (services.leadconnectorhq.com, Version: 2021-07-28):
 *  - POST /contacts/upsert                       -> { contact: { id, ... }, new }
 *  - GET  /contacts/{id}                         -> { contact: {...} }
 *  - GET  /contacts/?locationId=&query=&limit=   -> { contacts: [...], meta }
 *  - POST /opportunities/                        -> { opportunity: { id, ... } }
 *  - GET  /opportunities/{id}                    -> { opportunity: {...} }
 *  - PUT  /opportunities/{id}                    -> { opportunity: {...} }
 *  - GET  /opportunities/pipelines?locationId=   -> { pipelines: [{ id, stages }] }
 *  - GET  /workflows/?locationId=                -> { workflows: [{ id, name, status }] }
 *  - POST /contacts/{id}/workflow/{workflowId}   -> { succeded: true } (sic, GHL spelling)
 *  - GET  /social-media-posting/{locationId}/accounts -> { results: { accounts: [...] } }
 *  - POST /social-media-posting/{locationId}/posts    -> { results: { post: { _id, status } } }
 *  - GET  /social-media-posting/{locationId}/posts    -> { results: { posts: [...] } }
 *
 * Without GHL_API_KEY + GHL_LOCATION_ID every method throws an explicit
 * blocked_unconfigured PolicyBlockedError — never a fabricated record.
 * Writes carry a deterministic idempotency key (header + dedupe ledger) and
 * social publishing additionally requires explicit owner approval.
 */
export interface GhlContact {
  id: string;
  locationId: string | undefined;
  name: string | undefined;
  email: string | undefined;
  phone: string | undefined;
  tags: string[];
}
export interface GhlOpportunity {
  id: string;
  name: string | undefined;
  pipelineId: string | undefined;
  pipelineStageId: string | undefined;
  status: string | undefined;
  monetaryValue: number | undefined;
  contactId: string | undefined;
}
export interface GhlPipeline {
  id: string;
  name: string | undefined;
  stages: Array<{ id: string; name: string | undefined; position: number | undefined }>;
}
export interface GhlWorkflow {
  id: string;
  name: string | undefined;
  status: string | undefined;
}
export interface GhlSocialAccount {
  id: string;
  name: string | undefined;
  platform: string | undefined;
}
export interface GhlSocialPost {
  id: string;
  status: string | undefined;
  summary: string | undefined;
  scheduleDate: string | undefined;
  accountIds?: string[];
}

export interface GhlAdapterConfig {
  baseUrl?: string;
  apiKey?: string;
  locationId?: string;
  /** PEM public key used to verify GHL webhook signatures (x-wh-signature). */
  webhookPublicKey?: string;
  timeoutMs?: number;
  maxAttempts?: number;
  backoffBaseMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  onCostAttribution?: CostAttributionHook;
}

interface RawContact { id?: string; locationId?: string; name?: string; contactName?: string; email?: string; phone?: string; tags?: string[] }
interface RawOpportunity { id?: string; name?: string; pipelineId?: string; pipelineStageId?: string; status?: string; monetaryValue?: number; contactId?: string }

function mapContact(raw: RawContact): GhlContact {
  if (!raw.id) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL contact payload missing id" });
  return {
    id: raw.id,
    locationId: raw.locationId,
    name: raw.name ?? raw.contactName,
    email: raw.email,
    phone: raw.phone,
    tags: Array.isArray(raw.tags) ? raw.tags : [],
  };
}
function mapOpportunity(raw: RawOpportunity): GhlOpportunity {
  if (!raw.id) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL opportunity payload missing id" });
  return {
    id: raw.id, name: raw.name, pipelineId: raw.pipelineId,
    pipelineStageId: raw.pipelineStageId, status: raw.status,
    monetaryValue: raw.monetaryValue, contactId: raw.contactId,
  };
}

export class GhlAdapter {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly locationId: string | undefined;
  private readonly webhookPublicKey: string | undefined;
  private readonly cfg: GhlAdapterConfig;
  private readonly writeDedupe = new EventDedupeLedger();
  private readonly webhookDedupe = new EventDedupeLedger();

  public constructor(config: GhlAdapterConfig = {}) {
    this.cfg = config;
    this.baseUrl = normalizeBaseUrl(config.baseUrl ?? "https://services.leadconnectorhq.com", "GHL");
    this.apiKey = config.apiKey?.trim() || undefined;
    this.locationId = config.locationId?.trim() || undefined;
    this.webhookPublicKey = config.webhookPublicKey?.trim() || undefined;
  }

  public getConfiguredLocationId(): string | undefined { return this.locationId; }

  public isConfigured(): boolean {
    return Boolean(this.apiKey && this.locationId);
  }

  public getHealth(): { id: string; configured: boolean; healthState: "unverified" | "authentication_required"; detail: string } {
    return {
      id: "ghl_v2",
      configured: this.isConfigured(),
      healthState: this.isConfigured() ? "unverified" : "authentication_required",
      detail: this.isConfigured()
        ? "GHL credentials present; live state unverified until an authorized call succeeds"
        : "Blocked: GHL_API_KEY / GHL_LOCATION_ID missing (fail-closed)",
    };
  }

  private requireAuth(): { apiKey: string; locationId: string } {
    const missing: string[] = [];
    if (!this.apiKey) missing.push("GHL_API_KEY");
    if (!this.locationId) missing.push("GHL_LOCATION_ID");
    if (missing.length > 0) throw blockedUnconfigured("GoHighLevel", missing);
    return { apiKey: this.apiKey as string, locationId: this.locationId as string };
  }

  private async request<T>(
    operation: string,
    path: string,
    init: { method: string; body?: unknown; idempotencyKey?: string; workspaceId?: string },
  ): Promise<T> {
    const { apiKey } = this.requireAuth();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      Version: "2021-07-28",
      Accept: "application/json",
    };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;
    const res = await resilientFetch(
      `${this.baseUrl}${path}`,
      {
        method: init.method,
        headers,
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      },
      {
        provider: "ghl",
        operation,
        ...(init.workspaceId ? { workspaceId: init.workspaceId } : {}),
        estimatedCostCents: 0,
        ...(this.cfg.timeoutMs !== undefined ? { timeoutMs: this.cfg.timeoutMs } : {}),
        ...(this.cfg.maxAttempts !== undefined ? { maxAttempts: this.cfg.maxAttempts } : {}),
        ...(this.cfg.backoffBaseMs !== undefined ? { backoffBaseMs: this.cfg.backoffBaseMs } : {}),
        ...(this.cfg.fetchImpl ? { fetchImpl: this.cfg.fetchImpl } : {}),
        ...(this.cfg.sleepImpl ? { sleepImpl: this.cfg.sleepImpl } : {}),
        ...(this.cfg.onCostAttribution ? { onCostAttribution: this.cfg.onCostAttribution } : {}),
      },
    );
    return (await res.json()) as T;
  }

  /** Idempotent contact upsert; duplicate submissions in-process are deduped by key. */
  public async upsertContact(input: {
    name: string; email?: string; phone?: string; tags?: string[];
    workspaceId?: string; idempotencyKey?: string;
  }): Promise<{ contact: GhlContact; isNew: boolean | undefined; deduplicated: boolean }> {
    const { locationId } = this.requireAuth();
    const name = requireNonEmpty(input.name, "name");
    if (!input.email?.trim() && !input.phone?.trim()) {
      throw new ValidationError("GHL contact upsert requires email or phone for dedupe");
    }
    const key = input.idempotencyKey ?? deriveIdempotencyKey([
      "ghl.contact.upsert", locationId, (input.email ?? input.phone ?? "").trim().toLowerCase(),
    ]);
    const firstClaim = this.writeDedupe.claim(key);
    if (!firstClaim) throw new ConflictError("Duplicate or uncertain GHL write; reconcile provider state before resubmission", "IDEMPOTENCY_CONFLICT");
    const payload = await this.request<{ contact?: RawContact; new?: boolean }>(
      "contacts.upsert", "/contacts/upsert",
      {
        method: "POST", idempotencyKey: key,
        ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
        body: {
          locationId, name,
          ...(input.email ? { email: input.email.trim() } : {}),
          ...(input.phone ? { phone: input.phone.trim() } : {}),
          ...(input.tags ? { tags: input.tags } : {}),
        },
      },
    );
    if (!payload.contact) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL contact upsert returned no contact" });
    }
    return { contact: mapContact(payload.contact), isNew: payload.new, deduplicated: !firstClaim };
  }

  public async getContact(contactId: string): Promise<GhlContact> {
    this.requireAuth();
    const payload = await this.request<{ contact?: RawContact }>(
      "contacts.get", `/contacts/${encodeURIComponent(requireNonEmpty(contactId, "contactId"))}`,
      { method: "GET" },
    );
    if (!payload.contact) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL get contact returned no contact" });
    return mapContact(payload.contact);
  }

  public async searchContacts(input: { query?: string; limit?: number } = {}): Promise<GhlContact[]> {
    const { locationId } = this.requireAuth();
    const params = new URLSearchParams({ locationId, limit: String(Math.min(Math.max(input.limit ?? 20, 1), 100)) });
    if (input.query?.trim()) params.set("query", input.query.trim());
    const payload = await this.request<{ contacts?: RawContact[] }>(
      "contacts.search", `/contacts/?${params.toString()}`, { method: "GET" },
    );
    if (!Array.isArray(payload.contacts)) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL contact search returned no contacts array" });
    }
    return payload.contacts.map(mapContact);
  }

  public async listPipelines(): Promise<GhlPipeline[]> {
    const { locationId } = this.requireAuth();
    const payload = await this.request<{ pipelines?: Array<{ id?: string; name?: string; stages?: Array<{ id?: string; name?: string; position?: number }> }> }>(
      "opportunities.pipelines", `/opportunities/pipelines?locationId=${encodeURIComponent(locationId)}`,
      { method: "GET" },
    );
    if (!Array.isArray(payload.pipelines)) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL pipelines returned no pipelines array" });
    }
    return payload.pipelines.map((p) => {
      if (!p.id) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL pipeline missing id" });
      return {
        id: p.id, name: p.name,
        stages: (p.stages ?? []).map((s) => {
          if (!s.id) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL pipeline stage missing id" });
          return { id: s.id, name: s.name, position: s.position };
        }),
      };
    });
  }

  public async createOpportunity(input: {
    name: string; pipelineId: string; pipelineStageId: string; contactId: string;
    status?: "open" | "won" | "lost" | "abandoned"; monetaryValue?: number;
    workspaceId?: string; idempotencyKey?: string;
  }): Promise<{ opportunity: GhlOpportunity; deduplicated: boolean }> {
    const { locationId } = this.requireAuth();
    const key = input.idempotencyKey ?? deriveIdempotencyKey([
      "ghl.opportunity.create", locationId, input.contactId, input.pipelineId, input.name.trim(),
    ]);
    const firstClaim = this.writeDedupe.claim(key);
    if (!firstClaim) throw new ConflictError("Duplicate or uncertain GHL write; reconcile provider state before resubmission", "IDEMPOTENCY_CONFLICT");
    const payload = await this.request<{ opportunity?: RawOpportunity }>(
      "opportunities.create", "/opportunities/",
      {
        method: "POST", idempotencyKey: key,
        ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
        body: {
          locationId,
          name: requireNonEmpty(input.name, "name"),
          pipelineId: requireNonEmpty(input.pipelineId, "pipelineId"),
          pipelineStageId: requireNonEmpty(input.pipelineStageId, "pipelineStageId"),
          contactId: requireNonEmpty(input.contactId, "contactId"),
          status: input.status ?? "open",
          ...(input.monetaryValue !== undefined ? { monetaryValue: input.monetaryValue } : {}),
        },
      },
    );
    if (!payload.opportunity) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL create opportunity returned no opportunity" });
    return { opportunity: mapOpportunity(payload.opportunity), deduplicated: !firstClaim };
  }

  public async getOpportunity(opportunityId: string): Promise<GhlOpportunity> {
    this.requireAuth();
    const payload = await this.request<{ opportunity?: RawOpportunity }>(
      "opportunities.get", `/opportunities/${encodeURIComponent(requireNonEmpty(opportunityId, "opportunityId"))}`,
      { method: "GET" },
    );
    if (!payload.opportunity) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL get opportunity returned no opportunity" });
    return mapOpportunity(payload.opportunity);
  }

  public async updateOpportunity(input: {
    opportunityId: string; pipelineStageId?: string;
    status?: "open" | "won" | "lost" | "abandoned"; monetaryValue?: number; name?: string;
  }): Promise<GhlOpportunity> {
    this.requireAuth();
    const payload = await this.request<{ opportunity?: RawOpportunity }>(
      "opportunities.update", `/opportunities/${encodeURIComponent(requireNonEmpty(input.opportunityId, "opportunityId"))}`,
      {
        method: "PUT",
        body: {
          ...(input.pipelineStageId ? { pipelineStageId: input.pipelineStageId } : {}),
          ...(input.status ? { status: input.status } : {}),
          ...(input.monetaryValue !== undefined ? { monetaryValue: input.monetaryValue } : {}),
          ...(input.name ? { name: input.name } : {}),
        },
      },
    );
    if (!payload.opportunity) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL update opportunity returned no opportunity" });
    return mapOpportunity(payload.opportunity);
  }

  public async listWorkflows(): Promise<GhlWorkflow[]> {
    const { locationId } = this.requireAuth();
    const payload = await this.request<{ workflows?: Array<{ id?: string; name?: string; status?: string }> }>(
      "workflows.list", `/workflows/?locationId=${encodeURIComponent(locationId)}`, { method: "GET" },
    );
    if (!Array.isArray(payload.workflows)) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL workflows returned no workflows array" });
    }
    return payload.workflows.map((w) => {
      if (!w.id) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL workflow missing id" });
      return { id: w.id, name: w.name, status: w.status };
    });
  }

  /** Enrolling a contact in a workflow can send messages: approval-gated. */
  public async addContactToWorkflow(input: {
    contactId: string; workflowId: string; ownerApproved: boolean; eventStartTimeIso?: string;
  }): Promise<{ enrolled: true }> {
    this.requireAuth();
    if (!input.ownerApproved) throw approvalRequired("GHL workflow enrollment");
    const payload = await this.request<{ succeded?: boolean; succeeded?: boolean }>(
      "workflows.enroll",
      `/contacts/${encodeURIComponent(requireNonEmpty(input.contactId, "contactId"))}/workflow/${encodeURIComponent(requireNonEmpty(input.workflowId, "workflowId"))}`,
      {
        method: "POST",
        body: { ...(input.eventStartTimeIso ? { eventStartTime: input.eventStartTimeIso } : {}) },
      },
    );
    if (payload.succeded !== true && payload.succeeded !== true) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL workflow enrollment was not confirmed by provider" });
    }
    return { enrolled: true };
  }

  public async listSocialAccounts(): Promise<GhlSocialAccount[]> {
    const { locationId } = this.requireAuth();
    const payload = await this.request<{ results?: { accounts?: Array<{ _id?: string; id?: string; name?: string; platform?: string }> } }>(
      "social.accounts", `/social-media-posting/${encodeURIComponent(locationId)}/accounts`, { method: "GET" },
    );
    const accounts = payload.results?.accounts;
    if (!Array.isArray(accounts)) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL social accounts returned no accounts array" });
    }
    return accounts.map((a) => {
      const id = a._id ?? a.id;
      if (!id) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL social account missing id" });
      return { id, name: a.name, platform: a.platform };
    });
  }

  /** Social Planner write: approval-gated, idempotent, read-after-write verified by caller via listSocialPosts. */
  public async scheduleSocialPost(input: {
    accountIds: string[]; summary: string; mediaUrls?: string[];
    scheduleDateIso: string; ownerApproved: boolean; workspaceId?: string; idempotencyKey?: string;
  }): Promise<{ post: GhlSocialPost; deduplicated: boolean }> {
    const { locationId } = this.requireAuth();
    if (!input.ownerApproved) throw approvalRequired("GHL Social Planner scheduling");
    if (input.accountIds.length === 0) throw new ValidationError("accountIds must be non-empty");
    if (Number.isNaN(Date.parse(input.scheduleDateIso))) {
      throw new ValidationError("scheduleDateIso must be a valid ISO date-time");
    }
    const key = input.idempotencyKey ?? deriveIdempotencyKey([
      "ghl.social.schedule", locationId, input.accountIds.join(","), input.scheduleDateIso, input.summary.trim(),
    ]);
    const firstClaim = this.writeDedupe.claim(key);
    if (!firstClaim) throw new ConflictError("Duplicate or uncertain GHL write; reconcile provider state before resubmission", "IDEMPOTENCY_CONFLICT");
    const payload = await this.request<{ results?: { post?: { _id?: string; status?: string; summary?: string; scheduleDate?: string } } }>(
      "social.schedule", `/social-media-posting/${encodeURIComponent(locationId)}/posts`,
      {
        method: "POST", idempotencyKey: key,
        ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
        body: {
          accountIds: input.accountIds,
          summary: requireNonEmpty(input.summary, "summary"),
          media: (input.mediaUrls ?? []).map((url) => ({ url })),
          scheduleDate: input.scheduleDateIso,
          status: "scheduled",
        },
      },
    );
    const post = payload.results?.post;
    if (!post?._id) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL Social Planner returned no post id" });
    return {
      post: { id: post._id, status: post.status, summary: post.summary, scheduleDate: post.scheduleDate },
      deduplicated: !firstClaim,
    };
  }

  public async listSocialPosts(): Promise<GhlSocialPost[]> {
    const { locationId } = this.requireAuth();
    const payload = await this.request<{ results?: { posts?: Array<{ _id?: string; status?: string; summary?: string; scheduleDate?: string; accountIds?: unknown }> } }>(
      "social.posts", `/social-media-posting/${encodeURIComponent(locationId)}/posts`, { method: "GET" },
    );
    const posts = payload.results?.posts;
    if (!Array.isArray(posts)) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL social posts returned no posts array" });
    }
    return posts.map((p) => {
      if (!p._id) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "GHL social post missing _id" });
      return { id: p._id, status: p.status, summary: p.summary, scheduleDate: p.scheduleDate,
        ...(Array.isArray(p.accountIds) && p.accountIds.every((id): id is string => typeof id === "string") ? { accountIds: p.accountIds } : {}) };
    });
  }

  /**
   * Verify a GHL webhook. GHL signs the raw body with its RSA private key and
   * sends base64 in `x-wh-signature`; verification needs the configured PEM
   * public key (GHL_WEBHOOK_PUBLIC_KEY). Missing key or bad signature fails
   * closed. Returns dedupe verdict so replays are processed at most once.
   */
  public verifyWebhook(input: {
    rawBody: string; signatureBase64: string | undefined; eventId?: string;
  }): { verified: true; duplicate: boolean } {
    if (!this.webhookPublicKey) throw blockedUnconfigured("GoHighLevel webhooks", ["GHL_WEBHOOK_PUBLIC_KEY"]);
    const signature = input.signatureBase64?.trim();
    if (!signature) throw new AuthorizationError("Missing GHL webhook signature header");
    let valid = false;
    try {
      const verifier = createVerify("RSA-SHA256");
      verifier.update(input.rawBody);
      verifier.end();
      valid = verifier.verify(this.webhookPublicKey, Buffer.from(signature, "base64"));
    } catch {
      valid = false;
    }
    if (!valid) throw new AuthorizationError("Invalid GHL webhook signature");
    const duplicate = input.eventId ? !this.webhookDedupe.claim(input.eventId) : false;
    return { verified: true, duplicate };
  }

  /** Constant-time comparison helper for shared-secret webhook variants. */
  public static secretsMatch(a: string, b: string): boolean {
    const ba = Buffer.from(a);
    const bb = Buffer.from(b);
    return ba.length === bb.length && timingSafeEqual(ba, bb);
  }
}
