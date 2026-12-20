-- ============================================================================
-- Migration 000024: Workspace-scoped RLS remediation (findings A-001, C-009,
-- A-010, C-016). Forward-only, non-destructive: no tables/rows dropped.
--
-- What this does:
--  1. Drops every permissive policy in schema triapp whose USING or
--     WITH CHECK is literally `true` (cross-workspace access for any
--     authenticated user).
--  2. For every triapp table with a workspace_id column: enables RLS and
--     installs ONE membership-scoped policy for `authenticated`
--     (SELECT/INSERT/UPDATE/DELETE only inside workspaces the caller
--     belongs to). LEX tables additionally require the owner role, keeping
--     LEX isolated from other businesses (C-016).
--  3. Tables without workspace_id that hold global state (feature_flags,
--     emergency_controls, prepaid_wallets) get RLS with no authenticated
--     policy: only the API's server-side role can touch them, and the API
--     enforces platform-admin authorization in code (C-001/C-009).
--  4. workspaces / workspace_memberships get self/member-scoped policies.
--  5. Least-privilege grants: anon gets nothing; authenticated gets
--     SELECT/INSERT/UPDATE (no DELETE) on workspace tables; service_role
--     is reduced from ALL to SELECT/INSERT/UPDATE/DELETE.
--     NOTE (C-009): Supabase service_role bypasses RLS by design. The API
--     must therefore enforce workspace authorization in code on every
--     route (it does via assertWorkspaceAccess) and should connect with a
--     dedicated non-BYPASSRLS role (triapp_api below) where possible.
--  6. A-010 mitigation: the legacy public.* duplication is NOT dropped here
--     (destructive, needs owner approval + data reconciliation). Instead
--     anon/authenticated access to public tables that mirror triapp names
--     is revoked so the isolated triapp schema is the only readable copy.
--  7. Prepaid wallet evidence table (A-012) + replay-guard unique index
--     for refund/chargeback/sale ledger rows (C-006).
-- ============================================================================

CREATE TABLE IF NOT EXISTS triapp.prepaid_wallets (
  provider text PRIMARY KEY,
  balance_cents integer NOT NULL CHECK (balance_cents >= 0),
  verified_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
ALTER TABLE triapp.prepaid_wallets ENABLE ROW LEVEL SECURITY;
-- Global financial table: no authenticated access; API/platform role only.
CREATE POLICY prepaid_wallets_no_authenticated_access ON triapp.prepaid_wallets FOR ALL TO authenticated USING (false) WITH CHECK (false);

-- 1. Drop permissive USING(true)/WITH CHECK(true) policies in triapp.
DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'triapp'
      AND (qual = 'true' OR with_check = 'true')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END $$;

-- 2/3. Workspace-scoped policies for every triapp table.
DO $$
DECLARE
  tbl record;
  has_ws boolean;
  is_lex boolean;
BEGIN
  FOR tbl IN
    SELECT c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'triapp' AND c.relkind = 'r'
  LOOP
    EXECUTE format('ALTER TABLE triapp.%I ENABLE ROW LEVEL SECURITY', tbl.table_name);

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'triapp'
        AND table_name = tbl.table_name
        AND column_name = 'workspace_id'
    ) INTO has_ws;

    IF tbl.table_name IN ('workspaces', 'workspace_memberships') THEN
      CONTINUE; -- handled explicitly below
    END IF;

    IF has_ws THEN
      is_lex := tbl.table_name LIKE 'lex\_%';
      EXECUTE format('DROP POLICY IF EXISTS workspace_member_all ON triapp.%I', tbl.table_name);
      IF is_lex THEN
        -- C-016: LEX data is owner-only within its own workspace.
        EXECUTE format(
          'CREATE POLICY workspace_member_all ON triapp.%I FOR ALL TO authenticated '
          || 'USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm '
          || 'WHERE wm.workspace_id = %I.workspace_id AND wm.user_id = (SELECT auth.uid())::text AND wm.role = ''owner'')) '
          || 'WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm '
          || 'WHERE wm.workspace_id = %I.workspace_id AND wm.user_id = (SELECT auth.uid())::text AND wm.role = ''owner''))',
          tbl.table_name, tbl.table_name, tbl.table_name
        );
      ELSE
        EXECUTE format(
          'CREATE POLICY workspace_member_all ON triapp.%I FOR ALL TO authenticated '
          || 'USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm '
          || 'WHERE wm.workspace_id = %I.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) '
          || 'WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm '
          || 'WHERE wm.workspace_id = %I.workspace_id AND wm.user_id = (SELECT auth.uid())::text))',
          tbl.table_name, tbl.table_name, tbl.table_name
        );
      END IF;
      EXECUTE format('REVOKE ALL ON TABLE triapp.%I FROM anon', tbl.table_name);
      EXECUTE format('REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE triapp.%I FROM authenticated', tbl.table_name);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE triapp.%I TO authenticated', tbl.table_name);
    ELSE
      -- Global/platform state: no direct authenticated access at all.
      EXECUTE format('REVOKE ALL ON TABLE triapp.%I FROM anon, authenticated', tbl.table_name);
    END IF;

    -- service_role least privilege (still bypasses RLS; see header note).
    EXECUTE format('REVOKE ALL ON TABLE triapp.%I FROM service_role', tbl.table_name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.%I TO service_role', tbl.table_name);
  END LOOP;
END $$;

-- 4. workspaces / workspace_memberships self-scoped policies.
DROP POLICY IF EXISTS workspaces_member_select ON triapp.workspaces;
CREATE POLICY workspaces_member_select ON triapp.workspaces
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM triapp.workspace_memberships wm
    WHERE wm.workspace_id = workspaces.id AND wm.user_id = (SELECT auth.uid())::text
  ));
