-- expand-contract: expand
-- rollback: keep new tables/column when rolling back application code; removing them requires a later reviewed migration.
-- Frontend completion (BT-01/05/13/14/19): calendar, APEX threads,
-- phone idempotency, signed-upload intents, approval business link.
-- Workspace-scoped RLS; server role remains authoritative writer.
ALTER TABLE triapp.approval_requests ADD COLUMN IF NOT EXISTS business_id TEXT;
CREATE TABLE IF NOT EXISTS triapp.calendar_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL, starts_at TIMESTAMPTZ NOT NULL, ends_at TIMESTAMPTZ,
  timezone TEXT NOT NULL DEFAULT 'America/Bogota',
  source TEXT NOT NULL DEFAULT 'manual_tri' CHECK (source IN ('manual_tri','google','apple','outlook')),
  external_ref TEXT, last_synced_at TIMESTAMPTZ,
  reminder_minutes_before INTEGER CHECK (reminder_minutes_before IS NULL OR reminder_minutes_before >= 0),
  created_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL, deleted_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS triapp.apex_threads (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL, created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL, deleted_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS triapp.apex_thread_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES triapp.apex_threads(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','apex','system')),
  content TEXT NOT NULL, mission_id TEXT, created_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS triapp.phone_idempotency_keys (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  route TEXT NOT NULL, idempotency_key TEXT NOT NULL, request_hash TEXT NOT NULL,
  response_status INTEGER NOT NULL, response_json TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (workspace_id, route, idempotency_key)
);
CREATE TABLE IF NOT EXISTS triapp.phone_upload_intents (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL, filename TEXT NOT NULL, mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size >= 0), sha256 TEXT NOT NULL, purpose TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'awaiting_bytes' CHECK (status IN ('awaiting_bytes','completed','expired')),
  asset_id TEXT, created_at TIMESTAMPTZ NOT NULL, completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_calendar_events_ws_start ON triapp.calendar_events (workspace_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_apex_threads_ws_updated ON triapp.apex_threads (workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_apex_thread_messages_thread ON triapp.apex_thread_messages (thread_id, created_at);
CREATE INDEX IF NOT EXISTS idx_phone_idempotency_ws_route ON triapp.phone_idempotency_keys (workspace_id, route);
CREATE INDEX IF NOT EXISTS idx_phone_upload_intents_ws_owner ON triapp.phone_upload_intents (workspace_id, owner_user_id);

ALTER TABLE triapp.calendar_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS triapp_calendar_events_workspace_member ON triapp.calendar_events;
CREATE POLICY triapp_calendar_events_workspace_member ON triapp.calendar_events
  FOR ALL TO authenticated
  USING (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text))
  WITH CHECK (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.calendar_events TO authenticated, service_role;

ALTER TABLE triapp.apex_threads ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS triapp_apex_threads_workspace_member ON triapp.apex_threads;
CREATE POLICY triapp_apex_threads_workspace_member ON triapp.apex_threads
  FOR ALL TO authenticated
  USING (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text))
  WITH CHECK (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.apex_threads TO authenticated, service_role;

ALTER TABLE triapp.apex_thread_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS triapp_apex_thread_messages_workspace_member ON triapp.apex_thread_messages;
CREATE POLICY triapp_apex_thread_messages_workspace_member ON triapp.apex_thread_messages
  FOR ALL TO authenticated
  USING (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text))
  WITH CHECK (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.apex_thread_messages TO authenticated, service_role;

ALTER TABLE triapp.phone_idempotency_keys ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS triapp_phone_idempotency_keys_workspace_member ON triapp.phone_idempotency_keys;
CREATE POLICY triapp_phone_idempotency_keys_workspace_member ON triapp.phone_idempotency_keys
  FOR ALL TO authenticated
  USING (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text))
  WITH CHECK (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.phone_idempotency_keys TO authenticated, service_role;

ALTER TABLE triapp.phone_upload_intents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS triapp_phone_upload_intents_workspace_member ON triapp.phone_upload_intents;
CREATE POLICY triapp_phone_upload_intents_workspace_member ON triapp.phone_upload_intents
  FOR ALL TO authenticated
  USING (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text))
  WITH CHECK (workspace_id IN (SELECT workspace_id FROM triapp.workspace_memberships WHERE user_id = (select auth.uid())::text));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.phone_upload_intents TO authenticated, service_role;
