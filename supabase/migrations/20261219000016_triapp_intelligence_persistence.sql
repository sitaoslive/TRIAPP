-- Migration 000016: Full Durable Persistence for Universal Business Intelligence OS
-- Tables: integration_sync_mappings, youtube_production_plans, persistent_goals, knowledge_graph_edges
-- Strict workspace-scoped RLS (TO authenticated), zero anon grants, zero legacy public.* mutations.

CREATE TABLE IF NOT EXISTS triapp.integration_sync_mappings (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  external_provider TEXT NOT NULL,
  external_account_id TEXT NOT NULL,
  external_entity_type TEXT NOT NULL,
  internal_entity_id TEXT NOT NULL,
  external_entity_id TEXT NOT NULL,
  source_of_truth TEXT NOT NULL CHECK (source_of_truth IN ('ghl', 'triapp', 'payment_processor')),
  last_known_version INTEGER NOT NULL DEFAULT 1 CHECK (last_known_version >= 1),
  sync_status TEXT NOT NULL CHECK (sync_status IN ('synced', 'pending_verification', 'conflict', 'failed')),
  conflict_state TEXT,
  payload_checksum TEXT NOT NULL DEFAULT '',
  last_synced_at TIMESTAMPTZ NOT NULL,
  last_verified_at TIMESTAMPTZ,
  UNIQUE (workspace_id, external_provider, external_entity_type, internal_entity_id)
);

CREATE TABLE IF NOT EXISTS triapp.youtube_production_plans (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  channel_handle TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('educational_faceless', 'original_ranking_editorial', 'product_showcase')),
  topic TEXT NOT NULL,
  stage TEXT NOT NULL,
  rights_validated BOOLEAN NOT NULL DEFAULT false,
  license_type TEXT NOT NULL CHECK (license_type IN ('original_trinity', 'licensed_stock', 'public_domain')),
  ranking_items_json TEXT NOT NULL DEFAULT '[]',
  revenue_status TEXT NOT NULL DEFAULT 'forecast_only_unverified',
  verified_ad_revenue_cents BIGINT NOT NULL DEFAULT 0 CHECK (verified_ad_revenue_cents >= 0),
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS triapp.persistent_goals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  business_objective TEXT NOT NULL,
  target_outcome TEXT NOT NULL,
  current_baseline TEXT NOT NULL,
  success_metric TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  autonomy_level TEXT NOT NULL CHECK (autonomy_level IN ('L0_OBSERVE', 'L1_PREPARE', 'L2_EXECUTE_INTERNAL', 'L3_DELEGATED_EXTERNAL', 'L4_CONTINUOUS_MANAGED')),
  dependencies_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'blocked', 'paused')),
  progress_pct INTEGER NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  supporting_evidence_json TEXT NOT NULL DEFAULT '[]',
  next_action TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS triapp.knowledge_graph_edges (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  from_type TEXT NOT NULL,
  from_id TEXT NOT NULL,
  relation TEXT NOT NULL,
  to_type TEXT NOT NULL,
  to_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_mappings_ws ON triapp.integration_sync_mappings (workspace_id, external_provider);
CREATE INDEX IF NOT EXISTS idx_yt_plans_ws ON triapp.youtube_production_plans (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_persistent_goals_ws ON triapp.persistent_goals (workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_kg_edges_ws_target ON triapp.knowledge_graph_edges (workspace_id, to_type, to_id);

ALTER TABLE triapp.integration_sync_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.youtube_production_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.persistent_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.knowledge_graph_edges ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON triapp.integration_sync_mappings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON triapp.youtube_production_plans TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON triapp.persistent_goals TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON triapp.knowledge_graph_edges TO authenticated;

CREATE POLICY integration_sync_mappings_ws_policy ON triapp.integration_sync_mappings
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = integration_sync_mappings.workspace_id AND wm.user_id = auth.uid()::text))
  WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = integration_sync_mappings.workspace_id AND wm.user_id = auth.uid()::text));

CREATE POLICY youtube_production_plans_ws_policy ON triapp.youtube_production_plans
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = youtube_production_plans.workspace_id AND wm.user_id = auth.uid()::text))
  WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = youtube_production_plans.workspace_id AND wm.user_id = auth.uid()::text));

CREATE POLICY persistent_goals_ws_policy ON triapp.persistent_goals
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = persistent_goals.workspace_id AND wm.user_id = auth.uid()::text))
  WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = persistent_goals.workspace_id AND wm.user_id = auth.uid()::text));

CREATE POLICY knowledge_graph_edges_ws_policy ON triapp.knowledge_graph_edges
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = knowledge_graph_edges.workspace_id AND wm.user_id = auth.uid()::text))
  WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = knowledge_graph_edges.workspace_id AND wm.user_id = auth.uid()::text));
