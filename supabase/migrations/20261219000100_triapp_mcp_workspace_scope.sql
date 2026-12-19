-- Additive scope migration: legacy global registrations are retained but hidden until
-- individually re-registered by the correct workspace owner. Never infer ownership.
ALTER TABLE triapp.mcp_servers
  ADD COLUMN IF NOT EXISTS workspace_id text REFERENCES triapp.workspaces(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_triapp_mcp_servers_workspace ON triapp.mcp_servers(workspace_id);
DROP POLICY IF EXISTS mcp_servers_auth_select ON triapp.mcp_servers;
CREATE POLICY mcp_servers_auth_select ON triapp.mcp_servers FOR SELECT TO authenticated
  USING (workspace_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM triapp.workspace_memberships wm
    WHERE wm.workspace_id = mcp_servers.workspace_id AND wm.user_id = (select auth.uid())::text
  ));
REVOKE ALL ON TABLE triapp.mcp_servers FROM anon;
