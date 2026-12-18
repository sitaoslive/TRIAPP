import { z } from "zod";

export const ErrorCodeSchema = z.enum([
  "VALIDATION_ERROR",
  "AUTHENTICATION_REQUIRED",
  "AUTHENTICATION_INVALID",
  "AUTHORIZATION_DENIED",
  "WORKSPACE_ACCESS_DENIED",
  "NOT_FOUND",
  "CONFLICT",
  "IDEMPOTENCY_CONFLICT",
  "PREPAID_ONLY_VIOLATION",
  "BUDGET_EXCEEDED",
  "UNKNOWN_COST_BLOCKED",
  "TRANSPORT_UNCONFIGURED",
  "QUIET_HOURS_BLOCKED",
  "RECIPIENT_SUPPRESSED",
  "DATABASE_ERROR",
  "SERVICE_UNAVAILABLE",
  "INTERNAL_ERROR",
]);

export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const PublicErrorEnvelopeSchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string().min(1),
    requestId: z.string().min(1),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});

export type PublicErrorEnvelope = z.infer<typeof PublicErrorEnvelopeSchema>;

export const HealthLiveResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("triapp-api"),
  version: z.string().min(1),
  uptimeSeconds: z.number().nonnegative(),
  timestamp: z.string().datetime(),
});

export type HealthLiveResponse = z.infer<typeof HealthLiveResponseSchema>;

export const HealthReadyResponseSchema = z.object({
  status: z.enum(["ready", "degraded"]),
  service: z.literal("triapp-api"),
  version: z.string().min(1),
  timestamp: z.string().datetime(),
  checks: z.object({
    database: z.object({
      status: z.enum(["up", "down", "unconfigured"]),
      engine: z.enum(["postgres", "sqlite", "none"]),
      latencyMs: z.number().nonnegative().optional(),
      reason: z.string().optional(),
    }),
  }),
});

export type HealthReadyResponse = z.infer<typeof HealthReadyResponseSchema>;
