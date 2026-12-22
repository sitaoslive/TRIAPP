import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { ConflictError, ValidationError } from "../../errors/app-error.js";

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
  { capability: "contacts.upsert", support: "supported_api", sourceOfTruth: "ghl", notes: "GhlAdapter.upsertContact (idempotent, deduped); fail-closed without GHL_API_KEY/GHL_LOCATION_ID" },
  { capability: "contacts.get_search", support: "read_only", sourceOfTruth: "ghl", notes: "GhlAdapter.getContact/searchContacts" },
  { capability: "opportunities.manage", support: "supported_api", sourceOfTruth: "ghl", notes: "GhlAdapter.createOpportunity/getOpportunity/updateOpportunity" },
  { capability: "pipelines.list", support: "read_only", sourceOfTruth: "ghl", notes: "GhlAdapter.listPipelines; discover stages before creating records" },
  { capability: "workflows.list_enroll", support: "supported_api", sourceOfTruth: "ghl", notes: "GhlAdapter.listWorkflows/addContactToWorkflow; enrollment approval-gated" },
  { capability: "social_planner.accounts_list", support: "read_only", sourceOfTruth: "ghl", notes: "GhlAdapter.listSocialAccounts/listSocialPosts (read-after-write verification)" },
  { capability: "social_planner.schedule_post", support: "supported_api", sourceOfTruth: "ghl", notes: "GhlAdapter.scheduleSocialPost; owner-approval gated, idempotent" },
  { capability: "conversations.send_message", support: "manual_configuration_required", sourceOfTruth: "ghl", notes: "NOT implemented in adapter; no send path exists, do not claim it" },
  { capability: "webhooks.contact_and_opportunity", support: "webhook_event", sourceOfTruth: "ghl", notes: "WebhookGateway Ed25519 signature, trusted binding, durable receipt and outbox; loop-guarded via origin=triapp_sync" },
  { capability: "funnels.visual_layout", support: "manual_configuration_required", sourceOfTruth: "ghl", notes: "Managed inside GHL UI; never assume undocumented API" },
  { capability: "payments.verified_settlement", support: "webhook_event", sourceOfTruth: "payment_processor", notes: "Stripe signed webhooks remain authoritative for settlement" },
];

export interface GhlSyncRecord {
  id: string;
  workspaceId: string;
  locationId: string;
  entityType: "contact" | "opportunity" | "social_post" | "product" | "order";
  internalEntityId: string;
  externalEntityId: string;
  lastKnownVersion: number;
  lastSyncedAt: string;
  lastVerifiedAt: string | null;
  syncStatus: "synced" | "pending_verification" | "conflict" | "failed";
  sourceOfTruth: "ghl" | "triapp" | "payment_processor";
  conflictState: string | null;
  payloadChecksum: string;
}

/**
 * Durable PostgreSQL / SQLite backed GHL External Synchronization Registry.
 * Persists every mapping to `integration_sync_mappings` with SHA-256 payload checksum,
 * version conflict detection, read-after-write verification, and webhook echo-loop guard.
 */
export class GhlSyncRegistryService {
  private readonly db: DatabaseClient;

  public constructor(db: DatabaseClient) {
    this.db = db;
  }

  public getCapabilityMatrix(): readonly GhlCapabilityEntry[] {
    return GHL_CAPABILITY_MATRIX;
  }

