-- TRINITY REBIRTH — Authoritative PostgreSQL / Supabase Core Schema (WP-2B through WP-2F)
-- Follows Supabase Postgres Best Practices:
--   * Explicit primary keys, timestamptz, bigint cents for monetary values
--   * Indexed foreign keys and scheduling columns
--   * Row-Level Security (RLS) enabled on every table
--   * Initplan-safe (select auth.uid()) checks with SECURITY INVOKER

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- WP-2B: Workspaces & Memberships (Multi-Tenant Isolation)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.workspaces (
  id text PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.workspace_memberships (
  workspace_id text NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_memberships_user_id
  ON public.workspace_memberships (user_id);

-- ============================================================================
-- WP-2C: Financial Governor (Prepaid-Only Budget Policies & Reservations)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.budget_policies (
  workspace_id text PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  prepaid_only boolean NOT NULL DEFAULT true,
  daily_cap_cents bigint NOT NULL CHECK (daily_cap_cents >= 0),
  weekly_cap_cents bigint NOT NULL CHECK (weekly_cap_cents >= 0),
  monthly_cap_cents bigint NOT NULL CHECK (monthly_cap_cents >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.budget_reservations (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  provider text NOT NULL,
  reserved_cents bigint NOT NULL CHECK (reserved_cents > 0),
  settled_cents bigint CHECK (settled_cents IS NULL OR settled_cents >= 0),
  status text NOT NULL CHECK (status IN ('held', 'committed', 'released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_budget_reservations_workspace_created
  ON public.budget_reservations (workspace_id, created_at DESC);

-- ============================================================================
-- WP-2D: Transactional Event Outbox
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.event_outbox (
  event_id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_event_outbox_pending_schedule
  ON public.event_outbox (status, next_attempt_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_event_outbox_workspace_id
  ON public.event_outbox (workspace_id);

-- ============================================================================
-- WP-2E: NEXUS Jobs & Worker Heartbeats
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.nexus_jobs (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  job_type text NOT NULL,
  idempotency_key text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'leased', 'completed', 'failed', 'cancelled')),
  estimated_cost_cents bigint NOT NULL DEFAULT 0 CHECK (estimated_cost_cents >= 0),
  reservation_id text REFERENCES public.budget_reservations(id) ON DELETE RESTRICT,
  leased_by text,
  lease_expires_at timestamptz,
  payload_json text NOT NULL,
  result_json text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_nexus_jobs_workspace_status
  ON public.nexus_jobs (workspace_id, status);

CREATE TABLE IF NOT EXISTS public.worker_heartbeats (
  worker_id text PRIMARY KEY,
  workspace_id text REFERENCES public.workspaces(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('healthy', 'degraded', 'draining')),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  metadata_json text NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_worker_heartbeats_last_seen
  ON public.worker_heartbeats (last_seen_at DESC);

-- ============================================================================
-- WP-2F: Hermes Suppressions & Dispatch Ledger
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.hermes_suppressions (
  workspace_id text NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email', 'sms', 'push', 'webhook')),
  recipient text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, channel, recipient)
);

CREATE TABLE IF NOT EXISTS public.hermes_dispatches (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_hermes_dispatches_workspace_created
  ON public.hermes_dispatches (workspace_id, created_at DESC);

-- ============================================================================
-- Row-Level Security (RLS) — Fail-Closed by Default
-- ============================================================================

ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.budget_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.budget_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nexus_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.worker_heartbeats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hermes_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hermes_dispatches ENABLE ROW LEVEL SECURITY;

-- Initplan-safe member self-read policy on workspace_memberships
DROP POLICY IF EXISTS workspace_memberships_self_select ON public.workspace_memberships;
CREATE POLICY workspace_memberships_self_select
  ON public.workspace_memberships
  FOR SELECT
  TO authenticated
  USING (user_id = (select auth.uid())::text);

-- Workspace visibility strictly limited to authenticated members
DROP POLICY IF EXISTS workspaces_member_select ON public.workspaces;
CREATE POLICY workspaces_member_select
  ON public.workspaces
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.workspace_memberships wm
      WHERE wm.workspace_id = workspaces.id
        AND wm.user_id = (select auth.uid())::text
    )
  );

-- ============================================================================
-- Section 84: Owner Emergency Controls
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.emergency_controls (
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

ALTER TABLE public.emergency_controls ENABLE ROW LEVEL SECURITY;
