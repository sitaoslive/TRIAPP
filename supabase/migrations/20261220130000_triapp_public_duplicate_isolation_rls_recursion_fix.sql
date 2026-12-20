-- ============================================================================
-- Migration 20261220130000: A-010 public-duplicate isolation + RLS recursion
-- fix + A-020 storage/realtime fail-closed guards.
-- Forward-only, non-destructive, idempotent: NO table/column/row drops.
-- Safe to re-run (verified by scripts/phase2-db-pg-verify.mjs on ephemeral
-- PostgreSQL: applied, then re-applied twice).
--
-- Why (evidence, ephemeral PG 19, migrations 000001-20261220120000):
--   Authenticated queries against triapp.projects failed with
--   "infinite recursion detected in policy for relation
--   workspace_memberships": every workspace policy subqueries
--   workspace_memberships, whose own policy subqueries itself. RLS was
--   fail-closed but unusable for the `authenticated` role. Legacy
--   *_member_select policies (permissive, OR-ed) have the same defect.
--
-- What this does:
--  1. triapp.is_workspace_member(): SECURITY DEFINER membership check with
--     empty search_path. Runs as the migration owner, so the membership
--     lookup bypasses RLS on workspace_memberships and cannot recurse.
--     auth.uid() still resolves from the caller's JWT claims.
--  2. Replaces ALL triapp policies with one canonical set:
--       - workspace_id tables: one workspace_member_all policy via the
--         helper (lex_* additionally owner-only, C-016);
--       - workspaces: member SELECT / owner UPDATE via the helper;
--       - workspace_memberships: self-or-member SELECT via the helper;
--       - global tables (no workspace_id: emergency_controls,
--         feature_flags, mcp_servers, model_registry, prepaid_wallets):
--         RLS on, no authenticated policy, no anon/authenticated grants
--         (server-side role only; supersedes model_registry_auth_select,
--         whose grant migration 000024 already revoked).
--     Grants re-asserted least-privilege (anon: nothing; authenticated:
--     SELECT/INSERT/UPDATE on workspace tables; service_role/triapp_api:
--     SELECT/INSERT/UPDATE/DELETE). NOTE: service_role bypasses RLS by
--     design in Supabase; the API must keep enforcing workspace access in
--     code and prefer the NOBYPASSRLS triapp_api role (C-009).
--  3. A-010: legacy public.* mirrors of triapp tables (18 tables from
--     migrations 000001/000002) are NOT dropped (destructive; needs owner
--     approval + data reconciliation, see supabase/PHASE2_DB_RUNBOOK.md).
--     Instead: RLS enabled with no policy (deny for non-owner roles),
--     ALL revoked from PUBLIC/anon/authenticated, and a legacy comment
--     stamped where none exists. triapp.* is the only readable copy.
--  4. triapp.public_duplicate_inventory view (security_invoker, granted
--     only to service_role/triapp_api when present): live inventory of the
--     public mirrors for the owner-approved reconciliation/drop decision.
--  5. A-020 guards, no-ops when the platform schemas are absent:
--       - any storage bucket named triapp% is forced private;
--       - realtime publication membership for triapp tables is reported
--         via NOTICE only (declared non-use; SSE /v1/events/stream is the
--         canonical event channel; nothing is altered here).
--
-- Prerequisite: Supabase `auth` schema with auth.uid() (present on
-- Supabase; the ephemeral verifier stubs it). Roles anon/authenticated/
-- service_role are used only when they exist.
-- ============================================================================

-- 1. Recursion-free membership helper --------------------------------------
CREATE OR REPLACE FUNCTION triapp.is_workspace_member(
  p_workspace_id text,
  p_require_owner boolean DEFAULT false
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM triapp.workspace_memberships wm
    WHERE wm.workspace_id = p_workspace_id
      AND wm.user_id = (SELECT auth.uid())::text
      AND (NOT p_require_owner OR wm.role = 'owner')
  )
$$;

