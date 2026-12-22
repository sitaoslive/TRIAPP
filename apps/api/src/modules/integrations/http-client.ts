import { createHash } from "node:crypto";
import { AppError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import { assertSafeOutboundUrl } from "../security/outbound-url.js";

/**
 * Shared resilient transport for every external call owned by worker C
 * (B-010/B-011/B-012/B-013/D-004). Guarantees, in one place:
 *  - hard per-attempt timeout (AbortSignal.timeout),
 *  - bounded retries only for idempotent-safe failures (network error,
 *    HTTP 429 and 5xx) with exponential backoff + Retry-After honoured,
 *  - explicit rate-limit surfacing (429 stays 429, never masked as success),
 *  - cost-attribution hook invoked once per logical call (never per retry),
 *  - secrets are never included in errors, hooks or return values.
 * No fake success: a non-2xx or malformed payload always throws.
 */
export interface CostAttributionEvent {
  provider: string;
  operation: string;
  workspaceId: string | undefined;
  /** Provider-reported or caller-estimated cost; null when unknown (never invented). */
  estimatedCostCents: number | null;
  attempts: number;
  outcome: "succeeded" | "failed";
  httpStatus: number | undefined;
}

export type CostAttributionHook = (event: CostAttributionEvent) => void;

export interface ResilientHttpOptions {
  provider: string;
  operation: string;
  workspaceId?: string;
  estimatedCostCents?: number | null;
  timeoutMs?: number;
  /** Total attempts including the first. Bounded to [1, 4]. Default 3. */
  maxAttempts?: number;
  /** Base backoff; injectable so contract tests stay fast and deterministic. */
  backoffBaseMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  onCostAttribution?: CostAttributionHook;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_BACKOFF_MS = 10_000;

function retryAfterMs(res: Response): number | undefined {
  const raw = res.headers.get("retry-after");
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_BACKOFF_MS);
  const at = Date.parse(raw);
  if (Number.isFinite(at)) return Math.min(Math.max(at - Date.now(), 0), MAX_BACKOFF_MS);
  return undefined;
}

export async function resilientFetch(
  url: string,
  init: RequestInit,
  options: ResilientHttpOptions,
): Promise<Response> {
  assertSafeOutboundUrl(url, options.provider);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > 120_000) {
    throw new ValidationError("timeoutMs must be between 100 and 120000");
  }
  const method = (init.method ?? "GET").toUpperCase();
  // An arbitrary Idempotency-Key is not a provider guarantee. Mutations
  // are never retried automatically after an ambiguous result.
  const maxAttempts = method === "GET" || method === "HEAD"
    ? Math.min(Math.max(options.maxAttempts ?? 3, 1), 4) : 1;
  const backoffBaseMs = options.backoffBaseMs ?? 250;
  const sleep =
    options.sleepImpl ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const emit = (outcome: "succeeded" | "failed", attempts: number, httpStatus?: number): void => {
    try {
      options.onCostAttribution?.({
        provider: options.provider,
        operation: options.operation,
        workspaceId: options.workspaceId,
        estimatedCostCents: options.estimatedCostCents ?? null,
        attempts,
        outcome,
        httpStatus,
      });
    } catch {
      // Cost attribution must never mask the provider outcome.
    }
  };

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let res: Response;
    try {
      res = await fetchImpl(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await sleep(Math.min(backoffBaseMs * 2 ** (attempt - 1), MAX_BACKOFF_MS));
        continue;
      }
      emit("failed", attempt);
      throw new AppError({
        code: "SERVICE_UNAVAILABLE",
        statusCode: 502,
        message: `${options.provider} ${options.operation} network failure after ${attempt} attempt(s)`,
      });
    }
    if (res.ok) {
      emit("succeeded", attempt, res.status);
      return res;
    }
    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < maxAttempts) {
      const wait = retryAfterMs(res) ?? Math.min(backoffBaseMs * 2 ** (attempt - 1), MAX_BACKOFF_MS);
      // Drain the body so the connection can be reused; content is never logged
      // (provider error bodies may echo request data).
      await res.arrayBuffer().catch(() => undefined);
      await sleep(wait);
      continue;
    }
    emit("failed", attempt, res.status);
    throw new AppError({
      code: res.status === 429 ? "SERVICE_UNAVAILABLE" : "INTERNAL_ERROR",
      statusCode: res.status === 429 ? 429 : 502,
      message:
        res.status === 429
          ? `${options.provider} ${options.operation} rate limited (HTTP 429) after ${attempt} attempt(s)`
          : `${options.provider} ${options.operation} failed (HTTP ${res.status})`,
      details: { provider: options.provider, operation: options.operation, httpStatus: res.status },
    });
  }
  // Unreachable: the loop always returns or throws.
  throw lastError instanceof Error ? lastError : new Error("resilientFetch exhausted");
}

