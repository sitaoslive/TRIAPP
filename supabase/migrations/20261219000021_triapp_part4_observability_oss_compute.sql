-- ============================================================================
-- Migration 000021: Part IV Universal Intelligence, Observability, Open-Source
-- Discovery & Local Compute Benchmark Tables.
-- Brings triapp schema to 83/83 tables with 83/83 RLS & 0 anon grants.
-- ============================================================================

CREATE TABLE IF NOT EXISTS triapp.execution_traces (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  project_id text REFERENCES triapp.projects(id) ON DELETE SET NULL,
  agent_id text NOT NULL,
  capability_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('started', 'completed', 'failed', 'blocked', 'halted')),
  cost_cents integer NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  duration_ms integer NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  error_classification text,
  evidence_ref text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_execution_traces_ws_time
  ON triapp.execution_traces (workspace_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS triapp.oss_evaluations (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  repo_url text NOT NULL,
  category text NOT NULL,
  license text NOT NULL,
  pinned_version text,
  maintenance_score integer NOT NULL CHECK (maintenance_score BETWEEN 0 AND 100),
  security_score integer NOT NULL CHECK (security_score BETWEEN 0 AND 100),
  compatibility_score integer NOT NULL CHECK (compatibility_score BETWEEN 0 AND 100),
  commercial_value_score integer NOT NULL CHECK (commercial_value_score BETWEEN 0 AND 100),
  decision text NOT NULL CHECK (decision IN ('approved_poc', 'approved_pinned', 'deferred', 'rejected')),
  rationale text NOT NULL,
  evaluated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, repo_url)
);

CREATE INDEX IF NOT EXISTS idx_triapp_oss_evaluations_ws_dec
  ON triapp.oss_evaluations (workspace_id, decision, evaluated_at DESC);

CREATE TABLE IF NOT EXISTS triapp.compute_benchmarks (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  engine text NOT NULL CHECK (engine IN ('ollama', 'llama_cpp', 'cloud_omniroute', 'cloud_neokens', 'deterministic')),
  model_name text NOT NULL,
  reasoning_score integer NOT NULL CHECK (reasoning_score BETWEEN 0 AND 100),
  tool_call_accuracy_pct integer NOT NULL CHECK (tool_call_accuracy_pct BETWEEN 0 AND 100),
  structured_output_pct integer NOT NULL CHECK (structured_output_pct BETWEEN 0 AND 100),
  latency_ms integer NOT NULL CHECK (latency_ms >= 0),
  memory_mb integer NOT NULL CHECK (memory_mb >= 0),
  estimated_cost_per_1k_cents integer NOT NULL DEFAULT 0 CHECK (estimated_cost_per_1k_cents >= 0),
  paid_gpu_required boolean NOT NULL DEFAULT false,
  owner_gpu_approved boolean NOT NULL DEFAULT false,
  approved_for_routing boolean NOT NULL DEFAULT false,
  benchmarked_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_compute_benchmarks_ws_eng
  ON triapp.compute_benchmarks (workspace_id, engine, benchmarked_at DESC);

ALTER TABLE triapp.execution_traces ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.oss_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.compute_benchmarks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS execution_traces_member_select ON triapp.execution_traces;
CREATE POLICY execution_traces_member_select ON triapp.execution_traces
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = execution_traces.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS oss_evaluations_member_select ON triapp.oss_evaluations;
CREATE POLICY oss_evaluations_member_select ON triapp.oss_evaluations
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = oss_evaluations.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS compute_benchmarks_member_select ON triapp.compute_benchmarks;
CREATE POLICY compute_benchmarks_member_select ON triapp.compute_benchmarks
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = compute_benchmarks.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

REVOKE ALL ON TABLE
  triapp.execution_traces,
  triapp.oss_evaluations,
  triapp.compute_benchmarks
FROM anon;