DO $$
DECLARE
  r text;
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION triapp.is_workspace_member(text, boolean) FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['authenticated', 'service_role', 'triapp_api'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION triapp.is_workspace_member(text, boolean) TO %I', r);
    END IF;
  END LOOP;
END $$;

-- 2. Canonical policy set ----------------------------------------------------
DO $$
DECLARE
  pol record;
  tbl record;
  has_ws boolean;
  is_lex boolean;
  has_anon boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon');
  has_auth boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated');
  has_svc boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role');
  has_api boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'triapp_api');
BEGIN
  -- Drop every existing triapp policy (legacy *_member_select included);
  -- the canonical set below is recreated in the same transaction.
  FOR pol IN
    SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'triapp'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON triapp.%I', pol.policyname, pol.tablename);
  END LOOP;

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

    IF tbl.table_name = 'workspaces' THEN
      EXECUTE 'CREATE POLICY workspaces_member_select ON triapp.workspaces '
        || 'FOR SELECT TO authenticated '
        || 'USING (triapp.is_workspace_member(id))';
      EXECUTE 'CREATE POLICY workspaces_owner_update ON triapp.workspaces '
        || 'FOR UPDATE TO authenticated '
        || 'USING (triapp.is_workspace_member(id, true)) '
        || 'WITH CHECK (triapp.is_workspace_member(id, true))';
      IF has_anon THEN
        EXECUTE 'REVOKE ALL ON TABLE triapp.workspaces FROM anon';
      END IF;
      IF has_auth THEN
        EXECUTE 'REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE triapp.workspaces FROM authenticated';
        EXECUTE 'GRANT SELECT, UPDATE ON TABLE triapp.workspaces TO authenticated';
      END IF;
    ELSIF tbl.table_name = 'workspace_memberships' THEN
      EXECUTE 'CREATE POLICY memberships_self_or_member_select ON triapp.workspace_memberships '
        || 'FOR SELECT TO authenticated '
        || 'USING (user_id = (SELECT auth.uid())::text '
        || 'OR triapp.is_workspace_member(workspace_id))';
      IF has_anon THEN
        EXECUTE 'REVOKE ALL ON TABLE triapp.workspace_memberships FROM anon';
      END IF;
      IF has_auth THEN
        EXECUTE 'REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE triapp.workspace_memberships FROM authenticated';
        EXECUTE 'GRANT SELECT ON TABLE triapp.workspace_memberships TO authenticated';
      END IF;
    ELSIF has_ws THEN
      is_lex := tbl.table_name LIKE 'lex\_%';
      EXECUTE format(
        'CREATE POLICY workspace_member_all ON triapp.%I FOR ALL TO authenticated '
        || 'USING (triapp.is_workspace_member(workspace_id, %L)) '
        || 'WITH CHECK (triapp.is_workspace_member(workspace_id, %L))',
        tbl.table_name, is_lex, is_lex);
      IF has_anon THEN
        EXECUTE format('REVOKE ALL ON TABLE triapp.%I FROM anon', tbl.table_name);
      END IF;
      IF has_auth THEN
        EXECUTE format(
          'REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE triapp.%I FROM authenticated',
          tbl.table_name);
        EXECUTE format(
          'GRANT SELECT, INSERT, UPDATE ON TABLE triapp.%I TO authenticated', tbl.table_name);
      END IF;
    ELSE
      -- Global/platform state: server-side role only, fail-closed.
      IF has_anon THEN
        EXECUTE format('REVOKE ALL ON TABLE triapp.%I FROM anon', tbl.table_name);
      END IF;
      IF has_auth THEN
        EXECUTE format('REVOKE ALL ON TABLE triapp.%I FROM authenticated', tbl.table_name);
      END IF;
    END IF;

    IF has_svc THEN
      EXECUTE format('REVOKE ALL ON TABLE triapp.%I FROM service_role', tbl.table_name);
      EXECUTE format(
        'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.%I TO service_role',
        tbl.table_name);
    END IF;
    IF has_api THEN
      EXECUTE format(
        'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.%I TO triapp_api',
        tbl.table_name);
    END IF;
  END LOOP;