DROP POLICY IF EXISTS workspaces_owner_update ON triapp.workspaces;
CREATE POLICY workspaces_owner_update ON triapp.workspaces
  FOR UPDATE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM triapp.workspace_memberships wm
    WHERE wm.workspace_id = workspaces.id
      AND wm.user_id = (SELECT auth.uid())::text AND wm.role = 'owner'
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM triapp.workspace_memberships wm
    WHERE wm.workspace_id = workspaces.id
      AND wm.user_id = (SELECT auth.uid())::text AND wm.role = 'owner'
  ));

DROP POLICY IF EXISTS memberships_self_or_member_select ON triapp.workspace_memberships;
CREATE POLICY memberships_self_or_member_select ON triapp.workspace_memberships
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())::text
    OR EXISTS (
      SELECT 1 FROM triapp.workspace_memberships mine
      WHERE mine.workspace_id = workspace_memberships.workspace_id
        AND mine.user_id = (SELECT auth.uid())::text
    )
  );

REVOKE ALL ON TABLE triapp.workspaces, triapp.workspace_memberships FROM anon;
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE triapp.workspaces, triapp.workspace_memberships FROM authenticated;
GRANT SELECT, UPDATE ON TABLE triapp.workspaces TO authenticated;
GRANT SELECT ON TABLE triapp.workspace_memberships TO authenticated;
REVOKE ALL ON TABLE triapp.workspaces, triapp.workspace_memberships FROM service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.workspaces, triapp.workspace_memberships TO service_role;

-- Dedicated non-BYPASSRLS API role (C-009). Login/password are provisioned
-- out-of-band by the owner; this role alone cannot connect.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'triapp_api') THEN
    CREATE ROLE triapp_api NOLOGIN NOBYPASSRLS;
  END IF;
END $$;
GRANT USAGE ON SCHEMA triapp TO triapp_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA triapp TO triapp_api;

-- 6. A-010: revoke direct access to legacy public mirrors of triapp tables.
DO $$
DECLARE
  tbl record;
BEGIN
  FOR tbl IN
    SELECT c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND EXISTS (
        SELECT 1 FROM pg_class c2
        JOIN pg_namespace n2 ON n2.oid = c2.relnamespace
        WHERE n2.nspname = 'triapp' AND c2.relname = c.relname
      )
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', tbl.table_name);
  END LOOP;
END $$;

-- 7. Replay guard (C-006) + reservation lookup indexes (D-017).
-- If historical duplicates exist this index creation will fail loudly;
-- reconcile duplicates first rather than silently keeping replay risk.
CREATE UNIQUE INDEX IF NOT EXISTS uq_triapp_financial_transactions_replay_guard
  ON triapp.financial_transactions (workspace_id, category, external_ref)
  WHERE external_ref IS NOT NULL
    AND category IN ('refund', 'chargeback', 'gross_sale', 'collected_revenue');

CREATE INDEX IF NOT EXISTS idx_triapp_budget_reservations_status_created
  ON triapp.budget_reservations (status, created_at);
CREATE INDEX IF NOT EXISTS idx_triapp_approval_requests_ws_status
  ON triapp.approval_requests (workspace_id, status, created_at);
