-- expand-contract: expand
-- rollback: keep new tables when rolling back application code; removing them requires a later reviewed migration.
-- NEXUS reconciliation (PR #52 durable agent fabric + PR #54 durable GHL
-- checkout, reconciled 2026-12-22): mission agent steps/dependencies and
-- commercial checkout bindings. Entitlement only on verified payment;
-- bindings never grant access by themselves. Workspace-scoped RLS.
CREATE TABLE IF NOT EXISTS triapp.mission_agent_steps (
  job_id TEXT PRIMARY KEY REFERENCES triapp.nexus_jobs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  mission_id TEXT NOT NULL REFERENCES triapp.missions(id) ON DELETE CASCADE,
  step_key TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  plan_sha256 TEXT NOT NULL,
  spec_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (workspace_id, mission_id, step_key)
);
CREATE TABLE IF NOT EXISTS triapp.mission_agent_dependencies (
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES triapp.mission_agent_steps(job_id) ON DELETE CASCADE,
  prerequisite_job_id TEXT NOT NULL REFERENCES triapp.mission_agent_steps(job_id) ON DELETE CASCADE,
  PRIMARY KEY (job_id, prerequisite_job_id),
  CHECK (job_id <> prerequisite_job_id)
);
CREATE TABLE IF NOT EXISTS triapp.commercial_checkout_bindings (
  order_id TEXT PRIMARY KEY REFERENCES triapp.orders(id) ON DELETE RESTRICT,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES triapp.customer_profiles(id) ON DELETE RESTRICT,
  approval_id TEXT NOT NULL UNIQUE REFERENCES triapp.approval_requests(id) ON DELETE RESTRICT,
  request_sha256 TEXT NOT NULL,
  ghl_contact_id TEXT NOT NULL,
  ghl_opportunity_id TEXT NOT NULL,
  stripe_session_id TEXT UNIQUE,
  checkout_url TEXT,
  status TEXT NOT NULL CHECK (status IN ('claimed','session_created','reconciliation_required')),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_triapp_mission_agent_steps_mission ON triapp.mission_agent_steps (workspace_id, mission_id);
CREATE INDEX IF NOT EXISTS idx_triapp_mission_agent_dependencies_workspace ON triapp.mission_agent_dependencies (workspace_id, job_id);
CREATE INDEX IF NOT EXISTS idx_triapp_commercial_checkout_bindings_workspace ON triapp.commercial_checkout_bindings (workspace_id);

ALTER TABLE triapp.mission_agent_steps ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS triapp_mission_agent_steps_workspace_member ON triapp.mission_agent_steps;
CREATE POLICY triapp_mission_agent_steps_workspace_member ON triapp.mission_agent_steps
  FOR ALL TO authenticated
  USING (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text))
  WITH CHECK (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.mission_agent_steps TO authenticated, service_role;

ALTER TABLE triapp.mission_agent_dependencies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS triapp_mission_agent_dependencies_workspace_member ON triapp.mission_agent_dependencies;
CREATE POLICY triapp_mission_agent_dependencies_workspace_member ON triapp.mission_agent_dependencies
  FOR ALL TO authenticated
  USING (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text))
  WITH CHECK (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.mission_agent_dependencies TO authenticated, service_role;

ALTER TABLE triapp.commercial_checkout_bindings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS triapp_commercial_checkout_bindings_workspace_member ON triapp.commercial_checkout_bindings;
CREATE POLICY triapp_commercial_checkout_bindings_workspace_member ON triapp.commercial_checkout_bindings
  FOR ALL TO authenticated
  USING (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text))
  WITH CHECK (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.commercial_checkout_bindings TO authenticated, service_role;
