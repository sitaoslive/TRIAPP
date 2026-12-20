-- C-015: FCM device-token registry (hash-only; raw token never stored).
-- Push SENDING remains uncommissioned until owner Firebase config +
-- encrypted token store exist; status says so explicitly.
CREATE TABLE IF NOT EXISTS triapp.device_push_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform = 'android'),
  token_hash TEXT NOT NULL,
  token_last4 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'registered_hash_only'
    CHECK (status IN ('registered_hash_only', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL,
  UNIQUE (user_id, token_hash)
);
CREATE INDEX IF NOT EXISTS idx_triapp_device_push_tokens_user_status
  ON triapp.device_push_tokens (user_id, status);
ALTER TABLE triapp.device_push_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS triapp_device_push_tokens_owner ON triapp.device_push_tokens;
CREATE POLICY triapp_device_push_tokens_owner ON triapp.device_push_tokens
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid())::text)
  WITH CHECK (user_id = (select auth.uid())::text);
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.device_push_tokens TO authenticated, service_role;
