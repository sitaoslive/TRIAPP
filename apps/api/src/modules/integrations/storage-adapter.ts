import { AppError, ValidationError } from "../../errors/app-error.js";
import {
  blockedUnconfigured,
  normalizeBaseUrl,
  requireNonEmpty,
  resilientFetch,
  type CostAttributionHook,
} from "./http-client.js";

/**
 * A-020 — Object storage adapter interface + Supabase Storage implementation.
 * Signed URLs are issued only by the provider; without SUPABASE_URL +
 * SUPABASE_SERVICE_ROLE_KEY (or an injected adapter) every operation is an
 * explicit blocked state. No URL is ever fabricated locally.
 */
export interface StorageObjectRef {
  bucket: string;
  path: string;
}

export interface SignedUrlResult extends StorageObjectRef {
  signedUrl: string;
  expiresInSeconds: number;
}

export interface StorageAdapter {
  readonly provider: string;
  isConfigured(): boolean;
  upload(input: StorageObjectRef & { bytes: Uint8Array; contentType: string; upsert?: boolean }): Promise<StorageObjectRef & { sizeBytes: number }>;
  createSignedUrl(input: StorageObjectRef & { expiresInSeconds: number }): Promise<SignedUrlResult>;
  createSignedUploadUrl(input: StorageObjectRef): Promise<SignedUrlResult & { token: string }>;
  remove(ref: StorageObjectRef): Promise<{ removed: true }>;
}

function validateRef(ref: StorageObjectRef): StorageObjectRef {
  const bucket = requireNonEmpty(ref.bucket, "bucket");
  const path = requireNonEmpty(ref.path, "path").replace(/^\/+/, "");
  if (path.includes("..") || bucket.includes("/") || bucket.includes("..")) {
    throw new ValidationError("storage bucket/path must not contain traversal segments");
  }
  return { bucket, path };
}

export interface SupabaseStorageConfig {
  supabaseUrl?: string;
  serviceRoleKey?: string;
  timeoutMs?: number;
  maxAttempts?: number;
  backoffBaseMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  onCostAttribution?: CostAttributionHook;
}

export class SupabaseStorageAdapter implements StorageAdapter {
  public readonly provider = "supabase_storage";
  private readonly baseUrl: string | undefined;
  private readonly serviceRoleKey: string | undefined;
  private readonly cfg: SupabaseStorageConfig;

  public constructor(config: SupabaseStorageConfig = {}) {
    this.cfg = config;
    this.baseUrl = config.supabaseUrl?.trim()
      ? `${normalizeBaseUrl(config.supabaseUrl, "Supabase")}/storage/v1`
      : undefined;
    this.serviceRoleKey = config.serviceRoleKey?.trim() || undefined;
  }

  public isConfigured(): boolean {
    return Boolean(this.baseUrl && this.serviceRoleKey);
  }

  public getHealth(): { id: string; configured: boolean; healthState: "unverified" | "authentication_required"; detail: string } {
    return {
      id: this.provider,
      configured: this.isConfigured(),
      healthState: this.isConfigured() ? "unverified" : "authentication_required",
      detail: this.isConfigured()
        ? "Supabase Storage configured; live state unverified until an authorized call succeeds"
        : "Blocked: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing (fail-closed)",
    };
  }

  private requireAuth(): { baseUrl: string; key: string } {
    const missing: string[] = [];
    if (!this.baseUrl) missing.push("SUPABASE_URL");
    if (!this.serviceRoleKey) missing.push("SUPABASE_SERVICE_ROLE_KEY");
    if (missing.length > 0) throw blockedUnconfigured("Supabase Storage", missing);
    return { baseUrl: this.baseUrl as string, key: this.serviceRoleKey as string };
  }

