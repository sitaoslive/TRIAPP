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
  "EMERGENCY_HALT_ACTIVE",
  "APPROVAL_REQUIRED",
  "TOOL_NOT_REGISTERED",
  "RATE_LIMITED",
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
    retryable: z.boolean().optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});

export type PublicErrorEnvelope = z.infer<typeof PublicErrorEnvelopeSchema>;

export const BuildCommitShaSchema = z.string().regex(/^(?:[0-9a-f]{7,40}|unknown)$/);

export const HealthLiveResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("triapp-api"),
  version: z.string().min(1),
  uptimeSeconds: z.number().nonnegative(),
  timestamp: z.string().datetime(),
  commitSha: BuildCommitShaSchema.optional(),
});

export type HealthLiveResponse = z.infer<typeof HealthLiveResponseSchema>;

export const HealthReadyResponseSchema = z.object({
  status: z.enum(["ready", "degraded"]),
  service: z.literal("triapp-api"),
  version: z.string().min(1),
  timestamp: z.string().datetime(),
  commitSha: BuildCommitShaSchema.optional(),
  checks: z.object({
    database: z.object({
      status: z.enum(["up", "down", "unconfigured"]),
      engine: z.enum(["postgres", "sqlite", "none"]),
      latencyMs: z.number().nonnegative().optional(),
      reason: z.string().optional(),
      // Presence only, never the connection string itself.
      configured: z.boolean().optional(),
    }),
    // Presence booleans only: no email, user id or hash ever leaves here.
    owner: z.object({ provisioned: z.boolean() }).optional(),
    rateLimit: z.object({ scope: z.string().min(1) }).optional(),
  }),
});

export type HealthReadyResponse = z.infer<typeof HealthReadyResponseSchema>;

// ============================================================================
// WP-2A: Authentication Contracts
// ============================================================================

export const AuthPrincipalSchema = z.object({
  userId: z.string().min(1),
  tokenId: z.string().min(1),
  issuer: z.string().min(1),
  audience: z.string().min(1),
  issuedAt: z.number().int().positive(),
  expiresAt: z.number().int().positive(),
});

export type AuthPrincipal = z.infer<typeof AuthPrincipalSchema>;

// ============================================================================
// WP-2B: Workspace Isolation & RBAC Contracts
// ============================================================================

export const WorkspaceRoleSchema = z.enum(["owner", "admin", "member", "viewer"]);
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

export const WorkspaceSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(2).max(64),
  name: z.string().min(1).max(120),
  createdAt: z.string().min(1),
});

export type Workspace = z.infer<typeof WorkspaceSchema>;

export const WorkspaceMembershipSchema = z.object({
  workspaceId: z.string().min(1),
  userId: z.string().min(1),
  role: WorkspaceRoleSchema,
  createdAt: z.string().min(1),
});

export type WorkspaceMembership = z.infer<typeof WorkspaceMembershipSchema>;

// ============================================================================
// WP-2C: Financial Governor Contracts
// ============================================================================

export const BudgetPolicySchema = z.object({
  workspaceId: z.string().min(1),
  prepaidOnly: z.boolean(),
  dailyCapCents: z.number().int().nonnegative(),
  weeklyCapCents: z.number().int().nonnegative(),
  monthlyCapCents: z.number().int().nonnegative(),
  updatedAt: z.string().min(1),
});

export type BudgetPolicy = z.infer<typeof BudgetPolicySchema>;

export const BudgetReservationStatusSchema = z.enum(["held", "committed", "released"]);
export type BudgetReservationStatus = z.infer<typeof BudgetReservationStatusSchema>;

export const BudgetReservationSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  idempotencyKey: z.string().min(1),
  provider: z.string().min(1),
  reservedCents: z.number().int().positive(),
  settledCents: z.number().int().nonnegative().nullable(),
  status: BudgetReservationStatusSchema,
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export type BudgetReservation = z.infer<typeof BudgetReservationSchema>;

// ============================================================================
// WP-2D: Event Outbox Contracts
// ============================================================================

export const OutboxStatusSchema = z.enum(["pending", "published", "dead_letter"]);
export type OutboxStatus = z.infer<typeof OutboxStatusSchema>;

export const DomainEventEnvelopeSchema = z.object({
  schemaVersion: z.literal(1),
  eventId: z.string().min(1),
  workspaceId: z.string().min(1),
  eventType: z.string().min(1),
  occurredAt: z.string().datetime(),
  payload: z.record(z.string(), z.unknown()),
});

export type DomainEventEnvelope = z.infer<typeof DomainEventEnvelopeSchema>;

export const OutboxRecordSchema = z.object({
  eventId: z.string().min(1),
  workspaceId: z.string().min(1),
  eventType: z.string().min(1),
  payloadJson: z.string().min(2),
  status: OutboxStatusSchema,
  attempts: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive(),
  nextAttemptAt: z.string().min(1),
  lastError: z.string().nullable(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export type OutboxRecord = z.infer<typeof OutboxRecordSchema>;

// ============================================================================
// WP-2E: NEXUS Orchestration Contracts
// ============================================================================

export const NexusJobStatusSchema = z.enum([
  "pending",
  "leased",
  "completed",
  "failed",
  "cancelled",
]);

export type NexusJobStatus = z.infer<typeof NexusJobStatusSchema>;

export const NexusJobSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  jobType: z.string().min(1),
  idempotencyKey: z.string().min(1),
  status: NexusJobStatusSchema,
  estimatedCostCents: z.number().int().nonnegative(),
  reservationId: z.string().nullable(),
  leasedBy: z.string().nullable(),
  leaseExpiresAt: z.string().nullable(),
  payloadJson: z.string().min(2),
  resultJson: z.string().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export type NexusJob = z.infer<typeof NexusJobSchema>;

export const WorkerHeartbeatSchema = z.object({
  workerId: z.string().min(1),
  workspaceId: z.string().nullable(),
  status: z.enum(["healthy", "degraded", "draining"]),
  lastSeenAt: z.string().min(1),
  metadataJson: z.string().min(2),
});

export type WorkerHeartbeat = z.infer<typeof WorkerHeartbeatSchema>;

// ============================================================================
// WP-2F: Hermes Communications Contracts
// ============================================================================

export const HermesChannelSchema = z.enum(["email", "sms", "push", "webhook"]);
export type HermesChannel = z.infer<typeof HermesChannelSchema>;

export const HermesDispatchStatusSchema = z.enum([
  "sent",
  "blocked_suppressed",
  "blocked_quiet_hours",
  "blocked_unconfigured",
  "failed",
]);

export type HermesDispatchStatus = z.infer<typeof HermesDispatchStatusSchema>;

export const HermesDispatchRecordSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  idempotencyKey: z.string().min(1),
  channel: HermesChannelSchema,
  recipient: z.string().min(1),
  status: HermesDispatchStatusSchema,
  reason: z.string().nullable(),
  createdAt: z.string().min(1),
});

export type HermesDispatchRecord = z.infer<typeof HermesDispatchRecordSchema>;

export * from "./domain.js";
export * from "./route-manifest.js";
export * from "./phone-responses.js";
export * from "./checkout-brand.js";

export * from "./brand-system.js";
