-- expand-contract: expand
-- rollback: retain write restrictions; restoring member write access to
-- commercial/financial evidence requires explicit security review and a
-- later reviewed migration. Append-only triggers stay until that review.
-- Database security priority (2026-12-26): prevent unauthorized checkout,
-- payment, entitlement and financial-evidence modification.
--
-- Extends 20261226100000 (checkout bindings / orders / entitlements) to
-- every server-owned trust input a workspace member (any role, incl.
-- viewer) could previously forge through direct SQL/PostgREST:
-- financial ledger, approvals, webhook receipts, product pricing, budget
-- caps/reservations, subscription entitlements, audit/certification
-- evidence, integration sync state, customer journey state, offers,
-- funnels, delivery records and revenue attribution.
-- Members keep workspace-scoped SELECT; only backend roles write.
-- Latent FOR ALL policies on revenue/quant tables (grant-blocked today)
-- are removed so a future blanket grant cannot reopen member CRUD.
-- enterprise_* tables (created unqualified, landing schema depends on
-- search_path) are locked down wherever they exist.
-- financial_transactions, audit_logs and enterprise_ledger become
-- append-only for every role: corrections are new rows, never edits.
-- Decision (QA P1): append-only deliberately blocks FK cascades from
-- workspaces/projects into evidence rows. Erasure/retention deletion of
-- a workspace with financial/audit evidence requires an owner-reviewed
-- archival procedure first; silent cascade destruction is refused.
-- Decision (QA P1): triapp_api remains grant-only with no RLS policy
-- (deny-all) until provider commissioning; the API must keep using its
-- owner/service_role DATABASE_URL identity. Enabling triapp_api needs a
-- reviewed backend-policy migration, never a blanket grant.

CREATE OR REPLACE FUNCTION triapp.reject_evidence_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'append-only evidence table: % on % is forbidden; record a correcting row instead',
    TG_OP, TG_TABLE_NAME USING ERRCODE = '42501';
END;
$$;

DO $$
DECLARE
  t text;
  r text;
  server_owned text[] := ARRAY[
    'commercial_checkout_bindings', 'orders', 'entitlements',
    'financial_transactions', 'approval_requests', 'webhook_receipts',
    'products', 'budget_policies', 'budget_reservations',
    'subscription_entitlements', 'recurring_subscriptions',
    'audit_logs', 'certification_evidence', 'journey_certifications',
    'integration_sync_mappings', 'customer_profiles',
    'commercial_offers', 'commercial_funnels', 'delivery_records',
    'content_attributions', 'customer_referrals',
    'event_outbox', 'model_usage_logs', 'tool_invocations',
    'sales_proposals', 'execution_traces', 'quality_inspections',
    'hermes_suppressions', 'portfolio_items', 'private_assets',
    'nexus_jobs', 'missions', 'mission_agent_steps',
    'mission_agent_dependencies', 'phone_idempotency_keys',
    'phone_upload_intents', 'hermes_dispatches', 'media_generation_jobs',
    'publication_schedules'
  ];
  latent_all text[] := ARRAY[
    'revenue_businesses', 'revenue_opportunities', 'revenue_research_evidence',
    'digital_product_variants', 'digital_product_bundles',
    'marketplace_connections', 'marketplace_listings', 'revenue_royalties',
    'revenue_payouts', 'revenue_portfolio_entries', 'revenue_campaigns',
    'automation_policies', 'quant_accounts', 'quant_risk_policies',
    'quant_order_intents', 'quant_orders', 'quant_positions',
    'asset_provenance', 'asset_licenses', 'asset_derivatives',
    'kdp_book_projects', 'kdp_book_pages', 'kdp_publication_packages',
    'revenue_qa_results', 'quant_strategies', 'quant_experiments',
    'quant_backtests', 'quant_signals', 'quant_risk_events',
    'quant_market_snapshots'
  ];
  enterprise_tables text[] := ARRAY[
    'enterprise_principals', 'enterprise_requirements', 'enterprise_missions',
    'enterprise_mission_events', 'enterprise_approvals', 'enterprise_inbox',
    'enterprise_outbox', 'enterprise_ledger', 'enterprise_learning'
  ];
  sch text;
  pol record;
