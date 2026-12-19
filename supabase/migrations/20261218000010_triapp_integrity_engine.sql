-- TRINITY REBIRTH — Migration 000010: Part 06 Universal System Integrity Engine
-- Applied live to Trinityai (fboljvcgbtoijbfbojjs) inside isolated `triapp` schema.
-- Total `triapp` tables: 48 (48/48 RLS enabled).

CREATE TABLE IF NOT EXISTS triapp.certification_evidence (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  capability_id text NOT NULL,
  requirement_id text NOT NULL,
  test_id text NOT NULL,
  environment text NOT NULL CHECK (environment IN ('development', 'test', 'sandbox', 'staging', 'production')),
  source_commit text NOT NULL,
  verification_method text NOT NULL CHECK (verification_method IN (
    'static_verification', 'simulated_verification', 'sandbox_verification',
    'live_integration_verification', 'physical_device_verification', 'production_verification'
  )),
  result text NOT NULL CHECK (result IN ('passed', 'failed', 'blocked')),
  evidence_ref text NOT NULL,
  limitations text NOT NULL DEFAULT '',
  expires_at timestamptz,
  executed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.journey_certifications (
  journey_id text NOT NULL,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  title text NOT NULL,
  status text NOT NULL CHECK (status IN (
    'unverified', 'static_verified', 'sandbox_verified',
    'live_verified', 'physical_device_verified', 'externally_blocked', 'failed'
  )),
  verification_method text NOT NULL,
  evidence_ref text NOT NULL DEFAULT '',
  blocker_reason text,
  last_verified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (journey_id, workspace_id)
);

CREATE TABLE IF NOT EXISTS triapp.system_health_probes (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  component text NOT NULL,
  health_state text NOT NULL CHECK (health_state IN (
    'verified_operational', 'degraded', 'unavailable', 'authentication_required',
    'quota_exhausted', 'budget_blocked', 'unverified', 'disabled'
  )),
  latency_ms integer NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  details_json text NOT NULL DEFAULT '{}',
  checked_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.repair_incidents (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  capability_id text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  root_cause text NOT NULL,
  regression_test_ref text NOT NULL,
  proposed_branch text NOT NULL,
  touches_governance_or_finance boolean NOT NULL DEFAULT false,
  status text NOT NULL CHECK (status IN ('open', 'reproduced', 'patch_proposed', 'verified', 'rejected_policy')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_cert_evidence_ws
  ON triapp.certification_evidence (workspace_id, capability_id, executed_at DESC);

CREATE INDEX IF NOT EXISTS idx_triapp_health_probes_ws
  ON triapp.system_health_probes (workspace_id, component, checked_at DESC);

ALTER TABLE triapp.certification_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.journey_certifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.system_health_probes ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.repair_incidents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.certification_evidence;
CREATE POLICY triapp_authenticated_all ON triapp.certification_evidence FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.journey_certifications;
CREATE POLICY triapp_authenticated_all ON triapp.journey_certifications FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.system_health_probes;
CREATE POLICY triapp_authenticated_all ON triapp.system_health_probes FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.repair_incidents;
CREATE POLICY triapp_authenticated_all ON triapp.repair_incidents FOR ALL TO authenticated USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.certification_evidence TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.journey_certifications TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.system_health_probes TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.repair_incidents TO authenticated, service_role;
