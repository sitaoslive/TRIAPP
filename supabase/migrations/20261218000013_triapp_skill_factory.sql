-- TRINITY REBIRTH — Migration 000013: Universal Skill Factory & Business Process Operating System
-- Applied live to Trinityai (fboljvcgbtoijbfbojjs) inside isolated `triapp` schema.
-- Total `triapp` tables: 59 (59/59 RLS enabled).

CREATE TABLE IF NOT EXISTS triapp.business_procedures (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  title text NOT NULL,
  department text NOT NULL,
  source_type text NOT NULL CHECK (source_type IN ('teach_apex', 'sop_document', 'transcript', 'workflow_export')),
  raw_content_sha256 text NOT NULL,
  extracted_steps_json text NOT NULL,
  required_inputs_json text NOT NULL,
  expected_outputs_json text NOT NULL,
  restrictions_json text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.skill_packages (
  skill_id text NOT NULL,
  version text NOT NULL,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL,
  department text NOT NULL,
  slash_command text,
  skill_markdown text NOT NULL,
  manifest_json text NOT NULL,
  workflow_graph_json text NOT NULL,
  risk_level text NOT NULL CHECK (risk_level IN ('low', 'moderate', 'high', 'critical')),
  lifecycle_state text NOT NULL CHECK (lifecycle_state IN (
    'DISCOVERED', 'DRAFT', 'SPECIFIED', 'IMPLEMENTED', 'TESTING', 'REVIEW_REQUIRED',
    'CERTIFIED', 'ACTIVE', 'PAUSED', 'DEPRECATED', 'REJECTED', 'FAILED_CERTIFICATION', 'ARCHIVED', 'REVOKED'
  )),
  rollback_version text,
  provenance text NOT NULL,
  last_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (skill_id, version, workspace_id)
);

CREATE TABLE IF NOT EXISTS triapp.skill_evaluation_runs (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  skill_id text NOT NULL,
  skill_version text NOT NULL,
  cases_total integer NOT NULL CHECK (cases_total >= 0),
  cases_passed integer NOT NULL CHECK (cases_passed >= 0),
  sentinel_certified boolean NOT NULL DEFAULT false,
  estimated_cost_cents integer NOT NULL DEFAULT 0 CHECK (estimated_cost_cents >= 0),
  report_json text NOT NULL,
  executed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.automation_opportunities (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  process_name text NOT NULL,
  department text NOT NULL,
  executions_per_month integer NOT NULL CHECK (executions_per_month >= 0),
  manual_minutes_per_exec integer NOT NULL CHECK (manual_minutes_per_exec >= 0),
  review_minutes_per_exec integer NOT NULL CHECK (review_minutes_per_exec >= 0),
  hourly_labor_cents integer NOT NULL CHECK (hourly_labor_cents >= 0),
  monthly_ai_cost_cents integer NOT NULL CHECK (monthly_ai_cost_cents >= 0),
  estimated_monthly_minutes_saved integer NOT NULL CHECK (estimated_monthly_minutes_saved >= 0),
  estimated_monthly_labor_capacity_cents bigint NOT NULL,
  estimated_net_monthly_value_cents bigint NOT NULL,
  recommended_mode text NOT NULL CHECK (recommended_mode IN ('deterministic', 'hybrid_ai', 'manual_keep')),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE triapp.business_procedures ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.skill_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.skill_evaluation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.automation_opportunities ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.business_procedures;
CREATE POLICY triapp_authenticated_all ON triapp.business_procedures FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.skill_packages;
CREATE POLICY triapp_authenticated_all ON triapp.skill_packages FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.skill_evaluation_runs;
CREATE POLICY triapp_authenticated_all ON triapp.skill_evaluation_runs FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.automation_opportunities;
CREATE POLICY triapp_authenticated_all ON triapp.automation_opportunities FOR ALL TO authenticated USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.business_procedures TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.skill_packages TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.skill_evaluation_runs TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.automation_opportunities TO authenticated, service_role;
