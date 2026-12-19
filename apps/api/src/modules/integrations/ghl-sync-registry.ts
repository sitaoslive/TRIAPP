import { ValidationError } from "../../errors/app-error.js";

export type GhlCapabilitySupport =
  | "supported_api"
  | "read_only"
  | "webhook_event"
  | "manual_configuration_required";

export interface GhlCapabilityEntry {
  capability: string;
  support: GhlCapabilitySupport;
  sourceOfTruth: "ghl" | "payment_processor" | "triapp";
  notes: string;
}

export const GHL_CAPABILITY_MATRIX: readonly GhlCapabilityEntry[] = [
  { capability: "contacts.upsert", support: "supported_api", sourceOfTruth: "ghl", notes: "GHL REST v2 /contacts/upsert" },
  { capability: "opportunities.manage", support: "supported_api", sourceOfTruth: "ghl", notes: "GHL REST v2 /opportunities/" },
  { capability: "pipelines.list", support: "read_only", sourceOfTruth: "ghl", notes: "Discover existing stages before creating records" },
  { capability: "social_planner.schedule_post", support: "supported_api", sourceOfTruth: "ghl", notes: "Requires read-after-write verification before reporting published" },
  { capability: "conversations.send_message", support: "supported_api", sourceOfTruth: "ghl", notes: "Consent & suppression enforced by TRIAPP prior to send" },
  { capability: "webhooks.contact_and_opportunity", support: "webhook_event", sourceOfTruth: "ghl", notes: "Loop-guarded via origin=triapp_sync" },
  { capability: "funnels.visual_layout", support: "manual_configuration_required", sourceOfTruth: "ghl", notes: "Managed inside GHL UI; never assume undocumented API" },
  { capability: "payments.verified_settlement", support: "webhook_event", sourceOfTruth: "payment_processor", notes: "Stripe signed webhooks remain authoritative for settlement" },
];

export interface GhlSyncRecord {
  workspaceId: string;
  locationId: string;
  entityType: "contact" | "opportunity" | "social_post" | "product" | "order";
  internalEntityId: string;
  externalEntityId: string;
  lastKnownVersion: number;
  lastSyncedAt: string;
  syncStatus: "synced" | "pending_verification" | "conflict" | "failed";
  sourceOfTruth: "ghl" | "triapp" | "payment_processor";
  conflictState: string | null;
}

/**
 * Part 18 Sections 19–21: Canonical GHL External Synchronization Registry.
 * Prevents webhook echo loops, tracks conflict state, and requires read-after-write
 * verification before reporting external operations as synced/published.
 */
export class GhlSyncRegistryService {
  private readonly records = new Map<string, GhlSyncRecord>();

  private key(workspaceId: string, entityType: string, internalEntityId: string): string {
    return `${workspaceId}:${entityType}:${internalEntityId}`;
  }

  public getCapabilityMatrix(): readonly GhlCapabilityEntry[] {
    return GHL_CAPABILITY_MATRIX;
  }

  public recordSyncMapping(params: {
    workspaceId: string;
    locationId: string;
    entityType: GhlSyncRecord["entityType"];
    internalEntityId: string;
    externalEntityId: string;
    sourceOfTruth: GhlSyncRecord["sourceOfTruth"];
    verifiedReadAfterWrite: boolean;
    incomingVersion?: number;
    now?: Date;
  }): GhlSyncRecord {
    if (!params.workspaceId.trim() || !params.locationId.trim() || !params.internalEntityId.trim() || !params.externalEntityId.trim()) {
      throw new ValidationError("workspaceId, locationId, internalEntityId, and externalEntityId are required");
    }
    const k = this.key(params.workspaceId, params.entityType, params.internalEntityId);
    const existing = this.records.get(k);
    const incomingVersion = params.incomingVersion ?? (existing ? existing.lastKnownVersion + 1 : 1);

    let conflictState: string | null = null;
    let syncStatus: GhlSyncRecord["syncStatus"] = params.verifiedReadAfterWrite
      ? "synced"
      : "pending_verification";

    if (existing && incomingVersion < existing.lastKnownVersion) {
      conflictState = `stale_version_conflict(incoming=${incomingVersion} < current=${existing.lastKnownVersion})`;
      syncStatus = "conflict";
    }

    const record: GhlSyncRecord = {
      workspaceId: params.workspaceId,
      locationId: params.locationId.trim(),
      entityType: params.entityType,
      internalEntityId: params.internalEntityId.trim(),
      externalEntityId: params.externalEntityId.trim(),
      lastKnownVersion: Math.max(incomingVersion, existing?.lastKnownVersion ?? 1),
      lastSyncedAt: (params.now ?? new Date()).toISOString(),
      syncStatus,
      sourceOfTruth: params.sourceOfTruth,
      conflictState,
    };
    this.records.set(k, record);
    return record;
  }

  /**
   * Part 18 Section 21: Prevents infinite GHL webhook echo loops.
   */
  public isLoopbackWebhookEvent(eventMetadata: {
    origin?: string;
    correlationId?: string;
    workspaceId: string;
    entityType: GhlSyncRecord["entityType"];
    internalEntityId?: string;
    version?: number;
  }): { isLoop: boolean; reason: string | null } {
    if (eventMetadata.origin === "triapp_sync") {
      return { isLoop: true, reason: "origin_is_triapp_sync_echo" };
    }
    if (eventMetadata.internalEntityId && eventMetadata.version !== undefined) {
      const existing = this.records.get(
        this.key(eventMetadata.workspaceId, eventMetadata.entityType, eventMetadata.internalEntityId),
      );
      if (existing && existing.lastKnownVersion === eventMetadata.version && existing.syncStatus === "synced") {
        return { isLoop: true, reason: "duplicate_synced_version_echo" };
      }
    }
    return { isLoop: false, reason: null };
  }

  public listWorkspaceSyncRecords(workspaceId: string): GhlSyncRecord[] {
    return Array.from(this.records.values()).filter((r) => r.workspaceId === workspaceId);
  }
}
