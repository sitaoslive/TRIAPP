-- TRINITY REBIRTH — Migration 000006: Prompt 03 Intelligence Tables (Hermes Sessions, Skills, MCP Servers, Knowledge Documents)
-- Isolated inside `triapp` schema on Trinityai (zero impact on `public.*`).

CREATE TABLE IF NOT EXISTS triapp.hermes_sessions (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  project_id text REFERENCES triapp.projects(id) ON DELETE SET NULL,
  mission_id text REFERENCES triapp.missions(id) ON DELETE SET NULL,
  owner_user_id text NOT NULL,
  agent_role text NOT NULL CHECK (agent_role IN ('APEX', 'TRINITY', 'NEXUS', 'SENTINEL', 'FINANCE')),
  hermes_session_ref text NOT NULL UNIQUE,
  model_config_json text NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('active', 'paused', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_hermes_sessions_workspace_status
  ON triapp.hermes_sessions (workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_triapp_hermes_sessions_project_id
  ON triapp.hermes_sessions (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_triapp_hermes_sessions_mission_id
  ON triapp.hermes_sessions (mission_id) WHERE mission_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS triapp.skills_registry (
  skill_id text NOT NULL,
  version text NOT NULL,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  category text NOT NULL,
  purpose text NOT NULL,
  procedure_json text NOT NULL,
  required_tools_json text NOT NULL,
  max_cost_cents bigint NOT NULL DEFAULT 0 CHECK (max_cost_cents >= 0),
  lifecycle_status text NOT NULL CHECK (lifecycle_status IN ('experimental', 'certified', 'deprecated', 'revoked')),
  provenance text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (skill_id, version, workspace_id)
);

CREATE INDEX IF NOT EXISTS idx_triapp_skills_registry_workspace_status
  ON triapp.skills_registry (workspace_id, lifecycle_status);

CREATE TABLE IF NOT EXISTS triapp.mcp_servers (
  server_id text PRIMARY KEY,
  name text NOT NULL,
  source_repo text NOT NULL,
  pinned_version text NOT NULL,
  license text NOT NULL,
  permission_scope text NOT NULL,
  network_policy text NOT NULL,
  cost_policy text NOT NULL,
  timeout_ms integer NOT NULL DEFAULT 15000 CHECK (timeout_ms > 0),
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.knowledge_documents (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  filename text NOT NULL,
  mime_type text NOT NULL,
  content_sha256 text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size >= 0),
  source_attribution text NOT NULL,
  parsed_text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, content_sha256)
);

CREATE INDEX IF NOT EXISTS idx_triapp_knowledge_documents_workspace_created
  ON triapp.knowledge_documents (workspace_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_set_updated_at ON triapp.hermes_sessions;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON triapp.hermes_sessions FOR EACH ROW EXECUTE FUNCTION triapp.set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at ON triapp.skills_registry;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON triapp.skills_registry FOR EACH ROW EXECUTE FUNCTION triapp.set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at ON triapp.mcp_servers;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON triapp.mcp_servers FOR EACH ROW EXECUTE FUNCTION triapp.set_updated_at();

ALTER TABLE triapp.hermes_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.skills_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.mcp_servers ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.knowledge_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS hermes_sessions_member_select ON triapp.hermes_sessions;
CREATE POLICY hermes_sessions_member_select ON triapp.hermes_sessions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = hermes_sessions.workspace_id AND wm.user_id = (select auth.uid())::text));

DROP POLICY IF EXISTS skills_registry_member_select ON triapp.skills_registry;
CREATE POLICY skills_registry_member_select ON triapp.skills_registry FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = skills_registry.workspace_id AND wm.user_id = (select auth.uid())::text));

DROP POLICY IF EXISTS mcp_servers_auth_select ON triapp.mcp_servers;
CREATE POLICY mcp_servers_auth_select ON triapp.mcp_servers FOR SELECT TO authenticated
  USING (enabled = true);

DROP POLICY IF EXISTS knowledge_documents_member_select ON triapp.knowledge_documents;
CREATE POLICY knowledge_documents_member_select ON triapp.knowledge_documents FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = knowledge_documents.workspace_id AND wm.user_id = (select auth.uid())::text));

GRANT ALL ON TABLE triapp.hermes_sessions, triapp.skills_registry, triapp.mcp_servers, triapp.knowledge_documents TO service_role;
GRANT SELECT ON TABLE triapp.hermes_sessions, triapp.skills_registry, triapp.mcp_servers, triapp.knowledge_documents TO authenticated;
