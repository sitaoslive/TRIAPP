import type { z } from "zod";

import { kindFromStatus, TriError, readErrorEnvelope } from "./errors";

export interface HttpDeps {
  baseUrl: () => string | null;
  token: () => string | null;
  fetchImpl?: typeof fetch;
  /** Called when the server says the session is no longer valid. */
  onAuthLost?: () => void;
  /** Called after every attempt, so the app knows whether the server is reachable. */
  onReachability?: (reachable: boolean) => void;
  requestId?: () => string;
  wait?: (ms: number) => Promise<void>;
}

export interface RequestOptions<T> {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  query?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  /** Response validation; a mismatch is reported as a schema error, never rendered. */
  schema?: z.ZodType<T>;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Defaults to true. Only login and health go without a token. */
  auth?: boolean;
  /** Body is plain text (the event stream snapshot). */
  text?: boolean;
  /** Repeat-safe key (BT-14): sent as the Idempotency-Key header; routes that accept
   * it replay the first result for the same key and body instead of running twice. */
  idempotencyKey?: string;
}

export const DEFAULT_TIMEOUT_MS = 20_000;
const RETRYABLE_STATUS = new Set([502, 503, 504]);

export function newRequestId(): string {
  const hex = () => Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, "0");
  return `tri-${Date.now().toString(36)}-${hex()}${hex()}`;
}

export function buildUrl(base: string, path: string, query?: RequestOptions<unknown>["query"]): string {
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === "") continue;
    pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return `${base.replace(/\/+$/, "")}${path}${pairs.length ? `?${pairs.join("&")}` : ""}`;
}

/**
 * The single HTTP path to the TRIAPP API. Reads retry once on a transport failure; anything that changes state is
 * sent exactly once per call, because the server does not promise idempotency for every route. The routes that do
 * (command, approval decision, emergency control, calendar create) dedup on the Idempotency-Key header, so a
 * caller holding the key from a lost attempt can safely send that same key again (BT-14).
 */
export function createHttp(deps: HttpDeps) {
  const doFetch = deps.fetchImpl ?? fetch;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  async function attempt<T>(options: RequestOptions<T>, requestId: string): Promise<T> {
    const base = deps.baseUrl();
    if (!base) throw new TriError({ kind: "not_configured", message: "Server address not set" });
    const method = options.method ?? "GET";
    const headers: Record<string, string> = { "X-Request-Id": requestId };
    if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
    if (options.auth !== false) {
      const token = deps.token();
      if (!token) {
        throw new TriError({ kind: "unauthenticated", message: "No active session", status: 401 });
      }
      headers.Authorization = `Bearer ${token}`;
    }
    if (options.body !== undefined) headers["Content-Type"] = "application/json";

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const onCallerAbort = () => controller.abort();
    if (options.signal?.aborted) controller.abort();
    options.signal?.addEventListener("abort", onCallerAbort, { once: true });

    let response: Response;
    try {
      response = await doFetch(buildUrl(base, options.path, options.query), {
        method,
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        signal: controller.signal,
      });
    } catch {
      if (options.signal?.aborted) throw new TriError({ kind: "cancelled", message: "Request cancelled", requestId });
      if (timedOut) {
        deps.onReachability?.(false);
        throw new TriError({ kind: "timeout", message: "The server took too long to answer", requestId, retryable: true });
      }
      deps.onReachability?.(false);
      throw new TriError({ kind: "offline", message: "The TRI server could not be reached", requestId, retryable: true });
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onCallerAbort);
    }

    deps.onReachability?.(true);
    const serverRequestId = response.headers.get("x-request-id") ?? requestId;

    if (!response.ok) {
      let envelope: ReturnType<typeof readErrorEnvelope> = null;
      try { envelope = readErrorEnvelope(await response.json()); } catch { /* not JSON: treated as no envelope */ }
      const code = envelope?.code ?? null;
      const kind = kindFromStatus(response.status, code);
      if (kind === "unauthenticated" && options.auth !== false) deps.onAuthLost?.();
      throw new TriError({
        // Only the envelope's public message is ever shown; any other error body is replaced by a plain sentence.
        kind, message: envelope?.message ?? "The server answered with an error it did not explain", status: response.status, code,
        requestId: envelope?.requestId ?? serverRequestId, details: envelope?.details ?? null,
        retryable: envelope?.retryable ?? RETRYABLE_STATUS.has(response.status),
      });
    }

    if (options.text) return (await response.text()) as T;
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new TriError({ kind: "schema", message: "The server answer was not valid JSON", status: response.status, requestId: serverRequestId });
    }
    if (!options.schema) return json as T;
    const parsed = options.schema.safeParse(json);
    if (!parsed.success) {
      throw new TriError({
        kind: "schema", message: "The server answer did not match the expected format", status: response.status,
        requestId: serverRequestId, details: { issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`) },
      });
    }
    return parsed.data;
  }

  async function request<T>(options: RequestOptions<T>): Promise<T> {
    const requestId = deps.requestId?.() ?? newRequestId();
    const isRead = (options.method ?? "GET") === "GET";
    try {
      return await attempt(options, requestId);
    } catch (error) {
      if (!(error instanceof TriError) || !isRead || !error.retryable || options.signal?.aborted) throw error;
      await wait(400);
      return attempt(options, requestId);
    }
  }

  return { request };
}

export type Http = ReturnType<typeof createHttp>;
