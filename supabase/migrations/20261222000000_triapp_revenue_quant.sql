-- Migration 20261222000000: TRINITY Revenue Engine + TRINITY QUANT data layer.
-- Expand-only, non-destructive, idempotent. Extends existing products/orders/
-- entitlements/financial_transactions/approval_requests/audit_logs/private_assets;
-- no second ledger, no duplicate commerce tables.
-- expand-contract: expand
-- rollback: previous app ignores new tables; removal is later owner-approved contract step.
-- RLS: workspace-member scoped (phase-3 pattern), no permissive policies, anon revoked.

CREATE TABLE IF NOT EXISTS triapp.revenue_businesses (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  business_type text NOT NULL, brand_code text NOT NULL, name text NOT NULL, status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','emergency_stopped','archived')), automation_mode text NOT NULL DEFAULT 'supervised' CHECK (automation_mode IN ('supervised','controlled','advanced')), daily_spend_limit_minor bigint NOT NULL DEFAULT 0 CHECK (daily_spend_limit_minor >= 0), monthly_budget_minor bigint NOT NULL DEFAULT 0 CHECK (monthly_budget_minor >= 0), currency text NOT NULL DEFAULT 'USD', snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_businesses_workspace ON triapp.revenue_businesses (workspace_id);
ALTER TABLE triapp.revenue_businesses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.revenue_businesses;
CREATE POLICY workspace_member_all ON triapp.revenue_businesses FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_businesses.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_businesses.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.revenue_opportunities (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  business_id text REFERENCES triapp.revenue_businesses(id) ON DELETE SET NULL, title text NOT NULL, score_bps integer CHECK (score_bps BETWEEN 0 AND 10000), decision text NOT NULL DEFAULT 'insufficient_evidence' CHECK (decision IN ('insufficient_evidence','rejected_compliance','rejected_budget','candidate','approved','rejected')), evidence jsonb NOT NULL DEFAULT '[]'::jsonb, scenarios jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_opportunities_workspace ON triapp.revenue_opportunities (workspace_id);
ALTER TABLE triapp.revenue_opportunities ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.revenue_opportunities;
CREATE POLICY workspace_member_all ON triapp.revenue_opportunities FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_opportunities.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_opportunities.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.revenue_research_evidence (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  opportunity_id text REFERENCES triapp.revenue_opportunities(id) ON DELETE CASCADE, source text NOT NULL, retrieved_at timestamptz NOT NULL, confidence_bps integer NOT NULL CHECK (confidence_bps BETWEEN 0 AND 10000), claim text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_research_evidence_workspace ON triapp.revenue_research_evidence (workspace_id);
ALTER TABLE triapp.revenue_research_evidence ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.revenue_research_evidence;
CREATE POLICY workspace_member_all ON triapp.revenue_research_evidence FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_research_evidence.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_research_evidence.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.asset_provenance (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  private_asset_id text, business_id text REFERENCES triapp.revenue_businesses(id) ON DELETE SET NULL, provider text, model text, generated_at timestamptz, commercial_rights text NOT NULL DEFAULT 'unknown' CHECK (commercial_rights IN ('unknown','restricted','commercial_allowed','owner_created')), is_sample boolean NOT NULL DEFAULT false, evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_asset_provenance_workspace ON triapp.asset_provenance (workspace_id);
ALTER TABLE triapp.asset_provenance ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.asset_provenance;
CREATE POLICY workspace_member_all ON triapp.asset_provenance FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = asset_provenance.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = asset_provenance.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.asset_licenses (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  asset_id text NOT NULL REFERENCES triapp.asset_provenance(id) ON DELETE CASCADE, tier text NOT NULL, terms text NOT NULL, price_minor bigint NOT NULL DEFAULT 0 CHECK (price_minor >= 0), currency text NOT NULL DEFAULT 'USD',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_asset_licenses_workspace ON triapp.asset_licenses (workspace_id);
ALTER TABLE triapp.asset_licenses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.asset_licenses;
CREATE POLICY workspace_member_all ON triapp.asset_licenses FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = asset_licenses.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = asset_licenses.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.asset_derivatives (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  parent_asset_id text NOT NULL REFERENCES triapp.asset_provenance(id) ON DELETE CASCADE, child_asset_id text NOT NULL REFERENCES triapp.asset_provenance(id) ON DELETE CASCADE, derivative_kind text NOT NULL, UNIQUE (parent_asset_id, child_asset_id, derivative_kind),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_asset_derivatives_workspace ON triapp.asset_derivatives (workspace_id);
ALTER TABLE triapp.asset_derivatives ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.asset_derivatives;
CREATE POLICY workspace_member_all ON triapp.asset_derivatives FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = asset_derivatives.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = asset_derivatives.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.kdp_book_projects (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  business_id text REFERENCES triapp.revenue_businesses(id) ON DELETE SET NULL, title text NOT NULL, category text NOT NULL, stage text NOT NULL DEFAULT 'opportunity', spec jsonb NOT NULL DEFAULT '{}'::jsonb, asin text, isbn text, listing_url text, snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_kdp_book_projects_workspace ON triapp.kdp_book_projects (workspace_id);
ALTER TABLE triapp.kdp_book_projects ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.kdp_book_projects;
CREATE POLICY workspace_member_all ON triapp.kdp_book_projects FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = kdp_book_projects.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = kdp_book_projects.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.kdp_book_pages (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  project_id text NOT NULL REFERENCES triapp.kdp_book_projects(id) ON DELETE CASCADE, page_number integer NOT NULL CHECK (page_number > 0), kind text NOT NULL, asset_id text REFERENCES triapp.asset_provenance(id) ON DELETE SET NULL, qa_status text NOT NULL DEFAULT 'pending' CHECK (qa_status IN ('pending','passed','rejected')), UNIQUE (project_id, page_number),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_kdp_book_pages_workspace ON triapp.kdp_book_pages (workspace_id);
ALTER TABLE triapp.kdp_book_pages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.kdp_book_pages;
CREATE POLICY workspace_member_all ON triapp.kdp_book_pages FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = kdp_book_pages.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = kdp_book_pages.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.kdp_publication_packages (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  project_id text NOT NULL REFERENCES triapp.kdp_book_projects(id) ON DELETE CASCADE, manifest jsonb NOT NULL, manifest_sha256 text NOT NULL, checklist jsonb NOT NULL DEFAULT '[]'::jsonb, status text NOT NULL DEFAULT 'manual_required' CHECK (status IN ('manual_required','owner_submitted','confirmed','rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_kdp_publication_packages_workspace ON triapp.kdp_publication_packages (workspace_id);
ALTER TABLE triapp.kdp_publication_packages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.kdp_publication_packages;
CREATE POLICY workspace_member_all ON triapp.kdp_publication_packages FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = kdp_publication_packages.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = kdp_publication_packages.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.digital_product_variants (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  product_id text NOT NULL REFERENCES triapp.products(id) ON DELETE CASCADE, business_id text REFERENCES triapp.revenue_businesses(id) ON DELETE SET NULL, sku text NOT NULL, format text NOT NULL, price_minor bigint NOT NULL DEFAULT 0 CHECK (price_minor >= 0), currency text NOT NULL DEFAULT 'USD', file_sha256 text, version text NOT NULL DEFAULT '1.0.0', UNIQUE (workspace_id, sku),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_digital_product_variants_workspace ON triapp.digital_product_variants (workspace_id);
ALTER TABLE triapp.digital_product_variants ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.digital_product_variants;
CREATE POLICY workspace_member_all ON triapp.digital_product_variants FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = digital_product_variants.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = digital_product_variants.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.digital_product_bundles (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  business_id text REFERENCES triapp.revenue_businesses(id) ON DELETE SET NULL, name text NOT NULL, discount_bps integer NOT NULL DEFAULT 0 CHECK (discount_bps BETWEEN 0 AND 10000), snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_digital_product_bundles_workspace ON triapp.digital_product_bundles (workspace_id);
ALTER TABLE triapp.digital_product_bundles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.digital_product_bundles;
CREATE POLICY workspace_member_all ON triapp.digital_product_bundles FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = digital_product_bundles.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = digital_product_bundles.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.marketplace_connections (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  business_id text REFERENCES triapp.revenue_businesses(id) ON DELETE SET NULL, marketplace text NOT NULL CHECK (marketplace IN ('kdp','etsy','gumroad','payhip','shopify','own_store','printful','printify','framer','affiliates')), state text NOT NULL DEFAULT 'not_configured' CHECK (state IN ('not_configured','authorization_required','connected','read_only','manual_required','sandbox_verified','production_verified','error','restricted')), evidence jsonb NOT NULL DEFAULT '{}'::jsonb, UNIQUE (workspace_id, marketplace, business_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_marketplace_connections_workspace ON triapp.marketplace_connections (workspace_id);
ALTER TABLE triapp.marketplace_connections ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.marketplace_connections;
CREATE POLICY workspace_member_all ON triapp.marketplace_connections FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = marketplace_connections.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = marketplace_connections.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.marketplace_listings (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  connection_id text REFERENCES triapp.marketplace_connections(id) ON DELETE SET NULL, business_id text REFERENCES triapp.revenue_businesses(id) ON DELETE SET NULL, product_ref text NOT NULL, external_id text, status text NOT NULL DEFAULT 'prepared', listing_hash text NOT NULL, UNIQUE (workspace_id, listing_hash),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_marketplace_listings_workspace ON triapp.marketplace_listings (workspace_id);
ALTER TABLE triapp.marketplace_listings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.marketplace_listings;
CREATE POLICY workspace_member_all ON triapp.marketplace_listings FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = marketplace_listings.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = marketplace_listings.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.revenue_royalties (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  business_id text REFERENCES triapp.revenue_businesses(id) ON DELETE SET NULL, marketplace text NOT NULL, asin text, period text NOT NULL, units integer NOT NULL DEFAULT 0 CHECK (units >= 0), royalty_minor bigint NOT NULL DEFAULT 0, currency text NOT NULL DEFAULT 'USD', idempotency_key text NOT NULL, UNIQUE (workspace_id, idempotency_key),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_royalties_workspace ON triapp.revenue_royalties (workspace_id);
ALTER TABLE triapp.revenue_royalties ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.revenue_royalties;
CREATE POLICY workspace_member_all ON triapp.revenue_royalties FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_royalties.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_royalties.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.revenue_payouts (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  business_id text REFERENCES triapp.revenue_businesses(id) ON DELETE SET NULL, marketplace text NOT NULL, amount_minor bigint NOT NULL, currency text NOT NULL DEFAULT 'USD', status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','received','failed')), idempotency_key text NOT NULL, UNIQUE (workspace_id, idempotency_key),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_payouts_workspace ON triapp.revenue_payouts (workspace_id);
ALTER TABLE triapp.revenue_payouts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.revenue_payouts;
CREATE POLICY workspace_member_all ON triapp.revenue_payouts FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_payouts.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_payouts.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.revenue_portfolio_entries (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  business_id text REFERENCES triapp.revenue_businesses(id) ON DELETE SET NULL, kind text NOT NULL, amount_minor bigint NOT NULL, currency text NOT NULL DEFAULT 'USD', marketplace text, product_ref text, period_month text NOT NULL, is_forecast boolean NOT NULL DEFAULT false, idempotency_key text NOT NULL, UNIQUE (workspace_id, idempotency_key),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_portfolio_entries_workspace ON triapp.revenue_portfolio_entries (workspace_id);
ALTER TABLE triapp.revenue_portfolio_entries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.revenue_portfolio_entries;
CREATE POLICY workspace_member_all ON triapp.revenue_portfolio_entries FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_portfolio_entries.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_portfolio_entries.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.revenue_campaigns (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  business_id text REFERENCES triapp.revenue_businesses(id) ON DELETE SET NULL, name text NOT NULL, channel text NOT NULL, status text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared','approved','published','rejected')), approval_id text, snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_campaigns_workspace ON triapp.revenue_campaigns (workspace_id);
ALTER TABLE triapp.revenue_campaigns ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.revenue_campaigns;
CREATE POLICY workspace_member_all ON triapp.revenue_campaigns FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_campaigns.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_campaigns.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.automation_policies (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  business_id text REFERENCES triapp.revenue_businesses(id) ON DELETE CASCADE, mode text NOT NULL DEFAULT 'supervised' CHECK (mode IN ('supervised','controlled','advanced')), daily_spend_limit_minor bigint NOT NULL DEFAULT 0 CHECK (daily_spend_limit_minor >= 0), publication_allowed boolean NOT NULL DEFAULT false, snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_automation_policies_workspace ON triapp.automation_policies (workspace_id);
ALTER TABLE triapp.automation_policies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.automation_policies;
CREATE POLICY workspace_member_all ON triapp.automation_policies FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = automation_policies.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = automation_policies.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.revenue_qa_results (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  subject_ref text NOT NULL, check_kind text NOT NULL, passed boolean NOT NULL, evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_qa_results_workspace ON triapp.revenue_qa_results (workspace_id);
ALTER TABLE triapp.revenue_qa_results ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.revenue_qa_results;
CREATE POLICY workspace_member_all ON triapp.revenue_qa_results FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_qa_results.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revenue_qa_results.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.quant_accounts (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  name text NOT NULL, environment text NOT NULL DEFAULT 'paper' CHECK (environment IN ('paper','live')), mode text NOT NULL DEFAULT 'paper' CHECK (mode IN ('research','backtest','paper','shadow','restricted_live')), live_authorized boolean NOT NULL DEFAULT false, certification_expires_at timestamptz, status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','killed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_accounts_workspace ON triapp.quant_accounts (workspace_id);
ALTER TABLE triapp.quant_accounts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.quant_accounts;
CREATE POLICY workspace_member_all ON triapp.quant_accounts FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_accounts.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_accounts.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.quant_strategies (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  code text NOT NULL, version text NOT NULL, methodology text NOT NULL, params jsonb NOT NULL DEFAULT '{}'::jsonb, certification_status text NOT NULL DEFAULT 'research' CHECK (certification_status IN ('research','backtested','paper','certified','rejected')), UNIQUE (workspace_id, code, version),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_strategies_workspace ON triapp.quant_strategies (workspace_id);
ALTER TABLE triapp.quant_strategies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.quant_strategies;
CREATE POLICY workspace_member_all ON triapp.quant_strategies FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_strategies.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_strategies.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.quant_experiments (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  strategy_id text REFERENCES triapp.quant_strategies(id) ON DELETE SET NULL, dataset_fingerprint text NOT NULL, code_version text NOT NULL, params jsonb NOT NULL DEFAULT '{}'::jsonb, seed bigint NOT NULL DEFAULT 0, assumptions jsonb NOT NULL DEFAULT '{}'::jsonb, results jsonb NOT NULL DEFAULT '{}'::jsonb, certified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_experiments_workspace ON triapp.quant_experiments (workspace_id);
ALTER TABLE triapp.quant_experiments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.quant_experiments;
CREATE POLICY workspace_member_all ON triapp.quant_experiments FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_experiments.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_experiments.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.quant_backtests (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  experiment_id text REFERENCES triapp.quant_experiments(id) ON DELETE CASCADE, metrics jsonb NOT NULL DEFAULT '{}'::jsonb, is_simulated boolean NOT NULL DEFAULT true CHECK (is_simulated = true),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_backtests_workspace ON triapp.quant_backtests (workspace_id);
ALTER TABLE triapp.quant_backtests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.quant_backtests;
CREATE POLICY workspace_member_all ON triapp.quant_backtests FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_backtests.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_backtests.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.quant_signals (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  strategy_id text REFERENCES triapp.quant_strategies(id) ON DELETE SET NULL, symbol text NOT NULL, side text NOT NULL CHECK (side IN ('buy','sell','hold')), data_timestamp timestamptz NOT NULL, payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_signals_workspace ON triapp.quant_signals (workspace_id);
ALTER TABLE triapp.quant_signals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.quant_signals;
CREATE POLICY workspace_member_all ON triapp.quant_signals FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_signals.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_signals.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.quant_risk_policies (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  account_id text REFERENCES triapp.quant_accounts(id) ON DELETE CASCADE, limits jsonb NOT NULL DEFAULT '{}'::jsonb, leverage_allowed boolean NOT NULL DEFAULT false CHECK (leverage_allowed = false), short_allowed boolean NOT NULL DEFAULT false CHECK (short_allowed = false), derivatives_allowed boolean NOT NULL DEFAULT false CHECK (derivatives_allowed = false),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_risk_policies_workspace ON triapp.quant_risk_policies (workspace_id);
ALTER TABLE triapp.quant_risk_policies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.quant_risk_policies;
CREATE POLICY workspace_member_all ON triapp.quant_risk_policies FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_risk_policies.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_risk_policies.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.quant_order_intents (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  account_id text REFERENCES triapp.quant_accounts(id) ON DELETE SET NULL, strategy_id text REFERENCES triapp.quant_strategies(id) ON DELETE SET NULL, symbol text NOT NULL, side text NOT NULL CHECK (side IN ('buy','sell')), quantity numeric NOT NULL CHECK (quantity > 0), environment text NOT NULL DEFAULT 'paper' CHECK (environment IN ('paper','live')), status text NOT NULL DEFAULT 'proposed', idempotency_key text NOT NULL, risk_decision jsonb NOT NULL DEFAULT '{}'::jsonb, UNIQUE (workspace_id, idempotency_key),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_order_intents_workspace ON triapp.quant_order_intents (workspace_id);
ALTER TABLE triapp.quant_order_intents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.quant_order_intents;
CREATE POLICY workspace_member_all ON triapp.quant_order_intents FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_order_intents.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_order_intents.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.quant_orders (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  intent_id text REFERENCES triapp.quant_order_intents(id) ON DELETE SET NULL, broker_ref text, status text NOT NULL DEFAULT 'submitted', filled_quantity numeric NOT NULL DEFAULT 0 CHECK (filled_quantity >= 0), avg_fill_price_minor bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_orders_workspace ON triapp.quant_orders (workspace_id);
ALTER TABLE triapp.quant_orders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.quant_orders;
CREATE POLICY workspace_member_all ON triapp.quant_orders FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_orders.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_orders.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.quant_positions (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  account_id text REFERENCES triapp.quant_accounts(id) ON DELETE CASCADE, symbol text NOT NULL, quantity numeric NOT NULL DEFAULT 0, environment text NOT NULL DEFAULT 'paper' CHECK (environment IN ('paper','live')), UNIQUE (workspace_id, account_id, symbol, environment),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_positions_workspace ON triapp.quant_positions (workspace_id);
ALTER TABLE triapp.quant_positions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.quant_positions;
CREATE POLICY workspace_member_all ON triapp.quant_positions FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_positions.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_positions.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.quant_risk_events (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  account_id text REFERENCES triapp.quant_accounts(id) ON DELETE SET NULL, kind text NOT NULL, detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_risk_events_workspace ON triapp.quant_risk_events (workspace_id);
ALTER TABLE triapp.quant_risk_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.quant_risk_events;
CREATE POLICY workspace_member_all ON triapp.quant_risk_events FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_risk_events.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_risk_events.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

CREATE TABLE IF NOT EXISTS triapp.quant_market_snapshots (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  symbol text NOT NULL, source text NOT NULL, data_timestamp timestamptz NOT NULL, bars jsonb NOT NULL DEFAULT '[]'::jsonb, provenance jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_market_snapshots_workspace ON triapp.quant_market_snapshots (workspace_id);
ALTER TABLE triapp.quant_market_snapshots ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_member_all ON triapp.quant_market_snapshots;
CREATE POLICY workspace_member_all ON triapp.quant_market_snapshots FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_market_snapshots.workspace_id AND wm.user_id = (SELECT auth.uid())::text)) WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = quant_market_snapshots.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DO $$
DECLARE r text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['revenue_businesses','revenue_opportunities','revenue_research_evidence','asset_provenance','asset_licenses','asset_derivatives','kdp_book_projects','kdp_book_pages','kdp_publication_packages','digital_product_variants','digital_product_bundles','marketplace_connections','marketplace_listings','revenue_royalties','revenue_payouts','revenue_portfolio_entries','revenue_campaigns','automation_policies','revenue_qa_results','quant_accounts','quant_strategies','quant_experiments','quant_backtests','quant_signals','quant_risk_policies','quant_order_intents','quant_orders','quant_positions','quant_risk_events','quant_market_snapshots'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE triapp.%I FROM PUBLIC', t);
    FOREACH r IN ARRAY ARRAY['anon'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON TABLE triapp.%I FROM %I', t, r);
      END IF;
    END LOOP;
    FOREACH r IN ARRAY ARRAY['service_role','triapp_api'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.%I TO %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