  private transport(operation: string) {
    return {
      provider: this.provider,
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

  private headers(key: string): Record<string, string> {
    return { Authorization: `Bearer ${key}`, apikey: key };
  }

  public async upload(
    input: StorageObjectRef & { bytes: Uint8Array; contentType: string; upsert?: boolean },
  ): Promise<StorageObjectRef & { sizeBytes: number }> {
    const { baseUrl, key } = this.requireAuth();
    const ref = validateRef(input);
    if (input.bytes.byteLength === 0) throw new ValidationError("upload bytes must be non-empty");
    const res = await resilientFetch(
      `${baseUrl}/object/${encodeURIComponent(ref.bucket)}/${ref.path.split("/").map(encodeURIComponent).join("/")}`,
      {
        method: "POST",
        headers: {
          ...this.headers(key),
          "Content-Type": requireNonEmpty(input.contentType, "contentType"),
          "x-upsert": input.upsert ? "true" : "false",
        },
        body: Buffer.from(input.bytes),
      },
      this.transport("storage.upload"),
    );
    const payload = (await res.json().catch(() => ({}))) as { Key?: string };
    if (!payload.Key) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "Supabase Storage upload returned no Key" });
    }
    return { ...ref, sizeBytes: input.bytes.byteLength };
  }

  public async createSignedUrl(
    input: StorageObjectRef & { expiresInSeconds: number },
  ): Promise<SignedUrlResult> {
    const { baseUrl, key } = this.requireAuth();
    const ref = validateRef(input);
    if (!Number.isInteger(input.expiresInSeconds) || input.expiresInSeconds < 60 || input.expiresInSeconds > 7 * 24 * 3600) {
      throw new ValidationError("expiresInSeconds must be an integer in [60, 604800]");
    }
    const res = await resilientFetch(
      `${baseUrl}/object/sign/${encodeURIComponent(ref.bucket)}/${ref.path.split("/").map(encodeURIComponent).join("/")}`,
      {
        method: "POST",
        headers: { ...this.headers(key), "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: input.expiresInSeconds }),
      },
      this.transport("storage.sign"),
    );
    const payload = (await res.json()) as { signedURL?: string; signedUrl?: string };
    const relative = payload.signedURL ?? payload.signedUrl;
    if (!relative) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "Supabase Storage returned no signed URL" });
    }
    const signedUrl = relative.startsWith("http") ? relative : `${baseUrl}${relative.startsWith("/") ? "" : "/"}${relative}`;
    return { ...ref, signedUrl, expiresInSeconds: input.expiresInSeconds };
  }

  public async createSignedUploadUrl(refIn: StorageObjectRef): Promise<SignedUrlResult & { token: string }> {
    const { baseUrl, key } = this.requireAuth();
    const ref = validateRef(refIn);
    const res = await resilientFetch(
      `${baseUrl}/object/upload/sign/${encodeURIComponent(ref.bucket)}/${ref.path.split("/").map(encodeURIComponent).join("/")}`,
      { method: "POST", headers: { ...this.headers(key), "Content-Type": "application/json" }, body: "{}" },
      this.transport("storage.sign_upload"),
    );
    const payload = (await res.json()) as { url?: string; token?: string };
    if (!payload.url || !payload.token) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "Supabase Storage returned no signed upload url/token" });
    }
    const signedUrl = payload.url.startsWith("http") ? payload.url : `${baseUrl}${payload.url.startsWith("/") ? "" : "/"}${payload.url}`;
    return { ...ref, signedUrl, token: payload.token, expiresInSeconds: 7200 };
  }

  public async remove(refIn: StorageObjectRef): Promise<{ removed: true }> {
    const { baseUrl, key } = this.requireAuth();
    const ref = validateRef(refIn);
    await resilientFetch(
      `${baseUrl}/object/${encodeURIComponent(ref.bucket)}`,
      {
        method: "DELETE",
        headers: { ...this.headers(key), "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: [ref.path] }),
      },
      this.transport("storage.remove"),
    );
    return { removed: true };
  }
}

/** Explicit blocked adapter used when no storage provider is commissioned. */
export class BlockedStorageAdapter implements StorageAdapter {
  public readonly provider = "blocked_unconfigured";
  public isConfigured(): boolean {
    return false;
  }
  private blocked(): never {
    throw blockedUnconfigured("Object storage", ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  }
  public async upload(): Promise<never> { return this.blocked(); }
  public async createSignedUrl(): Promise<never> { return this.blocked(); }
  public async createSignedUploadUrl(): Promise<never> { return this.blocked(); }
  public async remove(): Promise<never> { return this.blocked(); }
}
