-- expand-contract: expand
-- rollback: keep triapp.jarvis_bridge_messages when rolling back application
-- code; removing it requires a later reviewed migration.
-- Jarvis cinematic V6: durable Muse <-> Jarvis bridge queue. Replaces the
-- single-instance in-memory queue (which reset on deploy) with persisted
-- rows; governed semantics unchanged (approval_required intents are never
-- executable queue work, claim is a conditional UPDATE, 24h TTL prune in
-- app code). Additive table only; no existing table is altered.
-- The API also applies this DDL idempotently (ensureSchema, search_path
-- triapp) so staging works before/after this migration is applied.
-- Production remains NO-GO until independently certified and explicitly
-- authorized by the owner.
BEGIN;
CREATE TABLE IF NOT EXISTS triapp.jarvis_bridge_messages (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  text TEXT NOT NULL,
  route TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'claimed', 'completed', 'failed', 'approval_required')),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL,
  claimed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  result TEXT,
  evidence TEXT
);
CREATE INDEX IF NOT EXISTS idx_jarvis_bridge_messages_workspace_status
  ON triapp.jarvis_bridge_messages (workspace_id, status, created_at);
ALTER TABLE triapp.jarvis_bridge_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS triapp_jarvis_bridge_messages_workspace ON triapp.jarvis_bridge_messages;
CREATE POLICY triapp_jarvis_bridge_messages_workspace ON triapp.jarvis_bridge_messages
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm
                 WHERE wm.workspace_id = jarvis_bridge_messages.workspace_id
                   AND wm.user_id = (SELECT auth.uid())::text))
  WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm
                      WHERE wm.workspace_id = jarvis_bridge_messages.workspace_id
                        AND wm.user_id = (SELECT auth.uid())::text));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.jarvis_bridge_messages TO authenticated, service_role;
COMMIT;
-- Rollback: redeploy previous app version; the table is ignored by old code.
