-- Migration 000014: Canonical NEXUS-owned Skill Schedules (Sections 29, 30, 56)
CREATE TABLE IF NOT EXISTS triapp.skill_schedules (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  skill_id TEXT NOT NULL,
  cron_expression TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Bogota',
  missed_run_policy TEXT NOT NULL DEFAULT 'run_once' CHECK (missed_run_policy IN ('skip', 'run_once')),
  max_executions INTEGER NOT NULL DEFAULT 1000,
  executions_count INTEGER NOT NULL DEFAULT 0,
  input_json TEXT NOT NULL DEFAULT '{}',
  paused BOOLEAN NOT NULL DEFAULT FALSE,
  next_run_at TIMESTAMPTZ NOT NULL,
  last_run_at TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_skill_schedules_ws_due
  ON triapp.skill_schedules (workspace_id, paused, next_run_at);

ALTER TABLE triapp.skill_schedules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS triapp_skill_schedules_auth ON triapp.skill_schedules;
CREATE POLICY triapp_skill_schedules_auth
  ON triapp.skill_schedules
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM triapp.workspace_memberships wm
      WHERE wm.workspace_id = skill_schedules.workspace_id
        AND wm.user_id = (SELECT auth.uid())::text
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM triapp.workspace_memberships wm
      WHERE wm.workspace_id = skill_schedules.workspace_id
        AND wm.user_id = (SELECT auth.uid())::text
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.skill_schedules TO authenticated, service_role;