  public async recordSyncMapping(params: {
    workspaceId: string;
    locationId: string;
    entityType: GhlSyncRecord["entityType"];
    internalEntityId: string;
    externalEntityId: string;
    sourceOfTruth: GhlSyncRecord["sourceOfTruth"];
    verifiedReadAfterWrite: boolean;
    incomingVersion?: number;
    now?: Date;
  }): Promise<GhlSyncRecord> {
    if (!params.workspaceId.trim() || !params.locationId.trim() || !params.internalEntityId.trim() || !params.externalEntityId.trim()) {
      throw new ValidationError("workspaceId, locationId, internalEntityId, and externalEntityId are required");
    }

    const nowIso = (params.now ?? new Date()).toISOString();
    const existing = (await this.listWorkspaceSyncRecords(params.workspaceId)).find(row =>
      row.entityType === params.entityType && row.internalEntityId === params.internalEntityId.trim());
    const currentVersion = existing?.lastKnownVersion ?? 0;
    const incomingVersion = params.incomingVersion ?? currentVersion + 1;
    if (!Number.isSafeInteger(incomingVersion) || incomingVersion < 1) throw new ValidationError("Invalid incoming version");
    if (existing && incomingVersion <= currentVersion) {
      // Report the conflict without replacing the last known binding/evidence.
      return { ...existing, syncStatus: "conflict",
        conflictState: `stale_version_conflict(incoming=${incomingVersion} <= current=${currentVersion})` };
    }
    if (existing && (existing.locationId !== params.locationId.trim() ||
      existing.externalEntityId !== params.externalEntityId.trim() || existing.sourceOfTruth !== params.sourceOfTruth)) {
      throw new ConflictError("Existing external binding cannot be reassigned; explicit reconciliation required");
    }
    const duplicate = await this.db.query(
      `SELECT id FROM integration_sync_mappings WHERE external_provider='ghl'
         AND external_account_id=$1 AND external_entity_type=$2 AND external_entity_id=$3
         AND (workspace_id<>$4 OR internal_entity_id<>$5)`,
      [params.locationId.trim(),params.entityType,params.externalEntityId.trim(),params.workspaceId,params.internalEntityId.trim()],
    );
    if (duplicate.rowCount > 0) throw new ConflictError("External record is already bound to another internal record");
    const conflictState = null;
    const syncStatus: GhlSyncRecord["syncStatus"] = params.verifiedReadAfterWrite ? "synced" : "pending_verification";
    const nextVersion = incomingVersion;
    const payloadChecksum = createHash("sha256")
      .update(`${params.workspaceId}:${params.locationId}:${params.entityType}:${params.internalEntityId}:${params.externalEntityId}:${nextVersion}`)
      .digest("hex");
    const lastVerifiedAt = params.verifiedReadAfterWrite ? nowIso : (existing?.lastVerifiedAt ?? null);
    const id = existing?.id ?? randomUUID();

    const written = await this.db.query(
      `INSERT INTO integration_sync_mappings
        (id, workspace_id, external_provider, external_account_id, external_entity_type,
         internal_entity_id, external_entity_id, source_of_truth, last_known_version,
         sync_status, conflict_state, payload_checksum, last_synced_at, last_verified_at)
       VALUES ($1, $2, 'ghl', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (workspace_id, external_provider, external_entity_type, internal_entity_id) DO UPDATE SET
         external_account_id = EXCLUDED.external_account_id,
         external_entity_id = EXCLUDED.external_entity_id,
         source_of_truth = EXCLUDED.source_of_truth,
         last_known_version = EXCLUDED.last_known_version,
         sync_status = EXCLUDED.sync_status,
         conflict_state = EXCLUDED.conflict_state,
         payload_checksum = EXCLUDED.payload_checksum,
         last_synced_at = EXCLUDED.last_synced_at,
         last_verified_at = EXCLUDED.last_verified_at
       WHERE integration_sync_mappings.last_known_version < EXCLUDED.last_known_version
         AND integration_sync_mappings.external_account_id = EXCLUDED.external_account_id
         AND integration_sync_mappings.external_entity_id = EXCLUDED.external_entity_id
         AND integration_sync_mappings.source_of_truth = EXCLUDED.source_of_truth`,
      [
        id,
        params.workspaceId,
        params.locationId.trim(),
        params.entityType,
        params.internalEntityId.trim(),
        params.externalEntityId.trim(),
        params.sourceOfTruth,
        nextVersion,
        syncStatus,
        conflictState,
        payloadChecksum,
        nowIso,
        lastVerifiedAt,
      ],
    );

    if (written.rowCount !== 1) throw new ConflictError("Mapping changed concurrently; reconcile current state");
    return {
      id,
      workspaceId: params.workspaceId,
      locationId: params.locationId.trim(),
      entityType: params.entityType,
      internalEntityId: params.internalEntityId.trim(),
      externalEntityId: params.externalEntityId.trim(),
      lastKnownVersion: nextVersion,
      lastSyncedAt: nowIso,
      lastVerifiedAt,
      syncStatus,
      sourceOfTruth: params.sourceOfTruth,
      conflictState,
      payloadChecksum,
    };
  }

  public async isLoopbackWebhookEvent(eventMetadata: {
    origin?: string;
    workspaceId: string;
    entityType: GhlSyncRecord["entityType"];
    internalEntityId?: string;
    version?: number;
  }): Promise<{ isLoop: boolean; reason: string | null }> {
    if (eventMetadata.origin === "triapp_sync") {
      return { isLoop: true, reason: "origin_is_triapp_sync_echo" };
    }
    if (eventMetadata.internalEntityId && eventMetadata.version !== undefined) {
      const existing = await this.db.query<{ last_known_version: number | string; sync_status: string }>(
        `SELECT last_known_version, sync_status FROM integration_sync_mappings
         WHERE workspace_id = $1 AND external_provider = 'ghl' AND external_entity_type = $2 AND internal_entity_id = $3`,
        [eventMetadata.workspaceId, eventMetadata.entityType, eventMetadata.internalEntityId],
      );
      const row = existing.rows[0];
      if (row && Number(row.last_known_version) === eventMetadata.version && row.sync_status === "synced") {
        return { isLoop: true, reason: "duplicate_synced_version_echo" };
      }
    }
    return { isLoop: false, reason: null };
  }

