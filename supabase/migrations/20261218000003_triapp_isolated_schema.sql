-- TRINITY REBIRTH — Isolated Schema `triapp` (Applied to Trinityai fboljvcgbtoijbfbojjs)
-- Preserves all existing `public.*` tables untouched; all TRINITY REBIRTH services
-- connect with `DATABASE_SCHEMA=triapp` (`-c search_path=triapp,public`).

CREATE SCHEMA IF NOT EXISTS triapp;

REVOKE ALL ON SCHEMA triapp FROM PUBLIC;
GRANT USAGE ON SCHEMA triapp TO service_role, authenticated;

-- Core Tables (WP-2B through WP-2H)
CREATE TABLE IF NOT EXISTS triapp.workspaces (
  id text PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.workspace_memberships (
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_triapp_workspace_memberships_user_id
  ON triapp.workspace_memberships (user_id);

CREATE TABLE IF NOT EXISTS triapp.budget_policies (
  workspace_id text PRIMARY KEY REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  prepaid_only boolean NOT NULL DEFAULT true,
  daily_cap_cents bigint NOT NULL CHECK (daily_cap_cents >= 0),
  weekly_cap_cents bigint NOT NULL CHECK (weekly_cap_cents >= 0),
  monthly_cap_cents bigint NOT NULL CHECK (monthly_cap_cents >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.budget_reservations (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  provider text NOT NULL,
  reserved_cents bigint NOT NULL CHECK (reserved_cents > 0),
  settled_cents bigint CHECK (settled_cents IS NULL OR settled_cents >= 0),
  status text NOT NULL CHECK (status IN ('held', 'committed', 'released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_triapp_budget_reservations_workspace_created
  ON triapp.budget_reservations (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS triapp.event_outbox (
  event_id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  payload_json text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'published', 'dead_letter')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_event_outbox_pending_schedule
  ON triapp.event_outbox (status, next_attempt_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_triapp_event_outbox_workspace_id
  ON triapp.event_outbox (workspace_id);

CREATE TABLE IF NOT EXISTS triapp.nexus_jobs (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  job_type text NOT NULL,
  idempotency_key text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'leased', 'completed', 'failed', 'cancelled')),
  estimated_cost_cents bigint NOT NULL DEFAULT 0 CHECK (estimated_cost_cents >= 0),
  reservation_id text REFERENCES triapp.budget_reservations(id) ON DELETE RESTRICT,
  leased_by text,
  lease_expires_at timestamptz,
  payload_json text NOT NULL,
  result_json text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_triapp_nexus_jobs_workspace_status
  ON triapp.nexus_jobs (workspace_id, status);

CREATE INDEX IF NOT EXISTS idx_triapp_nexus_jobs_reservation_id
  ON triapp.nexus_jobs (reservation_id)
  WHERE reservation_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS triapp.worker_heartbeats (
  worker_id text PRIMARY KEY,
  workspace_id text REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('healthy', 'degraded', 'draining')),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  metadata_json text NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_triapp_worker_heartbeats_last_seen
  ON triapp.worker_heartbeats (last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_triapp_worker_heartbeats_workspace_id
  ON triapp.worker_heartbeats (workspace_id)
  WHERE workspace_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS triapp.hermes_suppressions (
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email', 'sms', 'push', 'webhook')),
  recipient text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, channel, recipient)
);

CREATE TABLE IF NOT EXISTS triapp.hermes_dispatches (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email', 'sms', 'push', 'webhook')),
  recipient text NOT NULL,
  status text NOT NULL CHECK (
    status IN ('sent', 'blocked_suppressed', 'blocked_quiet_hours', 'blocked_unconfigured', 'failed')
  ),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_triapp_hermes_dispatches_workspace_created
  ON triapp.hermes_dispatches (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS triapp.emergency_controls (
  scope_type text NOT NULL CHECK (
    scope_type IN (
      'global_paid_execution',
      'global_external_comms',
      'global_autonomous_missions',
      'workspace',
      'project',
      'agent',
      'provider'
    )
  ),
  scope_id text NOT NULL,
  halted boolean NOT NULL DEFAULT false,
  reason text NOT NULL,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_type, scope_id)
);

-- Projects, Missions, Memory, SENTINEL & Commerce Tables (WP-4A / WP-4B)
CREATE TABLE IF NOT EXISTS triapp.projects (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  objective text NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'active', 'paused', 'completed', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_projects_workspace_id
  ON triapp.projects (workspace_id);

CREATE TABLE IF NOT EXISTS triapp.missions (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  project_id text NOT NULL REFERENCES triapp.projects(id) ON DELETE CASCADE,
  objective text NOT NULL,
  priority text NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'critical')),
  autonomy_level integer NOT NULL CHECK (autonomy_level BETWEEN 0 AND 5),
  budget_cap_cents bigint NOT NULL CHECK (budget_cap_cents >= 0),
  status text NOT NULL CHECK (status IN ('proposed', 'approved', 'running', 'paused', 'completed', 'failed', 'cancelled')),
  stop_conditions_json text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_missions_workspace_project
  ON triapp.missions (workspace_id, project_id);

CREATE INDEX IF NOT EXISTS idx_triapp_missions_project_id
  ON triapp.missions (project_id);

CREATE TABLE IF NOT EXISTS triapp.memory_records (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (
    category IN (
      'executive', 'personal', 'business', 'project', 'episodic',
      'semantic', 'procedural', 'creative', 'technical', 'commercial', 'financial'
    )
  ),
  epistemic_type text NOT NULL CHECK (epistemic_type IN ('verified_fact', 'hypothesis', 'decision')),
  provenance text NOT NULL,
  confidence double precision NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  sensitivity text NOT NULL CHECK (sensitivity IN ('public', 'internal', 'confidential', 'owner_private')),
  content text NOT NULL,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_memory_records_workspace_category
  ON triapp.memory_records (workspace_id, category);

CREATE TABLE IF NOT EXISTS triapp.quality_inspections (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  target_type text NOT NULL CHECK (
    target_type IN ('software', 'creative_asset', 'digital_product', 'mission_output', 'art_3d')
  ),
  target_id text NOT NULL,
  inspector text NOT NULL CHECK (inspector = 'SENTINEL'),
  passed boolean NOT NULL,
  critical_defects_json text NOT NULL,
  evidence_summary text NOT NULL,
  inspected_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_quality_inspections_target
  ON triapp.quality_inspections (workspace_id, target_id);

CREATE TABLE IF NOT EXISTS triapp.products (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  price_cents bigint NOT NULL CHECK (price_cents >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  checkout_enabled boolean NOT NULL DEFAULT false,
  stripe_price_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, code)
);

CREATE TABLE IF NOT EXISTS triapp.orders (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  product_id text NOT NULL REFERENCES triapp.products(id) ON DELETE RESTRICT,
  customer_ref text NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
  status text NOT NULL CHECK (
    status IN ('pending_payment', 'payment_verified', 'fulfilled', 'refunded', 'disputed')
  ),
  external_payment_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_orders_workspace_status
  ON triapp.orders (workspace_id, status);

CREATE INDEX IF NOT EXISTS idx_triapp_orders_product_id
  ON triapp.orders (product_id);

CREATE TABLE IF NOT EXISTS triapp.entitlements (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  order_id text NOT NULL UNIQUE REFERENCES triapp.orders(id) ON DELETE RESTRICT,
  product_id text NOT NULL REFERENCES triapp.products(id) ON DELETE RESTRICT,
  customer_ref text NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'revoked', 'expired')),
  granted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_entitlements_workspace_id
  ON triapp.entitlements (workspace_id);

CREATE INDEX IF NOT EXISTS idx_triapp_entitlements_product_id
  ON triapp.entitlements (product_id);

CREATE TABLE IF NOT EXISTS triapp.financial_transactions (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  project_id text REFERENCES triapp.projects(id) ON DELETE SET NULL,
  category text NOT NULL CHECK (
    category IN (
      'gross_sale', 'collected_revenue', 'settled_cash', 'refund', 'chargeback',
      'payment_fee', 'fulfillment_cost', 'provider_cost', 'infrastructure_cost',
      'operating_expense', 'tax_provision'
    )
  ),
  amount_cents bigint NOT NULL,
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  external_ref text NOT NULL,
  verified boolean NOT NULL DEFAULT false,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, category, external_ref)
);

CREATE INDEX IF NOT EXISTS idx_triapp_financial_transactions_workspace
  ON triapp.financial_transactions (workspace_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_triapp_financial_transactions_project_id
  ON triapp.financial_transactions (project_id)
  WHERE project_id IS NOT NULL;

-- Row-Level Security (Fail-Closed on Every Table)
ALTER TABLE triapp.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.workspace_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.budget_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.budget_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.nexus_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.worker_heartbeats ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.hermes_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.hermes_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.emergency_controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.missions ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.memory_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.quality_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.financial_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS workspace_memberships_self_select ON triapp.workspace_memberships;
CREATE POLICY workspace_memberships_self_select
  ON triapp.workspace_memberships
  FOR SELECT
  TO authenticated
  USING (user_id = (select auth.uid())::text);

DROP POLICY IF EXISTS workspaces_member_select ON triapp.workspaces;
CREATE POLICY workspaces_member_select
  ON triapp.workspaces
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM triapp.workspace_memberships wm
      WHERE wm.workspace_id = workspaces.id
        AND wm.user_id = (select auth.uid())::text
    )
  );

GRANT ALL ON ALL TABLES IN SCHEMA triapp TO service_role;
