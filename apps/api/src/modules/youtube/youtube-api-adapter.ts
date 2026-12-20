import { AppError, ValidationError } from "../../errors/app-error.js";
import {
  approvalRequired,
  blockedUnconfigured,
  normalizeBaseUrl,
  requireNonEmpty,
  resilientFetch,
  type CostAttributionHook,
} from "../integrations/http-client.js";

/**
 * B-013 — YouTube Data API v3 + Analytics API adapter, OAuth-ready, fail-closed.
 *
 *  - Upload/schedule require an OAuth2 access token (YOUTUBE_ACCESS_TOKEN,
 *    scope youtube.upload / youtube) AND explicit owner approval per call.
 *    An API key alone can never publish and is only used for public reads.
 *  - Upload uses the resumable protocol: POST /upload/youtube/v3/videos
 *    ?uploadType=resumable&part=snippet,status -> Location session URI ->
 *    PUT bytes -> { id, snippet, status }.
 *  - Scheduling = private video with status.publishAt (videos.update).
 *  - Analytics: GET youtubeanalytics.googleapis.com/v2/reports.
 *  - Without credentials every method is an explicit blocked state.
 *  - Refresh-token exchange is provided (oauth2.googleapis.com/token) but
 *    only runs when client id/secret + refresh token are configured; tokens
 *    are returned to the caller for vault storage and never logged.
 */
export interface YouTubeAdapterConfig {
  accessToken?: string;
  apiKey?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  dataBaseUrl?: string;
  uploadBaseUrl?: string;
  analyticsBaseUrl?: string;
  tokenBaseUrl?: string;
  timeoutMs?: number;
  maxAttempts?: number;
  backoffBaseMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  onCostAttribution?: CostAttributionHook;
}

export interface YouTubeVideoMetadata {
  title: string;
  description: string;
  tags?: string[];
  categoryId?: string;
  defaultLanguage?: string;
}

export interface YouTubeVideoResult {
  videoId: string;
  privacyStatus: string | undefined;
  publishAt: string | undefined;
  uploadStatus: string | undefined;
}

export class YouTubeApiAdapter {
  private accessToken: string | undefined;
  private readonly cfg: YouTubeAdapterConfig;
  private readonly dataBaseUrl: string;
  private readonly uploadBaseUrl: string;
  private readonly analyticsBaseUrl: string;
  private readonly tokenBaseUrl: string;

  public constructor(config: YouTubeAdapterConfig = {}) {
    this.cfg = config;
    this.accessToken = config.accessToken?.trim() || undefined;
    this.dataBaseUrl = normalizeBaseUrl(config.dataBaseUrl ?? "https://www.googleapis.com/youtube/v3", "YouTube Data");
    this.uploadBaseUrl = normalizeBaseUrl(config.uploadBaseUrl ?? "https://www.googleapis.com/upload/youtube/v3", "YouTube Upload");
    this.analyticsBaseUrl = normalizeBaseUrl(config.analyticsBaseUrl ?? "https://youtubeanalytics.googleapis.com/v2", "YouTube Analytics");
    this.tokenBaseUrl = normalizeBaseUrl(config.tokenBaseUrl ?? "https://oauth2.googleapis.com", "Google OAuth");
  }

  public isConfigured(): boolean {
    return Boolean(this.accessToken);
  }

  public canRefresh(): boolean {
    return Boolean(this.cfg.clientId?.trim() && this.cfg.clientSecret?.trim() && this.cfg.refreshToken?.trim());
  }

  public getHealth(): { id: string; configured: boolean; healthState: "unverified" | "authentication_required"; detail: string } {
    return {
      id: "youtube_api",
      configured: this.isConfigured(),
      healthState: this.isConfigured() ? "unverified" : "authentication_required",
      detail: this.isConfigured()
        ? "YouTube OAuth access token present (unverified); publish still approval-gated"
        : this.canRefresh()
          ? "Blocked: YOUTUBE_ACCESS_TOKEN missing; refresh credentials present, call refreshAccessToken() first"
          : "Blocked: YOUTUBE_ACCESS_TOKEN missing (fail-closed; API key alone cannot publish)",
    };
  }

  private requireToken(): string {
    if (!this.accessToken) throw blockedUnconfigured("YouTube", ["YOUTUBE_ACCESS_TOKEN"]);
    return this.accessToken;
  }

