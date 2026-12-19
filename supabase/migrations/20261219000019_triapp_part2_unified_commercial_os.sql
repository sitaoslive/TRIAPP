-- ============================================================================
-- Migration 000019: Part II Unified Commercial OS Tables
-- Customer 360 Profiles, Universal Inbox, Funnel Factory & Content Attribution
-- Brings triapp schema to 76/76 tables with 76/76 RLS & 0 anon grants.
-- ============================================================================

CREATE TABLE IF NOT EXISTS triapp.customer_profiles (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  normalized_email text NOT NULL,
  normalized_phone text,
  full_name text NOT NULL,
  acquisition_source text NOT NULL DEFAULT 'direct',
  consent_status text NOT NULL DEFAULT 'pending' CHECK (consent_status IN ('pending', 'granted', 'revoked', 'opted_out')),
  journey_state text NOT NULL DEFAULT 'identified_lead' CHECK (journey_state IN (
    'anonymous_visitor', 'identified_lead', 'qualified_lead', 'engaged_prospect',
    'appointment_scheduled', 'proposal_delivered', 'checkout_initiated', 'payment_pending',
    'payment_confirmed', 'fulfillment_pending', 'product_delivered', 'active_customer',
    'support_requested', 'renewal_pending', 'retained_customer', 'refunded_customer', 'churned_customer'
  )),
  external_ghl_contact_id text,
  ambiguous_merge_flagged boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, normalized_email)
);

CREATE INDEX IF NOT EXISTS idx_triapp_customer_profiles_ws_state
  ON triapp.customer_profiles (workspace_id, journey_state, updated_at DESC);

CREATE TABLE IF NOT EXISTS triapp.customer_conversations (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  customer_id text NOT NULL REFERENCES triapp.customer_profiles(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('ghl_email', 'ghl_sms', 'ghl_whatsapp', 'inbound_form', 'tri_portal')),
  latest_message text NOT NULL,
  intent text NOT NULL CHECK (intent IN ('purchase_intent', 'sales_objection', 'refund_request', 'technical_support', 'high_ticket_opportunity', 'general_inquiry')),
  sentiment text NOT NULL CHECK (sentiment IN ('positive', 'neutral', 'negative', 'urgent')),
  urgency text NOT NULL CHECK (urgency IN ('low', 'medium', 'high', 'critical')),
  assigned_agent_id text,
  draft_reply text,
  approval_status text NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'sent', 'escalated')),
  unread boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_customer_conversations_ws_unread
  ON triapp.customer_conversations (workspace_id, unread, updated_at DESC);

CREATE TABLE IF NOT EXISTS triapp.commercial_funnels (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  offer_code text NOT NULL,
  funnel_url text NOT NULL,
  checkout_configured boolean NOT NULL DEFAULT false,
  fulfillment_connected boolean NOT NULL DEFAULT false,
  mobile_verified boolean NOT NULL DEFAULT false,
  sandbox_checkout_verified boolean NOT NULL DEFAULT false,
  published boolean NOT NULL DEFAULT false,
  visitors_count integer NOT NULL DEFAULT 0 CHECK (visitors_count >= 0),
  checkout_initiations integer NOT NULL DEFAULT 0 CHECK (checkout_initiations >= 0),
  completed_purchases integer NOT NULL DEFAULT 0 CHECK (completed_purchases >= 0),
  payment_failures integer NOT NULL DEFAULT 0 CHECK (payment_failures >= 0),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_commercial_funnels_ws_pub
  ON triapp.commercial_funnels (workspace_id, published, updated_at DESC);

CREATE TABLE IF NOT EXISTS triapp.content_attributions (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  order_id text NOT NULL REFERENCES triapp.orders(id) ON DELETE CASCADE,
  content_id text NOT NULL,
  campaign_id text NOT NULL,
  platform text NOT NULL,
  attribution_model text NOT NULL CHECK (attribution_model IN ('first_touch', 'last_touch', 'assisted', 'direct', 'unknown')),
  verified_revenue_cents integer NOT NULL DEFAULT 0 CHECK (verified_revenue_cents >= 0),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, order_id, attribution_model)
);

CREATE INDEX IF NOT EXISTS idx_triapp_content_attributions_ws_content
  ON triapp.content_attributions (workspace_id, content_id, recorded_at DESC);

ALTER TABLE triapp.customer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.customer_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.commercial_funnels ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.content_attributions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS customer_profiles_member_select ON triapp.customer_profiles;
CREATE POLICY customer_profiles_member_select ON triapp.customer_profiles
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = customer_profiles.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS customer_conversations_member_select ON triapp.customer_conversations;
CREATE POLICY customer_conversations_member_select ON triapp.customer_conversations
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = customer_conversations.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS commercial_funnels_member_select ON triapp.commercial_funnels;
CREATE POLICY commercial_funnels_member_select ON triapp.commercial_funnels
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = commercial_funnels.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS content_attributions_member_select ON triapp.content_attributions;
CREATE POLICY content_attributions_member_select ON triapp.content_attributions
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = content_attributions.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

REVOKE ALL ON TABLE
  triapp.customer_profiles,
  triapp.customer_conversations,
  triapp.commercial_funnels,
  triapp.content_attributions
FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  triapp.customer_profiles,
  triapp.customer_conversations,
  triapp.commercial_funnels,
  triapp.content_attributions
TO authenticated, service_role;
