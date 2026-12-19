-- Migration 000015: Autonomous Client Acquisition, Creative Sales & Recurring Revenue Factory (Section 57)
CREATE TABLE IF NOT EXISTS triapp.prospect_businesses (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  business_name TEXT NOT NULL,
  canonical_domain TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT 'CO',
  market_category TEXT NOT NULL,
  contact_channel TEXT,
  source_provenance TEXT NOT NULL,
  qualification_score INTEGER NOT NULL DEFAULT 0 CHECK (qualification_score BETWEEN 0 AND 100),
  qualification_tier TEXT NOT NULL DEFAULT 'C' CHECK (qualification_tier IN ('A', 'B', 'C', 'DISQUALIFIED')),
  disqualifier_reason TEXT,
  score_breakdown_json TEXT NOT NULL DEFAULT '{}',
  suppressed BOOLEAN NOT NULL DEFAULT FALSE,
  stage TEXT NOT NULL DEFAULT 'Discovered',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, canonical_domain)
);

CREATE TABLE IF NOT EXISTS triapp.creative_previews (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  prospect_id TEXT NOT NULL REFERENCES triapp.prospect_businesses(id) ON DELETE CASCADE,
  preview_type TEXT NOT NULL CHECK (preview_type IN ('product_hero', 'visual_campaign', 'storyboard', 'brand_diagnosis')),
  estimated_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_cents >= 0),
  expected_contribution_cents INTEGER NOT NULL DEFAULT 0,
  sentinel_score INTEGER NOT NULL DEFAULT 0 CHECK (sentinel_score BETWEEN 0 AND 100),
  sentinel_certified BOOLEAN NOT NULL DEFAULT FALSE,
  hard_failure_reason TEXT,
  private_asset_id TEXT,
  public_release_authorized BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS triapp.recurring_subscriptions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL,
  offer_code TEXT NOT NULL,
  monthly_price_cents INTEGER NOT NULL CHECK (monthly_price_cents > 0),
  contracted_deliverables_per_period INTEGER NOT NULL CHECK (contracted_deliverables_per_period > 0),
  delivered_this_period INTEGER NOT NULL DEFAULT 0 CHECK (delivered_this_period >= 0),
  direct_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (direct_cost_cents >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS triapp.customer_referrals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  referring_customer TEXT NOT NULL,
  referred_business TEXT NOT NULL,
  communication_eligible BOOLEAN NOT NULL DEFAULT FALSE,
  verified_revenue_cents INTEGER NOT NULL DEFAULT 0 CHECK (verified_revenue_cents >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_prospect_businesses_ws_tier ON triapp.prospect_businesses (workspace_id, qualification_tier, suppressed);
CREATE INDEX IF NOT EXISTS idx_creative_previews_ws_prospect ON triapp.creative_previews (workspace_id, prospect_id);
CREATE INDEX IF NOT EXISTS idx_recurring_subscriptions_ws_status ON triapp.recurring_subscriptions (workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_customer_referrals_ws ON triapp.customer_referrals (workspace_id);

ALTER TABLE triapp.prospect_businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.creative_previews ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.recurring_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.customer_referrals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS triapp_prospect_businesses_auth ON triapp.prospect_businesses;
CREATE POLICY triapp_prospect_businesses_auth ON triapp.prospect_businesses FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = prospect_businesses.workspace_id AND wm.user_id = (SELECT auth.uid())::text))
WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = prospect_businesses.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS triapp_creative_previews_auth ON triapp.creative_previews;
CREATE POLICY triapp_creative_previews_auth ON triapp.creative_previews FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = creative_previews.workspace_id AND wm.user_id = (SELECT auth.uid())::text))
WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = creative_previews.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS triapp_recurring_subscriptions_auth ON triapp.recurring_subscriptions;
CREATE POLICY triapp_recurring_subscriptions_auth ON triapp.recurring_subscriptions FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = recurring_subscriptions.workspace_id AND wm.user_id = (SELECT auth.uid())::text))
WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = recurring_subscriptions.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS triapp_customer_referrals_auth ON triapp.customer_referrals;
CREATE POLICY triapp_customer_referrals_auth ON triapp.customer_referrals FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = customer_referrals.workspace_id AND wm.user_id = (SELECT auth.uid())::text))
WITH CHECK (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = customer_referrals.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  triapp.prospect_businesses,
  triapp.creative_previews,
  triapp.recurring_subscriptions,
  triapp.customer_referrals
TO authenticated, service_role;
