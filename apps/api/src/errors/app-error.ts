import type { ErrorCode, PublicErrorEnvelope } from "@triapp/contracts";

export interface AppErrorOptions {
  code: ErrorCode;
  statusCode: number;
  message: string;
  details?: Record<string, unknown>;
  cause?: unknown;
}

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly details: Record<string, unknown> | undefined;

  public constructor(options: AppErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.details = options.details;
  }

  public toPublicEnvelope(requestId: string): PublicErrorEnvelope {
    return {
      error: {
        code: this.code,
        message: this.message,
        requestId,
        ...(this.details !== undefined ? { details: this.details } : {}),
      },
    };
  }
}

export class ValidationError extends AppError {
  public constructor(message: string, details?: Record<string, unknown>) {
    super({
      code: "VALIDATION_ERROR",
      statusCode: 400,
      message,
      ...(details !== undefined ? { details } : {}),
    });
  }
}

export class AuthenticationError extends AppError {
  public constructor(
    message: string,
    code: "AUTHENTICATION_REQUIRED" | "AUTHENTICATION_INVALID" = "AUTHENTICATION_REQUIRED",
  ) {
    super({
      code,
      statusCode: 401,
      message,
    });
  }
}

export class AuthorizationError extends AppError {
  public constructor(
    message: string,
    code: "AUTHORIZATION_DENIED" | "WORKSPACE_ACCESS_DENIED" = "AUTHORIZATION_DENIED",
  ) {
    super({
      code,
      statusCode: 403,
      message,
    });
  }
}

export class NotFoundError extends AppError {
  public constructor(message: string) {
    super({
      code: "NOT_FOUND",
      statusCode: 404,
      message,
    });
  }
}

export class ConflictError extends AppError {
  public constructor(
    message: string,
    code: "CONFLICT" | "IDEMPOTENCY_CONFLICT" = "CONFLICT",
  ) {
    super({
      code,
      statusCode: 409,
      message,
    });
  }
}

export class BudgetPolicyError extends AppError {
  public constructor(
    message: string,
    code: "PREPAID_ONLY_VIOLATION" | "BUDGET_EXCEEDED" | "UNKNOWN_COST_BLOCKED",
    details?: Record<string, unknown>,
  ) {
    super({
      code,
      statusCode: 402,
      message,
      ...(details !== undefined ? { details } : {}),
    });
  }
}

export class PolicyBlockedError extends AppError {
  public constructor(
    message: string,
    code:
      | "TRANSPORT_UNCONFIGURED"
      | "QUIET_HOURS_BLOCKED"
      | "RECIPIENT_SUPPRESSED"
      | "EMERGENCY_HALT_ACTIVE"
      | "APPROVAL_REQUIRED"
      | "TOOL_NOT_REGISTERED",
    statusCode = 409,
    details?: Record<string, unknown>,
  ) {
    super({
      code,
      statusCode,
      message,
      ...(details !== undefined ? { details } : {}),
    });
  }
}

export class DatabaseError extends AppError {
  public constructor(message: string, cause?: unknown) {
    super({
      code: "DATABASE_ERROR",
      statusCode: 503,
      message,
      ...(cause !== undefined ? { cause } : {}),
    });
  }
}

export class ServiceUnavailableError extends AppError {
  public constructor(message: string, details?: Record<string, unknown>) {
    super({
      code: "SERVICE_UNAVAILABLE",
      statusCode: 503,
      message,
      ...(details !== undefined ? { details } : {}),
    });
  }
}

export function normalizeUnknownError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }
  return new AppError({
    code: "INTERNAL_ERROR",
    statusCode: 500,
    message: "An unexpected internal error occurred",
    cause: error,
  });
}
