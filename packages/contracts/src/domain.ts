import { z } from "zod";

export const CONTRACT_SCHEMA_VERSION = 1 as const;

const ToolRequiredRoleSchema = z.enum(["owner", "admin", "member", "viewer"]);

export const WorkspaceCategorySchema = z.enum([
  "personal_hq",
  "trinity_studio",
  "trinity_factory",
  "trinity_to_start",
  "trinity_action_lab",
  "telegram_academy",
  "petwise",
  "atome_design",
  "lex_isolated",
  "art_project",
  "software_project",
  "digital_product",
  "client_project",
  "experimental_venture",
]);
export type WorkspaceCategory = z.infer<typeof WorkspaceCategorySchema>;

export const AutonomyLevelSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
]);
export type AutonomyLevel = z.infer<typeof AutonomyLevelSchema>;

// 3. Project
export const ProjectContractSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  name: z.string().min(1).max(160),
  objective: z.string().min(1),
  status: z.enum(["draft", "active", "paused", "completed", "archived"]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ProjectContract = z.infer<typeof ProjectContractSchema>;

// 4. Mission
export const MissionContractSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  projectId: z.string().min(1),
  objective: z.string().min(1),
  priority: z.enum(["low", "normal", "high", "critical"]),
  autonomyLevel: AutonomyLevelSchema,
  budgetCapCents: z.number().int().nonnegative(),
  status: z.enum(["proposed", "approved", "running", "paused", "completed", "failed", "cancelled"]),
  stopConditions: z.array(z.string().min(1)).min(1),
  createdAt: z.string().datetime(),
});
export type MissionContract = z.infer<typeof MissionContractSchema>;

// 5. Task
export const TaskContractSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  missionId: z.string().min(1),
  title: z.string().min(1).max(200),
  dependsOnTaskIds: z.array(z.string().min(1)),
  assignedCapabilityId: z.string().min(1),
  status: z.enum(["pending", "blocked", "running", "completed", "failed", "cancelled"]),
  createdAt: z.string().datetime(),
});
export type TaskContract = z.infer<typeof TaskContractSchema>;

// 6. Execution
export const ExecutionAttemptSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  taskId: z.string().min(1),
  workerId: z.string().min(1),
  attemptNumber: z.number().int().positive(),
  status: z.enum(["started", "succeeded", "failed", "timed_out", "cancelled"]),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
  evidenceRef: z.string().nullable(),
});
export type ExecutionAttempt = z.infer<typeof ExecutionAttemptSchema>;

// 7. Agent (Section 24)
export const AgentManifestSchema = z.object({
  schemaVersion: z.literal(1),
  agentId: z.string().min(1),
  name: z.string().min(1),
  mission: z.string().min(1),
  responsibility: z.string().min(1),
  toolAllowlist: z.array(z.string().min(1)),
  maxAutonomyLevel: AutonomyLevelSchema,
  maxCostCentsPerRun: z.number().int().nonnegative(),
  maxTurns: z.number().int().positive().max(100),
});
export type AgentManifest = z.infer<typeof AgentManifestSchema>;

// 8. Tool (Section 20)
export const ToolDefinitionContractSchema = z.object({
  schemaVersion: z.literal(1),
  toolId: z.string().min(1),
  description: z.string().min(1),
  requiredRole: ToolRequiredRoleSchema,
  estimatedMaxCostCents: z.number().int().nonnegative(),
  timeoutMs: z.number().int().positive().max(300000),
  requiresApproval: z.boolean(),
  idempotent: z.boolean(),
});
export type ToolDefinitionContract = z.infer<typeof ToolDefinitionContractSchema>;

// 9. Capability
export const CapabilityContractSchema = z.object({
  schemaVersion: z.literal(1),
  capabilityId: z.string().min(1),
  ownerComponent: z.enum([
    "APEX_OMNI",
    "TRINITY",
    "NEXUS",
    "HERMES",
    "SENTINEL",
    "FINANCE",
    "SUPABASE",
    "GHL",
    "PAYMENT_PROCESSOR",
    "N8N",
    "TRI",
  ]),
  verificationState: z.enum([
    "implemented",
    "tested",
    "integrated",
    "sandbox_verified",
    "live_verified",
    "blocked_external",
  ]),
});
export type CapabilityContract = z.infer<typeof CapabilityContractSchema>;

// 10. Memory (Section 23)
export const MemoryRecordSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  category: z.enum([
    "executive",
    "personal",
    "business",
    "project",
    "episodic",
    "semantic",
    "procedural",
    "creative",
    "technical",
    "commercial",
    "financial",
  ]),
  epistemicType: z.enum(["verified_fact", "hypothesis", "decision"]),
  provenance: z.string().min(1),
  confidence: z.number().min(0).max(1),
  sensitivity: z.enum(["public", "internal", "confidential", "owner_private"]),
  content: z.string().min(1),
  createdAt: z.string().datetime(),
});
export type MemoryRecord = z.infer<typeof MemoryRecordSchema>;

