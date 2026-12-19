import { verify as cryptoVerify } from "node:crypto";
import { AuthorizationError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";

export type AuthoritativeOwner =
  | "supabase"
  | "ghl"
  | "payment_processor"
  | "social_platform"
  | "render"
  | "git_repository";

export interface SourceOfTruthEntry {
  entityType: string;
  authoritativeOwner: AuthoritativeOwner;
  authoritativeFields: readonly string[];
  localEnrichmentFields: readonly string[];
  notes: string;
}

/**
 * Part I Section 02 & 03: Formal Source of Truth Registry.
 * Every business entity and material field has exactly ONE authoritative owner.
 */
export const SOURCE_OF_TRUTH_REGISTRY: readonly SourceOfTruthEntry[] = [
  {
    entityType: "workspace_and_permissions",
    authoritativeOwner: "supabase",
    authoritativeFields: ["id", "slug", "memberships", "roles", "rls_policies"],
    localEnrichmentFields: [],
    notes: "Authoritative internal tenant isolation boundary",
  },
  {
    entityType: "mission_and_workflow_state",
    authoritativeOwner: "supabase",
    authoritativeFields: ["mission_id", "status", "leases", "checkpoints", "evidence"],
    localEnrichmentFields: [],
    notes: "NEXUS durable execution ledger",
  },
  {
    entityType: "financial_budget_reservations",
    authoritativeOwner: "supabase",
    authoritativeFields: ["daily_cap_cents", "prepaid_only", "reserved_cents", "settled_cents"],
    localEnrichmentFields: [],
    notes: "FINANCE atomic USD $5/day global ceiling enforcement",
  },
  {
    entityType: "crm_contact",
    authoritativeOwner: "ghl",
    authoritativeFields: ["external_contact_id", "email", "phone", "tags", "dnd_status"],
    localEnrichmentFields: ["qualification_score", "brand_diagnostic", "workspace_notes"],
    notes: "GHL owns native CRM record; TRIAPP enriches per-workspace without cross-project leaks",
  },
  {
    entityType: "crm_opportunity",
    authoritativeOwner: "ghl",
    authoritativeFields: ["external_opportunity_id", "pipeline_id", "stage_id", "monetary_value"],
    localEnrichmentFields: ["expected_value_score", "recommended_offer"],
    notes: "GHL owns native pipeline stage",
  },
  {
    entityType: "payment_settlement",
    authoritativeOwner: "payment_processor",
    authoritativeFields: ["payment_intent_id", "amount_captured", "processor_fee_cents", "refund_status", "dispute_status"],
    localEnrichmentFields: ["internal_order_id", "entitlement_status"],
    notes: "Payment processor (Stripe) is strictly authoritative for settlement and refunds",
  },
  {
    entityType: "social_publication_metrics",
    authoritativeOwner: "social_platform",
    authoritativeFields: ["platform_post_id", "views", "watch_time_seconds", "ctr", "platform_payout_cents"],
    localEnrichmentFields: ["campaign_attribution_id", "sentinel_score"],
    notes: "External social platform owns published state and native engagement",
  },
  {
    entityType: "runtime_infrastructure",
    authoritativeOwner: "render",
    authoritativeFields: ["service_id", "deploy_id", "instance_health", "compute_usage"],
    localEnrichmentFields: [],
    notes: "Render owns live cloud service state (zero n8n dependency)",
  },
  {
    entityType: "source_and_migrations",
    authoritativeOwner: "git_repository",
    authoritativeFields: ["commit_sha", "migrations", "render_blueprint", "skill_packages", "tests"],
    localEnrichmentFields: [],
    notes: "sitaoslive/TRIAPP is the canonical version-controlled source of truth",
  },
];

/**
 * Prevents overwriting an external system's authoritative fields from stale local enrichment.
 */
export function assertFieldOwnershipWrite(params: {
  entityType: string;
  writer: AuthoritativeOwner;
  fieldsToUpdate: string[];
}): { allowed: true; entry: SourceOfTruthEntry } {
  const entry = SOURCE_OF_TRUTH_REGISTRY.find((e) => e.entityType === params.entityType);
  if (!entry) {
    throw new ValidationError(`Unknown entityType "${params.entityType}" in Source of Truth Registry`);
  }
  if (params.writer === entry.authoritativeOwner) {
    return { allowed: true, entry };
  }
  const forbidden = params.fieldsToUpdate.filter((f) => entry.authoritativeFields.includes(f));
  if (forbidden.length > 0) {
    throw new AuthorizationError(
      `Ownership violation: "${params.writer}" cannot overwrite authoritative field(s) [${forbidden.join(", ")}] owned by "${entry.authoritativeOwner}" on "${params.entityType}"`,
      "AUTHORIZATION_DENIED",
    );
  }
  return { allowed: true, entry };
}

/**
 * Part VI Section 54: Cryptographic GHL Ed25519 raw-body webhook signature verification.
 */
export function verifyGhlEd25519WebhookSignature(params: {
  rawBody: string;
  signatureBase64: string;
  publicKeyPem: string;
}): boolean {
  if (!params.rawBody || !params.signatureBase64.trim() || !params.publicKeyPem.trim()) {
    return false;
  }
  try {
    return cryptoVerify(
      null,
      Buffer.from(params.rawBody, "utf8"),
      params.publicKeyPem,
      Buffer.from(params.signatureBase64.trim(), "base64"),
    );
  } catch {
    return false;
  }
}

export interface GhlProjectResourceMapping {
  projectId: string;
  ghlLocationId: string;
  approvedPipelineIds: readonly string[];
  approvedWorkflowIds: readonly string[];
  approvedCalendarIds: readonly string[];
  approvedProductIds: readonly string[];
  approvedSocialAccountIds: readonly string[];
}

/**
 * Section 41: GHL Project Resource Mapping Guard.
 * Prevents any agent from touching arbitrary GHL pipelines, workflows, calendars,
 * products, or social accounts outside the project's explicitly authorized mapping.
 */
export function assertGhlProjectResourceAuthorized(params: {
  mapping: GhlProjectResourceMapping;
  resourceType: "pipeline" | "workflow" | "calendar" | "product" | "social_account";
  resourceId: string;
}): { authorized: true; projectId: string; ghlLocationId: string } {
  const allowlistByType: Record<typeof params.resourceType, readonly string[]> = {
    pipeline: params.mapping.approvedPipelineIds,
    workflow: params.mapping.approvedWorkflowIds,
    calendar: params.mapping.approvedCalendarIds,
    product: params.mapping.approvedProductIds,
    social_account: params.mapping.approvedSocialAccountIds,
  };
  if (!allowlistByType[params.resourceType].includes(params.resourceId)) {
    throw new PolicyBlockedError(
      `GHL ${params.resourceType} "${params.resourceId}" is not authorized for project "${params.mapping.projectId}" (Section 41)`,
      "APPROVAL_REQUIRED",
      403,
    );
  }
  return {
    authorized: true,
    projectId: params.mapping.projectId,
    ghlLocationId: params.mapping.ghlLocationId,
  };
}
