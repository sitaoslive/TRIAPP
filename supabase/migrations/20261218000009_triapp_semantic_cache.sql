-- TRINITY REBIRTH — Migration 000009: Part 05 L2 Calibrated Semantic Cache
-- Applied live to Trinityai (fboljvcgbtoijbfbojjs) inside isolated `triapp` schema.
-- Total `triapp` tables: 44 (44/44 RLS enabled).

CREATE TABLE IF NOT EXISTS triapp.semantic_cache_entries (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  route_id text NOT NULL,
  prompt_version text NOT NULL,
  dependency_version text NOT NULL,
  privacy_tier text NOT NULL CHECK (privacy_tier IN ('public', 'internal')),
  normalized_input text NOT NULL,
  embedding_json text NOT NULL,
  embedding_dimensions integer NOT NULL CHECK (embedding_dimensions > 0),
  response_json text NOT NULL,
  tokens_saved integer NOT NULL DEFAULT 0 CHECK (tokens_saved >= 0),
  hit_count integer NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_semantic_cache_scope
  ON triapp.semantic_cache_entries (workspace_id, route_id, prompt_version, dependency_version, expires_at);

ALTER TABLE triapp.semantic_cache_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.semantic_cache_entries;
CREATE POLICY triapp_authenticated_all
  ON triapp.semantic_cache_entries
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.semantic_cache_entries TO authenticated, service_role;