// 11. Asset
export const AssetContractSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  projectId: z.string().min(1),
  mediaType: z.enum(["image", "video", "audio", "document", "model_3d", "package"]),
  storagePath: z.string().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  version: z.number().int().positive(),
  createdAt: z.string().datetime(),
});
export type AssetContract = z.infer<typeof AssetContractSchema>;

// 13. Approval
export const ApprovalContractSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  actionType: z.string().min(1),
  requestedBy: z.string().min(1),
  status: z.enum(["pending", "approved", "rejected", "expired"]),
  decidedBy: z.string().nullable(),
  decidedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type ApprovalContract = z.infer<typeof ApprovalContractSchema>;

// 15. Transaction (Section 17 — fixed-precision integer cents)
export const FinancialTransactionSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  projectId: z.string().nullable(),
  category: z.enum([
    "gross_sale",
    "collected_revenue",
    "settled_cash",
    "refund",
    "chargeback",
    "payment_fee",
    "fulfillment_cost",
    "provider_cost",
    "infrastructure_cost",
    "operating_expense",
    "tax_provision",
  ]),
  amountCents: z.number().int(),
  currency: z.literal("USD"),
  externalRef: z.string().min(1),
  verified: z.boolean(),
  occurredAt: z.string().datetime(),
});
export type FinancialTransaction = z.infer<typeof FinancialTransactionSchema>;

// 16. Product
export const ProductContractSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  code: z.string().min(1),
  name: z.string().min(1),
  priceCents: z.number().int().nonnegative(),
  currency: z.literal("USD"),
  checkoutEnabled: z.boolean(),
  stripePriceId: z.string().nullable(),
});
export type ProductContract = z.infer<typeof ProductContractSchema>;

// 17. Order
export const OrderContractSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  productId: z.string().min(1),
  customerRef: z.string().min(1),
  amountCents: z.number().int().nonnegative(),
  status: z.enum(["pending_payment", "payment_verified", "fulfilled", "refunded", "disputed"]),
  externalPaymentId: z.string().nullable(),
  createdAt: z.string().datetime(),
});
export type OrderContract = z.infer<typeof OrderContractSchema>;

// 18. Entitlement
export const EntitlementContractSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  orderId: z.string().min(1),
  productId: z.string().min(1),
  customerRef: z.string().min(1),
  status: z.enum(["active", "revoked", "expired"]),
  grantedAt: z.string().datetime(),
});
export type EntitlementContract = z.infer<typeof EntitlementContractSchema>;

// 19. Notification
export const NotificationContractSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  priority: z.enum(["low", "normal", "high", "urgent"]),
  lockScreenTitle: z.string().min(1).max(80),
  deepLink: z.string().min(1),
  deduplicationKey: z.string().min(1),
  createdAt: z.string().datetime(),
});
export type NotificationContract = z.infer<typeof NotificationContractSchema>;

// 20. Provider Job
export const ProviderJobContractSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  provider: z.enum(["neokens", "apify", "ltx", "fal", "elevenlabs", "ghl", "n8n", "firebase"]),
  externalJobId: z.string().nullable(),
  reservationId: z.string().nullable(),
  status: z.enum(["queued", "submitted", "running", "succeeded", "failed", "uncertain", "cancelled"]),
  actualCostCents: z.number().int().nonnegative().nullable(),
  createdAt: z.string().datetime(),
});
export type ProviderJobContract = z.infer<typeof ProviderJobContractSchema>;

// 21. Quality Inspection (Sections 55–56)
export const QualityInspectionContractSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  targetType: z.enum(["software", "creative_asset", "digital_product", "mission_output", "art_3d"]),
  targetId: z.string().min(1),
  inspector: z.literal("SENTINEL"),
  passed: z.boolean(),
  criticalDefects: z.array(z.string().min(1)),
  evidenceSummary: z.string().min(1),
  inspectedAt: z.string().datetime(),
});
export type QualityInspectionContract = z.infer<typeof QualityInspectionContractSchema>;

// Section 84: Emergency Controls
export const EmergencyControlScopeSchema = z.enum([
  "global_paid_execution",
  "global_external_comms",
  "global_autonomous_missions",
  "workspace",
  "project",
  "agent",
  "provider",
]);
export type EmergencyControlScope = z.infer<typeof EmergencyControlScopeSchema>;

export const EmergencyControlRecordSchema = z.object({
  scopeType: EmergencyControlScopeSchema,
  scopeId: z.string().min(1),
  halted: z.boolean(),
  reason: z.string().min(1),
  updatedBy: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type EmergencyControlRecord = z.infer<typeof EmergencyControlRecordSchema>;
