BEGIN;
SET LOCAL search_path = triapp, public;
CREATE TABLE IF NOT EXISTS triapp.ai_optimizer_dispatches (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  model_id TEXT NOT NULL,
  planned_tokens INTEGER NOT NULL CHECK (planned_tokens > 0),
  status TEXT NOT NULL CHECK (status IN ('held','completed','ambiguous','unexpected_charge')),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (workspace_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS ai_optimizer_dispatches_provider_time ON triapp.ai_optimizer_dispatches(provider, created_at);

ALTER TABLE triapp.ai_optimizer_dispatches ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS optimizer_dispatches_no_client_access ON triapp.ai_optimizer_dispatches;
CREATE POLICY optimizer_dispatches_no_client_access ON triapp.ai_optimizer_dispatches FOR ALL TO authenticated USING (false) WITH CHECK (false);
REVOKE ALL ON triapp.ai_optimizer_dispatches FROM anon, authenticated;
COMMIT;
