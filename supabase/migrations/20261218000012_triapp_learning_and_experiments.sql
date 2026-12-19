-- TRINITY REBIRTH — Migration 000012: Part IV Section 7 Continuous Learning & Champion-vs-Challenger Experiments
-- Applied live to Trinityai (fboljvcgbtoijbfbojjs) inside isolated `triapp` schema.
-- Total `triapp` tables: 55 (55/55 RLS enabled).

CREATE TABLE IF NOT EXISTS triapp.learning_records (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  source_domain text NOT NULL CHECK (source_domain IN (
    'sales', 'content', 'campaign', 'tool_execution', 'regression', 'owner_feedback', 'profitability', 'workflow'
  )),
  outcome text NOT NULL CHECK (outcome IN ('success', 'failure', 'mixed')),
  observation text NOT NULL,
  lesson_learned text NOT NULL,
  proposed_action text NOT NULL,
  touches_governance_or_finance boolean NOT NULL DEFAULT false,
  status text NOT NULL CHECK (status IN ('recorded', 'skill_proposed', 'applied', 'rejected_policy')),
  evidence_ref text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.experiments (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  domain text NOT NULL,
  champion_ref text NOT NULL,
  challenger_ref text NOT NULL,
  metric_name text NOT NULL,
  champion_score real NOT NULL DEFAULT 0,
  challenger_score real NOT NULL DEFAULT 0,
  sample_size integer NOT NULL DEFAULT 0 CHECK (sample_size >= 0),
  winner text NOT NULL CHECK (winner IN ('pending', 'champion', 'challenger', 'inconclusive')),
  status text NOT NULL CHECK (status IN ('running', 'concluded', 'rolled_back')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE triapp.learning_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.experiments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.learning_records;
CREATE POLICY triapp_authenticated_all ON triapp.learning_records FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.experiments;
CREATE POLICY triapp_authenticated_all ON triapp.experiments FOR ALL TO authenticated USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.learning_records TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.experiments TO authenticated, service_role;
