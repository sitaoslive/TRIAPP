-- expand-contract: expand
-- rollback: Disable autonomous_missions and roll back the API/cron; keep additive evidence tables.
-- Mission graph metadata only. Execution state, leasing and results remain in nexus_jobs.
CREATE TABLE IF NOT EXISTS triapp.mission_agent_steps (
  job_id text PRIMARY KEY REFERENCES triapp.nexus_jobs(id) ON DELETE CASCADE,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  mission_id text NOT NULL REFERENCES triapp.missions(id) ON DELETE CASCADE,
  step_key text NOT NULL,
  actor_user_id text NOT NULL,
  plan_sha256 text NOT NULL,
  spec_json text NOT NULL,
  created_at text NOT NULL,
  UNIQUE (workspace_id, mission_id, step_key)
);
CREATE TABLE IF NOT EXISTS triapp.mission_agent_dependencies (
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  job_id text NOT NULL REFERENCES triapp.mission_agent_steps(job_id) ON DELETE CASCADE,
  prerequisite_job_id text NOT NULL REFERENCES triapp.mission_agent_steps(job_id) ON DELETE CASCADE,
  PRIMARY KEY (job_id, prerequisite_job_id),
  CHECK (job_id <> prerequisite_job_id)
);
CREATE INDEX IF NOT EXISTS idx_triapp_mission_agent_steps_mission ON triapp.mission_agent_steps (workspace_id, mission_id);
CREATE INDEX IF NOT EXISTS idx_triapp_mission_agent_dependencies_workspace ON triapp.mission_agent_dependencies (workspace_id, job_id);
ALTER TABLE triapp.mission_agent_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.mission_agent_dependencies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mission_agent_steps_owner_read ON triapp.mission_agent_steps;
CREATE POLICY mission_agent_steps_owner_read ON triapp.mission_agent_steps FOR SELECT TO authenticated
  USING (triapp.is_workspace_member(workspace_id, true));
DROP POLICY IF EXISTS mission_agent_dependencies_owner_read ON triapp.mission_agent_dependencies;
CREATE POLICY mission_agent_dependencies_owner_read ON triapp.mission_agent_dependencies FOR SELECT TO authenticated
  USING (triapp.is_workspace_member(workspace_id, true));
REVOKE ALL ON triapp.mission_agent_steps, triapp.mission_agent_dependencies FROM PUBLIC, anon, authenticated;
GRANT SELECT ON triapp.mission_agent_steps, triapp.mission_agent_dependencies TO authenticated;
GRANT SELECT, INSERT ON triapp.mission_agent_steps, triapp.mission_agent_dependencies TO service_role, triapp_api;

-- Existing member policies must not allow direct client alteration or disclosure
-- of graph jobs. Only the backend runtime writes these jobs.
DROP POLICY IF EXISTS agent_fabric_job_read ON triapp.nexus_jobs;
CREATE POLICY agent_fabric_job_read ON triapp.nexus_jobs AS RESTRICTIVE FOR SELECT TO authenticated
  USING (job_type <> 'agent.fabric.step' OR triapp.is_workspace_member(workspace_id, true));
DROP POLICY IF EXISTS agent_fabric_job_insert ON triapp.nexus_jobs;
CREATE POLICY agent_fabric_job_insert ON triapp.nexus_jobs AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (job_type <> 'agent.fabric.step');
DROP POLICY IF EXISTS agent_fabric_job_update ON triapp.nexus_jobs;
CREATE POLICY agent_fabric_job_update ON triapp.nexus_jobs AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (job_type <> 'agent.fabric.step') WITH CHECK (job_type <> 'agent.fabric.step');
DROP POLICY IF EXISTS agent_fabric_job_delete ON triapp.nexus_jobs;
CREATE POLICY agent_fabric_job_delete ON triapp.nexus_jobs AS RESTRICTIVE FOR DELETE TO authenticated
  USING (job_type <> 'agent.fabric.step');

-- An authenticated client may not rewrite a mission once its server-owned graph exists.
CREATE OR REPLACE FUNCTION triapp.mission_has_agent_graph(p_workspace_id text, p_mission_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT triapp.is_workspace_member(p_workspace_id) AND EXISTS(SELECT 1 FROM triapp.mission_agent_steps s WHERE s.workspace_id=p_workspace_id AND s.mission_id=p_mission_id)
$$;
REVOKE ALL ON FUNCTION triapp.mission_has_agent_graph(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION triapp.mission_has_agent_graph(text,text) TO authenticated;
DROP POLICY IF EXISTS agent_fabric_mission_update ON triapp.missions;
CREATE POLICY agent_fabric_mission_update ON triapp.missions AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (NOT triapp.mission_has_agent_graph(workspace_id,id)) WITH CHECK (NOT triapp.mission_has_agent_graph(workspace_id,id));
DROP POLICY IF EXISTS agent_fabric_mission_delete ON triapp.missions;
CREATE POLICY agent_fabric_mission_delete ON triapp.missions AS RESTRICTIVE FOR DELETE TO authenticated
  USING (NOT triapp.mission_has_agent_graph(workspace_id,id));
