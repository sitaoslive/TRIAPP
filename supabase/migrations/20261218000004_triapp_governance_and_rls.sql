-- TRINITY REBIRTH — Migration 000004: Governance Tables, Audit Trail, Approvals, Model Usage, Triggers & Full Workspace RLS
-- Isolated inside `triapp` schema on Trinityai (zero impact on `public.*`).

CREATE TABLE IF NOT EXISTS triapp.audit_logs (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  actor_id text NOT NULL,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('allowed', 'denied', 'failed')),
  metadata_json text NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_audit_logs_workspace_created
  ON triapp.audit_logs (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS triapp.tool_invocations (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  actor_id text NOT NULL,
  tool_name text NOT NULL,
  risk_level text NOT NULL CHECK (risk_level IN ('read_only', 'write_internal', 'external_side_effect', 'financial')),
  status text NOT NULL CHECK (status IN ('succeeded', 'blocked', 'failed')),
  reservation_id text REFERENCES triapp.budget_reservations(id) ON DELETE RESTRICT,
  input_hash text NOT NULL,
  output_json text,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_tool_invocations_workspace_created
  ON triapp.tool_invocations (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_triapp_tool_invocations_reservation_id
  ON triapp.tool_invocations (reservation_id)
  WHERE reservation_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS triapp.approval_requests (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  requested_by text NOT NULL,
  action_type text NOT NULL,
  target_id text NOT NULL,
  summary text NOT NULL,
  estimated_cost_cents bigint NOT NULL DEFAULT 0 CHECK (estimated_cost_cents >= 0),
  status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  decided_by text,
  decision_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_triapp_approval_requests_workspace_status
  ON triapp.approval_requests (workspace_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS triapp.model_usage_logs (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  mission_id text REFERENCES triapp.missions(id) ON DELETE SET NULL,
  provider text NOT NULL,
  model_id text NOT NULL,
  reservation_id text REFERENCES triapp.budget_reservations(id) ON DELETE RESTRICT,
  input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cost_cents bigint NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  status text NOT NULL CHECK (status IN ('succeeded', 'blocked', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_model_usage_logs_workspace_created
  ON triapp.model_usage_logs (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_triapp_model_usage_logs_mission_id
  ON triapp.model_usage_logs (mission_id)
  WHERE mission_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_triapp_model_usage_logs_reservation_id
  ON triapp.model_usage_logs (reservation_id)
  WHERE reservation_id IS NOT NULL;

CREATE OR REPLACE FUNCTION triapp.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'budget_policies',
    'budget_reservations',
    'event_outbox',
    'nexus_jobs',
    'emergency_controls',
    'projects',
    'missions',
    'orders',
    'entitlements'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_set_updated_at ON triapp.%I', tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON triapp.%I FOR EACH ROW EXECUTE FUNCTION triapp.set_updated_at()',
      tbl
    );
  END LOOP;
END $$;

ALTER TABLE triapp.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.tool_invocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.approval_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.model_usage_logs ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'budget_policies',
    'budget_reservations',
    'event_outbox',
    'nexus_jobs',
    'worker_heartbeats',
    'hermes_suppressions',
    'hermes_dispatches',
    'projects',
    'missions',
    'quality_inspections',
    'products',
    'orders',
    'entitlements',
    'financial_transactions',
    'audit_logs',
    'tool_invocations',
    'approval_requests',
    'model_usage_logs'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON triapp.%I', tbl || '_member_select', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON triapp.%I FOR SELECT TO authenticated USING (
         EXISTS (
           SELECT 1
           FROM triapp.workspace_memberships wm
           WHERE wm.workspace_id = %I.workspace_id
             AND wm.user_id = (select auth.uid())::text
         )
       )',
      tbl || '_member_select',
      tbl,
      tbl
    );
  END LOOP;
END $$;

DROP POLICY IF EXISTS memory_records_member_select ON triapp.memory_records;
CREATE POLICY memory_records_member_select
  ON triapp.memory_records
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM triapp.workspace_memberships wm
      WHERE wm.workspace_id = memory_records.workspace_id
        AND wm.user_id = (select auth.uid())::text
        AND (
          memory_records.sensitivity <> 'owner_private'
          OR wm.role = 'owner'
        )
    )
  );

DROP POLICY IF EXISTS emergency_controls_auth_select ON triapp.emergency_controls;
CREATE POLICY emergency_controls_auth_select
  ON triapp.emergency_controls
  FOR SELECT
  TO authenticated
  USING (
    scope_type IN ('global_paid_execution', 'global_external_comms', 'global_autonomous_missions')
    OR (
      scope_type = 'workspace'
      AND EXISTS (
        SELECT 1
        FROM triapp.workspace_memberships wm
        WHERE wm.workspace_id = emergency_controls.scope_id
          AND wm.user_id = (select auth.uid())::text
      )
    )
  );

GRANT ALL ON ALL TABLES IN SCHEMA triapp TO service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA triapp TO authenticated;
