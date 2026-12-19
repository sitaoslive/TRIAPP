-- TRINITY REBIRTH — Migration 000011: Master Directive Revenue Intelligence, High-Ticket Sales & LEX Sanitized Handoffs
-- Applied live to Trinityai (fboljvcgbtoijbfbojjs) inside isolated `triapp` schema.
-- Total `triapp` tables: 53 (53/53 RLS enabled).

CREATE TABLE IF NOT EXISTS triapp.commercial_offers (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  offer_code text NOT NULL,
  name text NOT NULL,
  category text NOT NULL CHECK (category IN ('high_ticket_service', 'digital_product', 'subscription', 'custom_automation')),
  active_price_cents integer NOT NULL CHECK (active_price_cents >= 0),
  estimated_margin_bps integer NOT NULL CHECK (estimated_margin_bps BETWEEN 0 AND 10000),
  turnaround_days integer NOT NULL CHECK (turnaround_days >= 0),
  deliverables_json text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, offer_code)
);

CREATE TABLE IF NOT EXISTS triapp.commercial_opportunities (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  title text NOT NULL,
  category text NOT NULL,
  estimated_revenue_cents bigint NOT NULL CHECK (estimated_revenue_cents >= 0),
  expected_margin_bps integer NOT NULL CHECK (expected_margin_bps BETWEEN 0 AND 10000),
  startup_cost_cents bigint NOT NULL CHECK (startup_cost_cents >= 0),
  time_to_first_sale_days integer NOT NULL CHECK (time_to_first_sale_days >= 1),
  risk_score integer NOT NULL CHECK (risk_score BETWEEN 1 AND 10),
  compliance_verified boolean NOT NULL DEFAULT false,
  expected_value_score integer NOT NULL,
  evidence_summary text NOT NULL,
  status text NOT NULL CHECK (status IN ('evaluated', 'experimenting', 'approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.sales_leads (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  company_name text NOT NULL,
  contact_name text NOT NULL,
  contact_channel text NOT NULL CHECK (contact_channel IN ('email', 'instagram', 'linkedin', 'whatsapp', 'ghl_form')),
  contact_handle text NOT NULL,
  qualification_score integer NOT NULL CHECK (qualification_score BETWEEN 0 AND 100),
  consent_verified boolean NOT NULL DEFAULT false,
  opted_out boolean NOT NULL DEFAULT false,
  stage text NOT NULL CHECK (stage IN ('discovered', 'qualified', 'proposal_prepared', 'contacted', 'booked', 'closed_won', 'closed_lost')),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.sales_proposals (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  lead_id text NOT NULL REFERENCES triapp.sales_leads(id) ON DELETE CASCADE,
  offer_id text NOT NULL REFERENCES triapp.commercial_offers(id) ON DELETE RESTRICT,
  quoted_price_cents integer NOT NULL CHECK (quoted_price_cents >= 0),
  proposal_summary text NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'approved', 'sent', 'accepted', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.lex_executive_handoffs (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  anonymous_matter_ref text NOT NULL,
  status text NOT NULL,
  urgency text NOT NULL CHECK (urgency IN ('low', 'normal', 'high', 'critical')),
  verified_deadline timestamptz,
  required_action text NOT NULL,
  estimated_minutes integer NOT NULL CHECK (estimated_minutes >= 0),
  confidence_level real NOT NULL CHECK (confidence_level >= 0 AND confidence_level <= 1),
  uncertainties text NOT NULL DEFAULT '',
  authorized_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE triapp.commercial_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.commercial_opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.sales_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.sales_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.lex_executive_handoffs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.commercial_offers;
CREATE POLICY triapp_authenticated_all ON triapp.commercial_offers FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.commercial_opportunities;
CREATE POLICY triapp_authenticated_all ON triapp.commercial_opportunities FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.sales_leads;
CREATE POLICY triapp_authenticated_all ON triapp.sales_leads FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.sales_proposals;
CREATE POLICY triapp_authenticated_all ON triapp.sales_proposals FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS triapp_authenticated_all ON triapp.lex_executive_handoffs;
CREATE POLICY triapp_authenticated_all ON triapp.lex_executive_handoffs FOR ALL TO authenticated USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.commercial_offers TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.commercial_opportunities TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.sales_leads TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.sales_proposals TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE triapp.lex_executive_handoffs TO authenticated, service_role;