  private transport(operation: string) {
    return {
      provider: "youtube",
      operation,
      estimatedCostCents: 0,
      ...(this.cfg.timeoutMs !== undefined ? { timeoutMs: this.cfg.timeoutMs } : {}),
      ...(this.cfg.maxAttempts !== undefined ? { maxAttempts: this.cfg.maxAttempts } : {}),
      ...(this.cfg.backoffBaseMs !== undefined ? { backoffBaseMs: this.cfg.backoffBaseMs } : {}),
      ...(this.cfg.fetchImpl ? { fetchImpl: this.cfg.fetchImpl } : {}),
      ...(this.cfg.sleepImpl ? { sleepImpl: this.cfg.sleepImpl } : {}),
      ...(this.cfg.onCostAttribution ? { onCostAttribution: this.cfg.onCostAttribution } : {}),
    };
  }

  /** Exchange refresh token for a fresh access token. Caller vaults the result. */
  public async refreshAccessToken(): Promise<{ accessToken: string; expiresInSeconds: number | undefined; scope: string | undefined }> {
    if (!this.canRefresh()) {
      throw blockedUnconfigured("YouTube OAuth refresh", [
        "YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET", "YOUTUBE_REFRESH_TOKEN",
      ]);
    }
    const form = new URLSearchParams({
      client_id: this.cfg.clientId as string,
      client_secret: this.cfg.clientSecret as string,
      refresh_token: this.cfg.refreshToken as string,
      grant_type: "refresh_token",
    });
    const res = await resilientFetch(
      `${this.tokenBaseUrl}/token`,
      { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString() },
      this.transport("oauth.token.refresh"),
    );
    const payload = (await res.json()) as { access_token?: string; expires_in?: number; scope?: string };
    if (!payload.access_token) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "Google OAuth refresh returned no access_token" });
    }
    this.accessToken = payload.access_token;
    return { accessToken: payload.access_token, expiresInSeconds: payload.expires_in, scope: payload.scope };
  }

  public async getMyChannel(): Promise<{ channelId: string; title: string | undefined; subscriberCount: string | undefined; videoCount: string | undefined }> {
    const token = this.requireToken();
    const res = await resilientFetch(
      `${this.dataBaseUrl}/channels?part=snippet,statistics&mine=true`,
      { method: "GET", headers: { Authorization: `Bearer ${token}` } },
      this.transport("channels.list.mine"),
    );
    const payload = (await res.json()) as {
      items?: Array<{ id?: string; snippet?: { title?: string }; statistics?: { subscriberCount?: string; videoCount?: string } }>;
    };
    const item = payload.items?.[0];
    if (!item?.id) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "YouTube channels.list returned no channel" });
    return {
      channelId: item.id,
      title: item.snippet?.title,
      subscriberCount: item.statistics?.subscriberCount,
      videoCount: item.statistics?.videoCount,
    };
  }

  /**
   * Resumable upload. Always uploads as private (or scheduled-private when
   * publishAtIso is set); going public is a separate approval-gated update.
   */
  public async uploadVideo(input: {
    metadata: YouTubeVideoMetadata;
    bytes: Uint8Array;
    contentType: string;
    publishAtIso?: string;
    ownerApproved: boolean;
    idempotencyKey: string;
  }): Promise<YouTubeVideoResult> {
    const token = this.requireToken();
    if (!input.ownerApproved) throw approvalRequired("YouTube video upload");
    requireNonEmpty(input.idempotencyKey, "idempotencyKey");
    const title = requireNonEmpty(input.metadata.title, "metadata.title");
    if (title.length > 100) throw new ValidationError("YouTube title must be <= 100 characters");
    if (input.bytes.byteLength === 0) throw new ValidationError("video bytes must be non-empty");
    if (input.publishAtIso && Number.isNaN(Date.parse(input.publishAtIso))) {
      throw new ValidationError("publishAtIso must be a valid ISO date-time");
    }
    const body = {
      snippet: {
        title,
        description: input.metadata.description ?? "",
        ...(input.metadata.tags ? { tags: input.metadata.tags } : {}),
        categoryId: input.metadata.categoryId ?? "27",
        ...(input.metadata.defaultLanguage ? { defaultLanguage: input.metadata.defaultLanguage } : {}),
      },
      status: {
        privacyStatus: "private",
        selfDeclaredMadeForKids: false,
        ...(input.publishAtIso ? { publishAt: input.publishAtIso } : {}),
      },
    };
    const initRes = await resilientFetch(
      `${this.uploadBaseUrl}/videos?uploadType=resumable&part=snippet,status`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "X-Upload-Content-Type": requireNonEmpty(input.contentType, "contentType"),
          "X-Upload-Content-Length": String(input.bytes.byteLength),
          "Idempotency-Key": input.idempotencyKey,
        },
        body: JSON.stringify(body),
      },
      this.transport("videos.insert.resumable.init"),
    );
    const sessionUri = initRes.headers.get("location");
    await initRes.arrayBuffer().catch(() => undefined);
    if (!sessionUri) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "YouTube resumable upload returned no session Location" });
    }
    const putRes = await resilientFetch(
      sessionUri,
      {
        method: "PUT",
        headers: { "Content-Type": input.contentType, "Content-Length": String(input.bytes.byteLength) },
        body: Buffer.from(input.bytes),
      },
      this.transport("videos.insert.resumable.put"),
    );
    const payload = (await putRes.json()) as {
      id?: string;
      status?: { privacyStatus?: string; publishAt?: string; uploadStatus?: string };
    };
    if (!payload.id) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "YouTube upload returned no video id" });
    return {
      videoId: payload.id,
      privacyStatus: payload.status?.privacyStatus,
      publishAt: payload.status?.publishAt,
      uploadStatus: payload.status?.uploadStatus,
    };
  }

  /** Schedule (private + publishAt) or publish (public). Approval-gated. */
  public async setVideoVisibility(input: {
    videoId: string;
    privacyStatus: "private" | "unlisted" | "public";
    publishAtIso?: string;
    ownerApproved: boolean;
  }): Promise<YouTubeVideoResult> {
    const token = this.requireToken();
    if (!input.ownerApproved) throw approvalRequired("YouTube visibility change");
    if (input.publishAtIso && input.privacyStatus !== "private") {
      throw new ValidationError("publishAt scheduling requires privacyStatus=private");
    }
    const res = await resilientFetch(
      `${this.dataBaseUrl}/videos?part=status`,
      {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          id: requireNonEmpty(input.videoId, "videoId"),
          status: {
            privacyStatus: input.privacyStatus,
            selfDeclaredMadeForKids: false,
            ...(input.publishAtIso ? { publishAt: input.publishAtIso } : {}),
          },
        }),
      },
      this.transport("videos.update.status"),
    );
    const payload = (await res.json()) as {
      id?: string;
      status?: { privacyStatus?: string; publishAt?: string; uploadStatus?: string };
    };
    if (!payload.id) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "YouTube videos.update returned no id" });
    return {
      videoId: payload.id,
      privacyStatus: payload.status?.privacyStatus,
      publishAt: payload.status?.publishAt,
      uploadStatus: payload.status?.uploadStatus,
    };
  }

  public async getVideo(videoId: string): Promise<YouTubeVideoResult & { title: string | undefined }> {
    const token = this.requireToken();
    const res = await resilientFetch(
      `${this.dataBaseUrl}/videos?part=snippet,status&id=${encodeURIComponent(requireNonEmpty(videoId, "videoId"))}`,
      { method: "GET", headers: { Authorization: `Bearer ${token}` } },
      this.transport("videos.list"),
    );
    const payload = (await res.json()) as {
      items?: Array<{ id?: string; snippet?: { title?: string }; status?: { privacyStatus?: string; publishAt?: string; uploadStatus?: string } }>;
    };
    const item = payload.items?.[0];
    if (!item?.id) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "YouTube videos.list returned no video" });
    return {
      videoId: item.id,
      title: item.snippet?.title,
      privacyStatus: item.status?.privacyStatus,
      publishAt: item.status?.publishAt,
      uploadStatus: item.status?.uploadStatus,
    };
  }

  /** Channel analytics report. Values are provider-reported, never estimated here. */
  public async queryAnalytics(input: {
    channelId: string;
    startDate: string;
    endDate: string;
    metrics: string[];
    dimensions?: string[];
  }): Promise<{ columnHeaders: string[]; rows: unknown[][] }> {
    const token = this.requireToken();
    if (input.metrics.length === 0) throw new ValidationError("metrics must be non-empty");
    const params = new URLSearchParams({
      ids: `channel==${requireNonEmpty(input.channelId, "channelId")}`,
      startDate: requireNonEmpty(input.startDate, "startDate"),
      endDate: requireNonEmpty(input.endDate, "endDate"),
      metrics: input.metrics.join(","),
    });
    if (input.dimensions?.length) params.set("dimensions", input.dimensions.join(","));
    const res = await resilientFetch(
      `${this.analyticsBaseUrl}/reports?${params.toString()}`,
      { method: "GET", headers: { Authorization: `Bearer ${token}` } },
      this.transport("analytics.reports.query"),
    );
    const payload = (await res.json()) as {
      columnHeaders?: Array<{ name?: string }>;
      rows?: unknown[][];
    };
    return {
      columnHeaders: (payload.columnHeaders ?? []).map((c) => c.name ?? ""),
      rows: Array.isArray(payload.rows) ? payload.rows : [],
    };
  }
}
