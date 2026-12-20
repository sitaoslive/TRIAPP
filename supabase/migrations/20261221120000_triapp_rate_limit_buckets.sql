-- ============================================================================
-- Migration 20261221120000 (PHASE3-B): A-019 shared rate-limit buckets +
-- A-010 inventory view enrichment. Expand-only, non-destructive, idempotent.
-- expand-contract: expand
-- rollback: previous app code ignores triapp.rate_limit_buckets and the
--   added view columns; no contract step is needed to roll back the app.
--   Removing the table/view columns is a later owner-approved contract step.
--
-- A-019: one row per rate-limit bucket key, updated atomically with
-- INSERT ... ON CONFLICT DO UPDATE (see PostgresRateLimitStore), so the
-- limit is consistent across API instances instead of per-process.
-- Global/platform state: RLS enabled, no authenticated/anon policy or
-- grants (server-side role only, same class as prepaid_wallets).
-- ============================================================================

CREATE TABLE IF NOT EXISTS triapp.rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY,
  hit_count INTEGER NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
  window_reset_at_ms BIGINT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_rate_limit_buckets_reset
  ON triapp.rate_limit_buckets (window_reset_at_ms);

ALTER TABLE triapp.rate_limit_buckets ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  r text;
BEGIN
  EXECUTE 'REVOKE ALL ON TABLE triapp.rate_limit_buckets FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE triapp.rate_limit_buckets FROM %I', r);
    END IF;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['service_role', 'triapp_api'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format(
        'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.rate_limit_buckets TO %I', r);
    END IF;
  END LOOP;
END $$;

COMMENT ON TABLE triapp.rate_limit_buckets IS
  'A-019 shared fixed-window rate-limit buckets (server-side only). '
  'Expired rows are pruned opportunistically; correctness never depends on pruning.';

-- A-010: enrich the reconciliation inventory (canonical-side estimates and
-- column counts appended; existing columns keep name/order for consumers).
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
  obj_description(c.oid, 'pg_class') AS legacy_comment,
  NULLIF(c2.reltuples, -1)::bigint AS canonical_estimated_rows,
  (SELECT count(*) FROM information_schema.columns ic
    WHERE ic.table_schema = 'public' AND ic.table_name = c.relname) AS legacy_column_count,
  (SELECT count(*) FROM information_schema.columns ic
    WHERE ic.table_schema = 'triapp' AND ic.table_name = c.relname) AS canonical_column_count
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_class c2 ON c2.relname = c.relname AND c2.relkind = 'r'
JOIN pg_namespace n2 ON n2.oid = c2.relnamespace AND n2.nspname = 'triapp'
WHERE n.nspname = 'public' AND c.relkind = 'r';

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
