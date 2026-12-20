
CREATE TABLE IF NOT EXISTS triapp.product_factory_plans (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  product_code TEXT NOT NULL,
  digest TEXT NOT NULL,
  plan_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'provisioning', 'catalog_verified', 'blocked_uncertain')),
  ghl_product_id TEXT,
  ghl_price_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, product_code)
);

ALTER TABLE triapp.product_factory_plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY product_factory_plans_member_select ON triapp.product_factory_plans
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM triapp.workspace_memberships wm
      WHERE wm.workspace_id = product_factory_plans.workspace_id
      AND wm.user_id = (SELECT auth.uid())::text)
  );
REVOKE ALL ON TABLE triapp.product_factory_plans FROM anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE triapp.product_factory_plans FROM authenticated;
