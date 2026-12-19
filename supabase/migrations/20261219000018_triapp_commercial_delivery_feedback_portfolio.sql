-- ============================================================================
-- Migration 000018: Durable Commercial Delivery Records, Revision Requests,
-- Customer Feedback & Authorized Portfolio Items (Sections 40, 41, 42, 45, 57)
-- Brings triapp schema to 72/72 tables with 72/72 RLS & 0 anon grants.
-- ============================================================================

CREATE TABLE IF NOT EXISTS triapp.delivery_records (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  order_id text NOT NULL REFERENCES triapp.orders(id) ON DELETE CASCADE,
  contracted_deliverables_json text NOT NULL DEFAULT '[]',
  manifest_items_json text NOT NULL DEFAULT '[]',
  artifact_count integer NOT NULL DEFAULT 0 CHECK (artifact_count >= 0),
  access_scope text NOT NULL DEFAULT 'private_customer_only' CHECK (access_scope IN ('private_customer_only')),
  delivered_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_delivery_records_ws_order
  ON triapp.delivery_records (workspace_id, order_id, delivered_at DESC);

CREATE TABLE IF NOT EXISTS triapp.revision_requests (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  order_id text REFERENCES triapp.orders(id) ON DELETE SET NULL,
  affected_scenes_json text NOT NULL DEFAULT '[]',
  decision text NOT NULL CHECK (decision IN ('in_scope_scene_regen', 'out_of_scope_quote_required')),
  estimated_direct_cost_cents integer NOT NULL DEFAULT 0 CHECK (estimated_direct_cost_cents >= 0),
  quoted_additional_price_cents integer NOT NULL DEFAULT 0 CHECK (quoted_additional_price_cents >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_revision_requests_ws_created
  ON triapp.revision_requests (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS triapp.customer_feedback (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  order_id text NOT NULL REFERENCES triapp.orders(id) ON DELETE CASCADE,
  satisfaction_score integer NOT NULL CHECK (satisfaction_score BETWEEN 1 AND 5),
  feedback_text text NOT NULL,
  repeat_order_interest boolean NOT NULL DEFAULT false,
  testimonial_authorized boolean NOT NULL DEFAULT false,
  portfolio_authorized boolean NOT NULL DEFAULT false,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_customer_feedback_ws_order
  ON triapp.customer_feedback (workspace_id, order_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS triapp.portfolio_items (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  title text NOT NULL,
  ownership_type text NOT NULL CHECK (ownership_type IN ('speculative_demo', 'authorized_client_work')),
  deliverable_type text NOT NULL,
  customer_authorization_verified boolean NOT NULL DEFAULT false,
  publishing_restrictions text NOT NULL DEFAULT 'private_only',
  verified_evidence_summary text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_portfolio_items_ws_created
  ON triapp.portfolio_items (workspace_id, created_at DESC);

ALTER TABLE triapp.delivery_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.revision_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.customer_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.portfolio_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS delivery_records_member_select ON triapp.delivery_records;
CREATE POLICY delivery_records_member_select ON triapp.delivery_records
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = delivery_records.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS revision_requests_member_select ON triapp.revision_requests;
CREATE POLICY revision_requests_member_select ON triapp.revision_requests
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = revision_requests.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS customer_feedback_member_select ON triapp.customer_feedback;
CREATE POLICY customer_feedback_member_select ON triapp.customer_feedback
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = customer_feedback.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS portfolio_items_member_select ON triapp.portfolio_items;
CREATE POLICY portfolio_items_member_select ON triapp.portfolio_items
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = portfolio_items.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

REVOKE ALL ON TABLE
  triapp.delivery_records,
  triapp.revision_requests,
  triapp.customer_feedback,
  triapp.portfolio_items
FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  triapp.delivery_records,
  triapp.revision_requests,
  triapp.customer_feedback,
  triapp.portfolio_items
TO authenticated, service_role;
