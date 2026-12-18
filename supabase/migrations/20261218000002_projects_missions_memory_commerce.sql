-- TRINITY REBIRTH — Migration 000002: Projects, Missions, Scoped Memory, SENTINEL & Commerce Ledger
-- Authoritative PostgreSQL / Supabase DDL with RLS enabled on every table.

CREATE TABLE IF NOT EXISTS public.projects (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  objective text NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'active', 'paused', 'completed', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_projects_workspace_id ON public.projects (workspace_id);

CREATE TABLE IF NOT EXISTS public.missions (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  project_id text NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  objective text NOT NULL,
  priority text NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'critical')),
  autonomy_level integer NOT NULL CHECK (autonomy_level BETWEEN 0 AND 5),
  budget_cap_cents bigint NOT NULL CHECK (budget_cap_cents >= 0),
  status text NOT NULL CHECK (status IN ('proposed', 'approved', 'running', 'paused', 'completed', 'failed', 'cancelled')),
  stop_conditions_json text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_missions_workspace_project ON public.missions (workspace_id, project_id);

CREATE TABLE IF NOT EXISTS public.memory_records (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_memory_records_workspace_category ON public.memory_records (workspace_id, category);

CREATE TABLE IF NOT EXISTS public.quality_inspections (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_quality_inspections_target ON public.quality_inspections (workspace_id, target_id);

CREATE TABLE IF NOT EXISTS public.products (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  price_cents bigint NOT NULL CHECK (price_cents >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  checkout_enabled boolean NOT NULL DEFAULT false,
  stripe_price_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, code)
);

CREATE TABLE IF NOT EXISTS public.orders (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  product_id text NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  customer_ref text NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
  status text NOT NULL CHECK (
    status IN ('pending_payment', 'payment_verified', 'fulfilled', 'refunded', 'disputed')
  ),
  external_payment_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_orders_workspace_status ON public.orders (workspace_id, status);

CREATE TABLE IF NOT EXISTS public.entitlements (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  order_id text NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
  product_id text NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  customer_ref text NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'revoked', 'expired')),
  granted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.financial_transactions (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  project_id text REFERENCES public.projects(id) ON DELETE SET NULL,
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

CREATE INDEX IF NOT EXISTS idx_financial_transactions_workspace ON public.financial_transactions (workspace_id, occurred_at DESC);

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.missions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quality_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_transactions ENABLE ROW LEVEL SECURITY;
