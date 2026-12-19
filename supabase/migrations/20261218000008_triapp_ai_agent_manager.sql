-- TRINITY REBIRTH — Migration 000008: Part 05 Universal AI Agent Manager
-- Applied live to Trinityai (fboljvcgbtoijbfbojjs) inside isolated `triapp` schema.
-- Total `triapp` tables: 43 (43/43 RLS enabled).

CREATE TABLE IF NOT EXISTS triapp.model_registry (
  canonical_model_id text PRIMARY KEY,
  provider text NOT NULL,
  provider_model_id text NOT NULL,
  route_combo text NOT NULL,
  billing_category text NOT NULL CHECK (billing_category IN (
    'deterministic', 'cached', 'local', 'free_quota', 'subscription_allowance',
    'promo_credits', 'prepaid_credits', 'metered_paid', 'unknown'
  )),
  context_window integer NOT NULL CHECK (context_window > 0),
  supports_tools boolean NOT NULL DEFAULT false,
  supports_structured_output boolean NOT NULL DEFAULT false,
  supports_vision boolean NOT NULL DEFAULT false,
  max_privacy_tier text NOT NULL CHECK (max_privacy_tier IN ('public', 'internal', 'confidential', 'highly_restricted')),
  commercial_eligible boolean NOT NULL DEFAULT false,
  estimated_cost_cents_per_call integer NOT NULL DEFAULT 0 CHECK (estimated_cost_cents_per_call >= 0),
  health_status text NOT NULL DEFAULT 'healthy' CHECK (health_status IN (
    'healthy', 'degraded', 'rate_limited', 'quota_exhausted', 'unavailable', 'disabled'
  )),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.prompt_registry (
  prompt_id text NOT NULL,
  version text NOT NULL,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  agent_role text NOT NULL,
  purpose text NOT NULL,
  system_prompt text NOT NULL,
  token_budget integer NOT NULL CHECK (token_budget > 0),
  approval_state text NOT NULL CHECK (approval_state IN ('draft', 'approved', 'deprecated')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (prompt_id, version, workspace_id)
);

CREATE TABLE IF NOT EXISTS triapp.knowledge_packs (
  pack_id text NOT NULL,
  version text NOT NULL,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  domain text NOT NULL,
  content_json text NOT NULL,
  privacy_tier text NOT NULL CHECK (privacy_tier IN ('public', 'internal', 'confidential', 'highly_restricted')),
  content_sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (pack_id, version, workspace_id)
);

CREATE TABLE IF NOT EXISTS triapp.inference_cache (
  cache_key text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  route_id text NOT NULL,
  dependency_version text NOT NULL,
  privacy_tier text NOT NULL CHECK (privacy_tier IN ('public', 'internal')),
  response_json text NOT NULL,
  tokens_saved integer NOT NULL DEFAULT 0 CHECK (tokens_saved >= 0),
  hit_count integer NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.routing_decisions (
  id text PRIMARY KEY,
  request_id text NOT NULL,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  agent_id text NOT NULL,
  operating_mode text NOT NULL CHECK (operating_mode IN ('FREE_ONLY', 'ECONOMY', 'BALANCED', 'PREMIUM', 'SUBSCRIPTION_PREFERRED', 'EMERGENCY')),
  requested_capability text NOT NULL,
  selected_model_id text NOT NULL,
  selected_provider text NOT NULL,
  billing_category text NOT NULL,
  cache_hit boolean NOT NULL DEFAULT false,
  estimated_cost_cents bigint NOT NULL DEFAULT 0 CHECK (estimated_cost_cents >= 0),
  actual_cost_cents bigint NOT NULL DEFAULT 0 CHECK (actual_cost_cents >= 0),
  routing_reason text NOT NULL,
  latency_ms integer NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  outcome text NOT NULL CHECK (outcome IN ('succeeded', 'blocked', 'failed', 'waiting_for_owner')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.subscription_entitlements (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  provider text NOT NULL,
  plan_name text NOT NULL,
  integration_mode text NOT NULL CHECK (integration_mode IN ('official_oauth', 'owner_assisted', 'api_credits')),
  eligible_capabilities_json text NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'unverified', 'exhausted', 'revoked')),
  last_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