END $$;

-- 3. A-010: isolate legacy public mirrors (no drops) -------------------------
DO $$
DECLARE
  tbl record;
  has_anon boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon');
  has_auth boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated');
  mirror_count integer := 0;
BEGIN
  FOR tbl IN
    SELECT c.relname AS table_name, c.oid AS table_oid
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND EXISTS (
        SELECT 1 FROM pg_class c2
        JOIN pg_namespace n2 ON n2.oid = c2.relnamespace
        WHERE n2.nspname = 'triapp' AND c2.relname = c.relname AND c2.relkind = 'r'
      )
  LOOP
    mirror_count := mirror_count + 1;
    -- RLS with no policy: deny for every non-owner, non-BYPASSRLS role.
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl.table_name);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', tbl.table_name);
    IF has_anon THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', tbl.table_name);
    END IF;
    IF has_auth THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', tbl.table_name);
    END IF;
    IF obj_description(tbl.table_oid, 'pg_class') IS NULL THEN
      EXECUTE format(
        'COMMENT ON TABLE public.%I IS %L', tbl.table_name,
        'LEGACY DUPLICATE (A-010): canonical table is triapp.' || tbl.table_name
        || '. Do not read/write. Drop pending owner approval + data reconciliation '
        || '(supabase/PHASE2_DB_RUNBOOK.md).');
    END IF;
  END LOOP;
  RAISE NOTICE 'A-010: % legacy public mirror table(s) isolated (RLS deny + grants revoked, no drops)', mirror_count;
END $$;

-- 4. Inventory view for the owner reconciliation decision --------------------
CREATE OR REPLACE VIEW triapp.public_duplicate_inventory
WITH (security_invoker = true) AS
SELECT
  c.relname AS table_name,
  'public'::text AS legacy_schema,
  'triapp'::text AS canonical_schema,
  NULLIF(c.reltuples, -1)::bigint AS legacy_estimated_rows,
  c.relrowsecurity AS legacy_rls_enabled,
  (SELECT count(*) FROM pg_policies p
    WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS legacy_policy_count,
  CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       THEN has_table_privilege('anon', c.oid, 'SELECT') ELSE false END AS anon_can_select,
  CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
       THEN has_table_privilege('authenticated', c.oid, 'SELECT') ELSE false END AS authenticated_can_select,
  obj_description(c.oid, 'pg_class') AS legacy_comment
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r'
  AND EXISTS (
    SELECT 1 FROM pg_class c2
    JOIN pg_namespace n2 ON n2.oid = c2.relnamespace
    WHERE n2.nspname = 'triapp' AND c2.relname = c.relname AND c2.relkind = 'r'
  );

DO $$
DECLARE
  r text;
BEGIN
  EXECUTE 'REVOKE ALL ON TABLE triapp.public_duplicate_inventory FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE triapp.public_duplicate_inventory FROM %I', r);
    END IF;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['service_role', 'triapp_api'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT ON TABLE triapp.public_duplicate_inventory TO %I', r);
    END IF;
  END LOOP;
END $$;

-- 5. A-020 fail-closed guards (no-op when platform schemas absent) -----------
DO $$
DECLARE
  forced integer;
  realtime_tables integer;
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    EXECUTE 'UPDATE storage.buckets SET public = false '
      || 'WHERE id LIKE ''triapp%'' AND public IS DISTINCT FROM false';
    GET DIAGNOSTICS forced = ROW_COUNT;
    RAISE NOTICE 'A-020: % triapp storage bucket(s) forced private', forced;
  ELSE
    RAISE NOTICE 'A-020: storage.buckets absent; storage guard no-op (adapter stays fail-closed until configured)';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    SELECT count(*) INTO realtime_tables
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'triapp';
    RAISE NOTICE 'A-020: % triapp table(s) in supabase_realtime publication (declared non-use; not altered)', realtime_tables;
  ELSE
    RAISE NOTICE 'A-020: supabase_realtime publication absent; realtime declared non-use (SSE canonical)';
  END IF;
END $$;
