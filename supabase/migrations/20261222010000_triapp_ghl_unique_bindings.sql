-- expand-contract: expand
-- rollback: keep the unique index when rolling back application code; removing it requires a later reviewed migration.
-- Historical verification assertions cannot safely be restored; reconcile from provider evidence instead.
-- Refuse ambiguous bindings instead of selecting/deleting an arbitrary owner's data.
-- Existing duplicates must be resolved by an authorized operator before retrying.
CREATE UNIQUE INDEX IF NOT EXISTS idx_ghl_external_binding_unique ON triapp.integration_sync_mappings (external_account_id, external_entity_type, external_entity_id) WHERE external_provider = 'ghl';

-- Historical sync flags could be caller assertions. Require fresh reconciliation.
UPDATE triapp.integration_sync_mappings
SET sync_status = 'pending_verification', last_verified_at = NULL
WHERE external_provider = 'ghl' AND last_verified_at IS NOT NULL;