  public async listWorkspaceSyncRecords(workspaceId: string): Promise<GhlSyncRecord[]> {
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      external_account_id: string;
      external_entity_type: GhlSyncRecord["entityType"];
      internal_entity_id: string;
      external_entity_id: string;
      source_of_truth: GhlSyncRecord["sourceOfTruth"];
      last_known_version: number | string;
      sync_status: GhlSyncRecord["syncStatus"];
      conflict_state: string | null;
      payload_checksum: string;
      last_synced_at: string;
      last_verified_at: string | null;
    }>(
      `SELECT id, workspace_id, external_account_id, external_entity_type, internal_entity_id,
              external_entity_id, source_of_truth, last_known_version, sync_status,
              conflict_state, payload_checksum, last_synced_at, last_verified_at
       FROM integration_sync_mappings
       WHERE workspace_id = $1 AND external_provider = 'ghl'
       ORDER BY last_synced_at DESC`,
      [workspaceId],
    );
    return res.rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      locationId: r.external_account_id,
      entityType: r.external_entity_type,
      internalEntityId: r.internal_entity_id,
      externalEntityId: r.external_entity_id,
      lastKnownVersion: Number(r.last_known_version),
      lastSyncedAt: r.last_synced_at,
      lastVerifiedAt: r.last_verified_at,
      syncStatus: r.sync_status,
      sourceOfTruth: r.source_of_truth,
      conflictState: r.conflict_state,
      payloadChecksum: r.payload_checksum,
    }));
  }

  /**
   * Part II Section 15: GHL & Trinity Native Workflow Conflict, Duplicate-Trigger & Loop Graph Analyzer.
   * Detects duplicate triggers on the same event, competing outbound messaging collisions,
   * and circular workflow dependency cycles before activation.
   */
  public analyzeWorkflowGraph(
    workflows: ReadonlyArray<{
      id: string;
      name: string;
      source: "ghl" | "trinity_native";
      triggerEvent: string;
      outboundChannels: string[];
      nextWorkflowIds: string[];
    }>,
  ): {
    safeToActivate: boolean;
    totalWorkflowsAnalyzed: number;
    duplicateTriggers: Array<{ triggerEvent: string; workflowIds: string[]; crossSystemConflict: boolean }>;
    messagingCollisions: Array<{ triggerEvent: string; channel: string; workflowIds: string[] }>;
    circularLoops: string[][];
  } {
    const byTrigger = new Map<string, Array<{ id: string; source: "ghl" | "trinity_native"; outboundChannels: string[] }>>();
    const adjacency = new Map<string, string[]>();

    for (const wf of workflows) {
      const normalizedTrigger = wf.triggerEvent.trim().toLowerCase();
      const group = byTrigger.get(normalizedTrigger) ?? [];
      group.push({ id: wf.id, source: wf.source, outboundChannels: wf.outboundChannels });
      byTrigger.set(normalizedTrigger, group);
      adjacency.set(wf.id, wf.nextWorkflowIds);
    }

    const duplicateTriggers: Array<{ triggerEvent: string; workflowIds: string[]; crossSystemConflict: boolean }> = [];
    const messagingCollisions: Array<{ triggerEvent: string; channel: string; workflowIds: string[] }> = [];

    for (const [triggerEvent, group] of byTrigger.entries()) {
      if (group.length > 1) {
        const sources = new Set(group.map((g) => g.source));
        duplicateTriggers.push({
          triggerEvent,
          workflowIds: group.map((g) => g.id),
          crossSystemConflict: sources.size > 1,
        });

        const byChannel = new Map<string, string[]>();
        for (const wf of group) {
          for (const ch of wf.outboundChannels) {
            const normCh = ch.trim().toLowerCase();
            if (!normCh) continue;
            const list = byChannel.get(normCh) ?? [];
            list.push(wf.id);
            byChannel.set(normCh, list);
          }
        }
        for (const [channel, wfIds] of byChannel.entries()) {
          if (wfIds.length > 1) {
            messagingCollisions.push({ triggerEvent, channel, workflowIds: wfIds });
          }
        }
      }
    }

    // DFS cycle detection across nextWorkflowIds
    const visited = new Set<string>();
    const onStack = new Set<string>();
    const stack: string[] = [];
    const circularLoops: string[][] = [];
    const seenCycleKeys = new Set<string>();

    const dfs = (nodeId: string): void => {
      visited.add(nodeId);
      onStack.add(nodeId);
      stack.push(nodeId);

      for (const nextId of adjacency.get(nodeId) ?? []) {
        if (!adjacency.has(nextId)) continue;
        if (!visited.has(nextId)) {
          dfs(nextId);
        } else if (onStack.has(nextId)) {
          const cycleStart = stack.indexOf(nextId);
          const cycle = [...stack.slice(cycleStart), nextId];
          const key = [...cycle.slice(0, -1)].sort().join("->");
          if (!seenCycleKeys.has(key)) {
            seenCycleKeys.add(key);
            circularLoops.push(cycle);
          }
        }
      }

      stack.pop();
      onStack.delete(nodeId);
    };

    for (const wf of workflows) {
      if (!visited.has(wf.id)) {
        dfs(wf.id);
      }
    }

    const safeToActivate =
      duplicateTriggers.length === 0 &&
      messagingCollisions.length === 0 &&
      circularLoops.length === 0;

    return {
      safeToActivate,
      totalWorkflowsAnalyzed: workflows.length,
      duplicateTriggers,
      messagingCollisions,
      circularLoops,
    };
  }
}
