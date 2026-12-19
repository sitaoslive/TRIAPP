-- ============================================================================
-- Migration 000023: White-Label AI Design Showroom Engine
-- (`triapp.design_showroom_sessions` & `triapp.design_showroom_shares`).
-- Integrates prompt-design-studio multi-room configurator, 2D spatial layout,
-- strict budget controls, and immutable SHA-256 QR share links with strict
-- workspace isolation. Brings triapp schema to 86/86 tables & 86/86 RLS.
-- ============================================================================

CREATE TABLE IF NOT EXISTS triapp.design_showroom_sessions (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  created_by text NOT NULL,
  brand_preset text NOT NULL DEFAULT 'atome_design' CHECK (brand_preset IN ('atome_design', 'only_home_demo', 'custom_workspace')),
  mode text NOT NULL DEFAULT 'website' CHECK (mode IN ('website', 'showroom')),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD', 'COP')),
  style text NOT NULL DEFAULT 'Orgánico moderno',
  palette_index integer NOT NULL DEFAULT 0 CHECK (palette_index BETWEEN 0 AND 5),
  budget_amount integer NOT NULL CHECK (budget_amount > 0),
  strict_budget boolean NOT NULL DEFAULT true,
  concept_tier text NOT NULL DEFAULT 'Equilibrio' CHECK (concept_tier IN ('Esencial', 'Equilibrio', 'Signature')),
  state_json text NOT NULL DEFAULT '{}',
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  approved boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_showroom_sessions_ws_updated
  ON triapp.design_showroom_sessions (workspace_id, updated_at DESC);

ALTER TABLE triapp.design_showroom_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS design_showroom_sessions_member_select ON triapp.design_showroom_sessions;
CREATE POLICY design_showroom_sessions_member_select ON triapp.design_showroom_sessions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM triapp.workspace_memberships wm
      WHERE wm.workspace_id = design_showroom_sessions.workspace_id
        AND wm.user_id = (SELECT auth.uid())::text
    )
  );

REVOKE ALL ON TABLE triapp.design_showroom_sessions FROM anon;

CREATE TABLE IF NOT EXISTS triapp.design_showroom_shares (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  session_id text NOT NULL REFERENCES triapp.design_showroom_sessions(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  snapshot_json text NOT NULL,
  revoked boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_showroom_shares_ws_session
  ON triapp.design_showroom_shares (workspace_id, session_id, created_at DESC);

ALTER TABLE triapp.design_showroom_shares ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS design_showroom_shares_member_select ON triapp.design_showroom_shares;
CREATE POLICY design_showroom_shares_member_select ON triapp.design_showroom_shares
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM triapp.workspace_memberships wm
      WHERE wm.workspace_id = design_showroom_shares.workspace_id
        AND wm.user_id = (SELECT auth.uid())::text
    )
  );

REVOKE ALL ON TABLE triapp.design_showroom_shares FROM anon;
