import { PostgresDatabaseClient } from "../apps/api/src/db/postgres.js";
import { GhlRestV2Adapter } from "../apps/api/src/modules/integrations/external-adapters.js";
import { GhlSyncRegistryService } from "../apps/api/src/modules/integrations/ghl-sync-registry.js";
import { GhlReconciliationService } from "../apps/api/src/modules/integrations/ghl-reconciliation.js";

async function main() {
  const { GHL_API_KEY: apiKey, GHL_LOCATION_ID: locationId, GHL_EXPECTED_LOCATION_ID: expected, DATABASE_URL: url, GHL_RECONCILE_APPROVED: approved, GHL_RECONCILE_WORKSPACE_ID: workspaceId, GHL_WORKSPACE_ID: boundWorkspaceId, GHL_RECONCILE_ENTITY_TYPE: entityType, GHL_RECONCILE_INTERNAL_ID: internalEntityId, GHL_RECONCILE_EXTERNAL_ID: externalEntityId } = process.env;
  if (approved !== "1" || !apiKey || !locationId || !expected || expected !== locationId || !url || !workspaceId || workspaceId !== boundWorkspaceId || !internalEntityId || !externalEntityId || (entityType !== "contact" && entityType !== "opportunity")) throw new Error("Explicit trusted operator binding required");
  const db = new PostgresDatabaseClient({connectionString:url, schema: process.env.DATABASE_SCHEMA || "triapp"});
  try {
    const result = await new GhlReconciliationService(db,new GhlRestV2Adapter({apiKey,locationId,workspaceId:boundWorkspaceId}),new GhlSyncRegistryService(db)).reconcile({workspaceId,locationId,entityType,internalEntityId,externalEntityId});
    console.log(JSON.stringify({status:result.record.syncStatus, dndObserved:result.dndObserved, version:result.record.lastKnownVersion, paymentAuthorized:false}));
  } finally { await db.close(); }
}
main().catch(() => { console.error("GHL reconciliation failed closed; verify trusted binding, API permissions and database connectivity."); process.exitCode=1; });
