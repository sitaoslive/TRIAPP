export type TriErrorKind =
  | "offline" | "timeout" | "cancelled" | "unauthenticated" | "unauthorized" | "not_found" | "validation"
  | "rate_limited" | "approval_required" | "policy_blocked" | "unavailable" | "server" | "schema" | "not_configured" | "demo";

/** One structured error for every failed call, so screens can show an honest, specific state. */
export class TriError extends Error {
  readonly kind: TriErrorKind;
  readonly status: number | null;
  readonly code: string | null;
  readonly requestId: string | null;
  readonly retryable: boolean;
  readonly details: Record<string, unknown> | null;

  constructor(init: {
    kind: TriErrorKind; message: string; status?: number | null; code?: string | null;
    requestId?: string | null; retryable?: boolean; details?: Record<string, unknown> | null;
  }) {
    super(init.message);
    this.name = "TriError";
    this.kind = init.kind;
    this.status = init.status ?? null;
    this.code = init.code ?? null;
    this.requestId = init.requestId ?? null;
    this.retryable = init.retryable ?? false;
    this.details = init.details ?? null;
  }
}

/** The server's error codes, copied from ErrorCodeSchema in TRIAPP packages/contracts/src/index.ts. */
export const ERROR_CODES = [
  "VALIDATION_ERROR", "AUTHENTICATION_REQUIRED", "AUTHENTICATION_INVALID", "AUTHORIZATION_DENIED", "WORKSPACE_ACCESS_DENIED", "NOT_FOUND",
  "CONFLICT", "IDEMPOTENCY_CONFLICT", "PREPAID_ONLY_VIOLATION", "BUDGET_EXCEEDED", "UNKNOWN_COST_BLOCKED", "TRANSPORT_UNCONFIGURED",
  "QUIET_HOURS_BLOCKED", "RECIPIENT_SUPPRESSED", "EMERGENCY_HALT_ACTIVE", "APPROVAL_REQUIRED", "TOOL_NOT_REGISTERED", "RATE_LIMITED",
  "DATABASE_ERROR", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR",
] as const;

export interface ErrorEnvelope { code: string; message: string; requestId: string; retryable?: boolean; details?: Record<string, unknown> }

/**
 * Reads the server's PublicErrorEnvelope exactly: { error: { code, message, requestId, retryable?, details? } } with a
 * known code. Anything else is not an envelope, and nothing in it is shown to the owner.
 */
export function readErrorEnvelope(body: unknown): ErrorEnvelope | null {
  if (typeof body !== "object" || body === null) return null;
  const error = (body as { error?: unknown }).error;
  if (typeof error !== "object" || error === null) return null;
  const e = error as Record<string, unknown>;
  if (typeof e.code !== "string" || !(ERROR_CODES as readonly string[]).includes(e.code)) return null;
  if (typeof e.message !== "string" || e.message.length === 0) return null;
  if (typeof e.requestId !== "string" || e.requestId.length === 0) return null;
  if (e.retryable !== undefined && typeof e.retryable !== "boolean") return null;
  if (e.details !== undefined && (typeof e.details !== "object" || e.details === null || Array.isArray(e.details))) return null;
  return {
    code: e.code, message: e.message, requestId: e.requestId,
    ...(e.retryable !== undefined ? { retryable: e.retryable } : {}),
    ...(e.details !== undefined ? { details: e.details as Record<string, unknown> } : {}),
  };
}

export function kindFromStatus(status: number, code: string | null): TriErrorKind {
  if (code === "APPROVAL_REQUIRED") return "approval_required";
  if (status === 401) return "unauthenticated";
  if (status === 403) return code === "AUTHORIZATION_DENIED" || code === "WORKSPACE_ACCESS_DENIED" ? "unauthorized" : "policy_blocked";
  if (status === 404) return "not_found";
  if (status === 400 || status === 422) return "validation";
  if (status === 409) return "policy_blocked";
  if (status === 429) return "rate_limited";
  if (status === 503) return "unavailable";
  return "server";
}

export function asTriError(error: unknown): TriError {
  if (error instanceof TriError) return error;
  return new TriError({ kind: "server", message: error instanceof Error ? error.message : "Unexpected error" });
}

/** Plain words for the owner; never a status code or stack. */
export function describeError(error: TriError): { title: string; next: string } {
  switch (error.kind) {
    case "offline": return { title: "No connection to the TRI server", next: "Check your connection and try again." };
    case "timeout": return { title: "The server took too long to answer", next: "Try again in a moment." };
    case "cancelled": return { title: "Cancelled", next: "Nothing was sent." };
    case "unauthenticated": return { title: "Your session has ended", next: "Sign in again to continue." };
    case "unauthorized": return { title: "You do not have access to this", next: "This workspace or action is not authorised for your account." };
    case "not_found": return { title: "Not found on the server", next: "The record may have been removed." };
    case "validation": return { title: "The server rejected the request", next: error.message };
    case "rate_limited": return { title: "Too many requests", next: "Wait a moment and try again." };
    case "approval_required": return { title: "Owner approval required", next: error.message };
    case "policy_blocked": return { title: "Blocked by a server rule", next: error.message };
    case "unavailable": return { title: "This service is not available", next: error.message };
    case "schema": return { title: "The server answered in an unexpected format", next: "The app and server versions may not match." };
    case "not_configured": return { title: "This build has no server address", next: "The TRI server address is set when the app is built." };
    case "demo": return { title: "Demo mode: nothing was sent", next: "This build is not connected to a TRI server, so actions are switched off." };
    default: return { title: "The server reported a problem", next: "Try again. If it keeps happening, check system health." };
  }
}
