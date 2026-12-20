import { ConflictError, ValidationError } from "../../errors/app-error.js";
import type { DatabaseClient } from "../../db/types.js";
import type { GhlRestV2Adapter } from "./external-adapters.js";
import type { GhlSyncRegistryService } from "./ghl-sync-registry.js";

/** Trusted operator/NEXUS server-side entry point; never accepts an HTTP caller's verification claim. */
export class GhlReconciliationService {
  public constructor(private readonly db: DatabaseClient, private readonly adapter: GhlRestV2Adapter, private readonly registry: GhlSyncRegistryService) {}
  public async reconcile(input: {workspaceId: string; locationId: string; entityType: "contact" | "opportunity"; internalEntityId: string; externalEntityId: string}) {
    if (!input.workspaceId.trim() || !input.internalEntityId.trim() || !input.externalEntityId.trim() || input.locationId !== this.adapter.getConfiguredLocationId()) throw new ValidationError("Trusted reconciliation binding is invalid");
    this.adapter.assertWorkspaceBinding(input.workspaceId, input.locationId);
    const workspace = await this.db.query("SELECT id FROM workspaces WHERE id = $1", [input.workspaceId]);
    if (workspace.rowCount !== 1) throw new ValidationError("Trusted reconciliation workspace does not exist");
    const current = (await this.registry.listWorkspaceSyncRecords(input.workspaceId)).find(row => row.entityType === input.entityType && row.internalEntityId === input.internalEntityId);
    if (current && (current.externalEntityId !== input.externalEntityId || current.locationId !== input.locationId)) throw new ConflictError("Trusted reconciliation conflicts with existing mapping");
    const duplicates = await this.db.query("SELECT id FROM integration_sync_mappings WHERE external_provider = 'ghl' AND external_account_id = $1 AND external_entity_type = $2 AND external_entity_id = $3 AND (workspace_id <> $4 OR internal_entity_id <> $5) AND last_verified_at IS NOT NULL", [input.locationId,input.entityType,input.externalEntityId,input.workspaceId,input.internalEntityId]);
    if (duplicates.rowCount) throw new ConflictError("Remote entity already has another verified binding");
    const provider = await this.adapter.readMappedCrmEntity(input.entityType,input.externalEntityId);
    // If webhook invalidated the record during provider read, do not mark the stale observation current.
    const after = (await this.registry.listWorkspaceSyncRecords(input.workspaceId)).find(row => row.entityType === input.entityType && row.internalEntityId === input.internalEntityId);
    if (after?.lastKnownVersion !== current?.lastKnownVersion) throw new ConflictError("Mapping changed during reconciliation; retry from current version");
    const version = (current?.lastKnownVersion ?? 0) + 1;
    const record = await this.registry.recordSyncMapping({...input,sourceOfTruth:"ghl",verifiedReadAfterWrite:true,incomingVersion:version});
    if (record.syncStatus !== "synced" || record.lastKnownVersion !== version) throw new ConflictError("CRM reconciliation lost version race");
    // Never grant consent from readback; provider DND only suppresses the exact mapped customer.
    if (provider.dnd) await this.db.query("UPDATE customer_profiles SET consent_status = 'opted_out', updated_at = $1 WHERE workspace_id = $2 AND external_ghl_contact_id = $3 AND id = $4", [new Date().toISOString(),input.workspaceId,input.externalEntityId,input.internalEntityId]);
    return {record, dndObserved: provider.dnd, paymentAuthorized:false};
  }
}