BEGIN
  -- 1. Server-owned evidence: SELECT-only member policy, no member writes.
  FOREACH t IN ARRAY server_owned LOOP
    IF to_regclass('triapp.' || t) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE triapp.%I ENABLE ROW LEVEL SECURITY', t);
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'triapp' AND tablename = t AND cmd <> 'SELECT'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON triapp.%I', pol.policyname, t);
    END LOOP;
    EXECUTE format('DROP POLICY IF EXISTS workspace_member_select ON triapp.%I', t);
    EXECUTE format(
      'CREATE POLICY workspace_member_select ON triapp.%I '
      || 'FOR SELECT TO authenticated '
      || 'USING (triapp.is_workspace_member(workspace_id))', t);
    EXECUTE format(
      'REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER '
      || 'ON TABLE triapp.%I FROM PUBLIC', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format(
          'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER '
          || 'ON TABLE triapp.%I FROM %I', t, r);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE SELECT ON TABLE triapp.%I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('GRANT SELECT ON TABLE triapp.%I TO authenticated', t);
    END IF;
  END LOOP;

  -- 2. Latent FOR ALL policies: remove; backend roles keep their grants.
  FOREACH t IN ARRAY latent_all LOOP
    IF to_regclass('triapp.' || t) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE triapp.%I ENABLE ROW LEVEL SECURITY', t);
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'triapp' AND tablename = t AND cmd <> 'SELECT'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON triapp.%I', pol.policyname, t);
    END LOOP;
    EXECUTE format(
      'REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER '
      || 'ON TABLE triapp.%I FROM PUBLIC', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format(
          'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER '
          || 'ON TABLE triapp.%I FROM %I', t, r);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE SELECT ON TABLE triapp.%I FROM anon', t);
    END IF;
  END LOOP;

  -- 3. enterprise_* wherever search_path landed them: backend-only.
  FOREACH t IN ARRAY enterprise_tables LOOP
    FOREACH sch IN ARRAY ARRAY['triapp', 'public'] LOOP
      IF to_regclass(sch || '.' || t) IS NULL THEN
        CONTINUE;
      END IF;
      EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', sch, t);
      EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM PUBLIC', sch, t);
      FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
          EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM %I', sch, t, r);
        END IF;
      END LOOP;
      FOREACH r IN ARRAY ARRAY['service_role', 'triapp_api'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
          EXECUTE format(
            'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.%I TO %I',
            sch, t, r);
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;

  -- 4. Append-only evidence: no UPDATE/DELETE/TRUNCATE for any role.
  FOREACH t IN ARRAY ARRAY['financial_transactions', 'audit_logs'] LOOP
    IF to_regclass('triapp.' || t) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format(
      'DROP TRIGGER IF EXISTS %I ON triapp.%I',
      t || '_append_only', t);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON triapp.%I '
      || 'FOR EACH ROW EXECUTE FUNCTION triapp.reject_evidence_mutation()',
      t || '_append_only', t);
    EXECUTE format(
      'DROP TRIGGER IF EXISTS %I ON triapp.%I',
      t || '_append_only_truncate', t);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE TRUNCATE ON triapp.%I '
      || 'FOR EACH STATEMENT EXECUTE FUNCTION triapp.reject_evidence_mutation()',
      t || '_append_only_truncate', t);
  END LOOP;

  FOREACH sch IN ARRAY ARRAY['triapp', 'public'] LOOP
    IF to_regclass(sch || '.enterprise_ledger') IS NOT NULL THEN
      EXECUTE format(
        'DROP TRIGGER IF EXISTS enterprise_ledger_append_only ON %I.enterprise_ledger', sch);
      EXECUTE format(
        'CREATE TRIGGER enterprise_ledger_append_only '
        || 'BEFORE UPDATE OR DELETE ON %I.enterprise_ledger '
        || 'FOR EACH ROW EXECUTE FUNCTION triapp.reject_evidence_mutation()', sch);
      EXECUTE format(
        'DROP TRIGGER IF EXISTS enterprise_ledger_append_only_truncate ON %I.enterprise_ledger', sch);
      EXECUTE format(
        'CREATE TRIGGER enterprise_ledger_append_only_truncate '
        || 'BEFORE TRUNCATE ON %I.enterprise_ledger '
        || 'FOR EACH STATEMENT EXECUTE FUNCTION triapp.reject_evidence_mutation()', sch);
    END IF;
  END LOOP;
END $$;
