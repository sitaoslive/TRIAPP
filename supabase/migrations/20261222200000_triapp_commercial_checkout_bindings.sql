-- expand-contract: expand
-- rollback: Disable commerce_checkout; revert API, retain session evidence for reconciliation.
CREATE TABLE IF NOT EXISTS triapp.commercial_checkout_bindings (
  order_id text PRIMARY KEY REFERENCES triapp.orders(id) ON DELETE RESTRICT,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  customer_id text NOT NULL REFERENCES triapp.customer_profiles(id) ON DELETE RESTRICT,
  approval_id text NOT NULL UNIQUE REFERENCES triapp.approval_requests(id) ON DELETE RESTRICT,
  request_sha256 text NOT NULL,
  ghl_contact_id text NOT NULL,
  ghl_opportunity_id text NOT NULL,
  stripe_session_id text UNIQUE,
  checkout_url text,
  status text NOT NULL CHECK (status IN ('claimed','session_created','reconciliation_required')),
  created_at text NOT NULL,
  updated_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_triapp_commercial_checkout_bindings_workspace ON triapp.commercial_checkout_bindings(workspace_id);
ALTER TABLE triapp.commercial_checkout_bindings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS commercial_checkout_owner_read ON triapp.commercial_checkout_bindings;
CREATE POLICY commercial_checkout_owner_read ON triapp.commercial_checkout_bindings FOR SELECT TO authenticated
  USING (triapp.is_workspace_member(workspace_id,true));
REVOKE ALL ON triapp.commercial_checkout_bindings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON triapp.commercial_checkout_bindings TO authenticated;
GRANT SELECT, INSERT, UPDATE ON triapp.commercial_checkout_bindings TO service_role, triapp_api;
-- Prevent direct client order/entitlement changes from forging lifecycle evidence.
CREATE OR REPLACE FUNCTION triapp.order_has_commercial_checkout(p_workspace_id text,p_order_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT triapp.is_workspace_member(p_workspace_id) AND EXISTS (
  SELECT 1 FROM triapp.commercial_checkout_bindings b WHERE b.workspace_id=p_workspace_id AND b.order_id=p_order_id)
$$;
REVOKE ALL ON FUNCTION triapp.order_has_commercial_checkout(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION triapp.order_has_commercial_checkout(text,text) TO authenticated;
DROP POLICY IF EXISTS commercial_bound_order_update ON triapp.orders;
CREATE POLICY commercial_bound_order_update ON triapp.orders AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (NOT triapp.order_has_commercial_checkout(workspace_id,id))
 WITH CHECK (NOT triapp.order_has_commercial_checkout(workspace_id,id));
DROP POLICY IF EXISTS commercial_bound_entitlement_insert ON triapp.entitlements;
CREATE POLICY commercial_bound_entitlement_insert ON triapp.entitlements AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (NOT triapp.order_has_commercial_checkout(workspace_id,order_id));
DROP POLICY IF EXISTS commercial_bound_entitlement_update ON triapp.entitlements;
CREATE POLICY commercial_bound_entitlement_update ON triapp.entitlements AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (NOT triapp.order_has_commercial_checkout(workspace_id,order_id))
 WITH CHECK (NOT triapp.order_has_commercial_checkout(workspace_id,order_id));