/** Deterministic idempotency key from stable parts (no secret material). */
export function deriveIdempotencyKey(parts: readonly string[]): string {
  const cleaned = parts.map((p) => p.trim());
  if (cleaned.some((p) => p.length === 0)) {
    throw new ValidationError("idempotency key parts must be non-empty");
  }
  return createHash("sha256").update(cleaned.join("\u0000")).digest("hex");
}

/** In-memory dedupe ledger for webhook/event ids with bounded size. */
export class EventDedupeLedger {
  private readonly seen = new Map<string, number>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  public constructor(opts: { maxEntries?: number; ttlMs?: number } = {}) {
    this.maxEntries = Math.min(Math.max(opts.maxEntries ?? 10_000, 16), 100_000);
    this.ttlMs = opts.ttlMs ?? 24 * 60 * 60 * 1000;
  }

  /** Returns true the first time an id is seen, false for duplicates. */
  public claim(eventId: string, nowMs = Date.now()): boolean {
    const id = eventId.trim();
    if (!id) throw new ValidationError("eventId is required for dedupe");
    const prior = this.seen.get(id);
    if (prior !== undefined && nowMs - prior < this.ttlMs) return false;
    this.seen.set(id, nowMs);
    if (this.seen.size > this.maxEntries) {
      // Evict oldest entries (Map preserves insertion order).
      for (const key of this.seen.keys()) {
        if (this.seen.size <= this.maxEntries) break;
        this.seen.delete(key);
      }
    }
    return true;
  }
}

/** Explicit blocked state: callers must surface this, never fabricate a result. */
export function blockedUnconfigured(provider: string, missingEnv: readonly string[]): PolicyBlockedError {
  return new PolicyBlockedError(
    `${provider} integration is blocked: ${missingEnv.join(", ")} not configured (fail-closed, no fake success)`,
    "TRANSPORT_UNCONFIGURED",
    503,
    { provider, missingEnv: [...missingEnv], state: "blocked_unconfigured" },
  );
}

export function approvalRequired(action: string): PolicyBlockedError {
  return new PolicyBlockedError(
    `${action} requires explicit owner approval before any external side effect`,
    "APPROVAL_REQUIRED",
    403,
    { action, state: "approval_required" },
  );
}

export function normalizeBaseUrl(raw: string, label: string): string {
  // C-018: https-only, public host, provider allowlist (test loopback only exception).
  return assertSafeOutboundUrl(raw, label);
}

export function requireNonEmpty(value: string | undefined, field: string): string {
  const trimmed = value?.trim();
  if (!trimmed) throw new ValidationError(`${field} is required`);
  return trimmed;
}

/** Adapt resilientFetch to the plain fetch signature used by legacy adapters. */
export function resilientFetchImpl(
  fetchImpl: typeof fetch | undefined,
  provider: string,
  timeoutMs: number,
  onCostAttribution?: CostAttributionHook,
): typeof fetch {
  const impl = fetchImpl ?? fetch;
  return ((input: string | URL | Request, init?: RequestInit) =>
    resilientFetch(String(input), init ?? {}, {
      provider,
      operation: "legacy_adapter_call",
      timeoutMs,
      fetchImpl: impl,
      ...(onCostAttribution ? { onCostAttribution } : {}),
    })) as typeof fetch;
}
