-- ============================================================================
-- Migration 000020: Part III Autonomous Wealth Creation & Business Expansion OS
-- Universal Idea Inbox, Venture Factory (10-Gate Launch), Art/Physical Costing
-- & Reusable Validated Business Playbooks.
-- Brings triapp schema to 80/80 tables with 80/80 RLS & 0 anon grants.
-- ============================================================================

CREATE TABLE IF NOT EXISTS triapp.idea_inbox (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  title text NOT NULL,
  normalized_title text NOT NULL,
  description text NOT NULL,
  business_area text NOT NULL,
  source_channel text NOT NULL DEFAULT 'tri_voice' CHECK (source_channel IN ('tri_voice', 'tri_text', 'hq_console', 'apex_discovery', 'external_signal')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'critical')),
  triage_status text NOT NULL DEFAULT 'captured' CHECK (triage_status IN ('captured', 'execute_now', 'research', 'attach_to_project', 'defer', 'archive')),
  attached_project_id text REFERENCES triapp.projects(id) ON DELETE SET NULL,
  duplicate_of_id text REFERENCES triapp.idea_inbox(id) ON DELETE SET NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_idea_inbox_ws_norm
  ON triapp.idea_inbox (workspace_id, normalized_title);

CREATE INDEX IF NOT EXISTS idx_triapp_idea_inbox_ws_status
  ON triapp.idea_inbox (workspace_id, triage_status, updated_at DESC);

CREATE TABLE IF NOT EXISTS triapp.venture_proposals (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  business_model text NOT NULL,
  operating_stage text NOT NULL DEFAULT 'IDEA' CHECK (operating_stage IN (
    'IDEA', 'RESEARCHING', 'VALIDATING', 'BUILDING', 'LAUNCH_READY',
    'ACTIVE', 'PROFITABLE', 'SCALING', 'PAUSED', 'RETIRED'
  )),
  target_customer text NOT NULL,
  problem_statement text NOT NULL,
  estimated_unit_price_cents integer NOT NULL CHECK (estimated_unit_price_cents >= 0),
  estimated_unit_cost_cents integer NOT NULL CHECK (estimated_unit_cost_cents >= 0),
  validation_budget_cents integer NOT NULL DEFAULT 0 CHECK (validation_budget_cents >= 0),
  gates_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  launch_approved boolean NOT NULL DEFAULT false,
  owner_approved_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_venture_proposals_ws_stage
  ON triapp.venture_proposals (workspace_id, operating_stage, updated_at DESC);

CREATE TABLE IF NOT EXISTS triapp.art_collections (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  title text NOT NULL,
  tier text NOT NULL CHECK (tier IN ('accessible', 'signature', 'collector_edition', 'monumental', 'custom_commission')),
  edition_size integer NOT NULL DEFAULT 1 CHECK (edition_size >= 1),
  physical_engineering_validated boolean NOT NULL DEFAULT false,
  manufacturable boolean NOT NULL DEFAULT false,
  resin_and_material_cents integer NOT NULL DEFAULT 0 CHECK (resin_and_material_cents >= 0),
  printing_time_cents integer NOT NULL DEFAULT 0 CHECK (printing_time_cents >= 0),
  failed_print_allowance_cents integer NOT NULL DEFAULT 0 CHECK (failed_print_allowance_cents >= 0),
  post_processing_cents integer NOT NULL DEFAULT 0 CHECK (post_processing_cents >= 0),
  finishing_cents integer NOT NULL DEFAULT 0 CHECK (finishing_cents >= 0),
  packaging_cents integer NOT NULL DEFAULT 0 CHECK (packaging_cents >= 0),
  shipping_and_insurance_cents integer NOT NULL DEFAULT 0 CHECK (shipping_and_insurance_cents >= 0),
  payment_fees_cents integer NOT NULL DEFAULT 0 CHECK (payment_fees_cents >= 0),
  returns_allowance_cents integer NOT NULL DEFAULT 0 CHECK (returns_allowance_cents >= 0),
  target_price_cents integer NOT NULL CHECK (target_price_cents >= 0),
  contribution_margin_cents integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_art_collections_ws_tier
  ON triapp.art_collections (workspace_id, tier, updated_at DESC);

CREATE TABLE IF NOT EXISTS triapp.business_playbooks (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  slug text NOT NULL,
  title text NOT NULL,
  category text NOT NULL CHECK (category IN ('acquisition', 'fulfillment', 'retention', 'product_launch', 'pricing', 'operations', 'expansion')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  preconditions_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  steps_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  estimated_cost_cents integer NOT NULL DEFAULT 0 CHECK (estimated_cost_cents >= 0),
  risk_level text NOT NULL DEFAULT 'medium' CHECK (risk_level IN ('low', 'medium', 'high', 'critical')),
  approval_required boolean NOT NULL DEFAULT true,
  success_criteria text NOT NULL,
  validated boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, slug, version)
);

CREATE INDEX IF NOT EXISTS idx_triapp_business_playbooks_ws_cat
  ON triapp.business_playbooks (workspace_id, category, updated_at DESC);

ALTER TABLE triapp.idea_inbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.venture_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.art_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.business_playbooks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS idea_inbox_member_select ON triapp.idea_inbox;
CREATE POLICY idea_inbox_member_select ON triapp.idea_inbox
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = idea_inbox.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS venture_proposals_member_select ON triapp.venture_proposals;
CREATE POLICY venture_proposals_member_select ON triapp.venture_proposals
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = venture_proposals.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS art_collections_member_select ON triapp.art_collections;
CREATE POLICY art_collections_member_select ON triapp.art_collections
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = art_collections.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS business_playbooks_member_select ON triapp.business_playbooks;
CREATE POLICY business_playbooks_member_select ON triapp.business_playbooks
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = business_playbooks.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

REVOKE ALL ON TABLE
  triapp.idea_inbox,
  triapp.venture_proposals,
  triapp.art_collections,
  triapp.business_playbooks
FROM anon;
