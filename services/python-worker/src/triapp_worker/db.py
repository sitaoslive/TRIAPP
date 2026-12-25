from __future__ import annotations

import re
import sqlite3
from contextlib import contextmanager
from typing import Any, Iterator, Protocol, Sequence


_PG_PLACEHOLDER_RE = re.compile(r"\$(\d+)")


class QueryExecutor(Protocol):
    def fetchone(self, sql: str, params: Sequence[Any] = ()) -> dict[str, Any] | None: ...
    def fetchall(self, sql: str, params: Sequence[Any] = ()) -> list[dict[str, Any]]: ...
    def execute(self, sql: str, params: Sequence[Any] = ()) -> int: ...


class WorkerDatabase(QueryExecutor, Protocol):
    @property
    def dialect(self) -> str: ...

    @contextmanager
    def transaction(self) -> Iterator[QueryExecutor]: ...

    def health_check(self) -> bool: ...

    def close(self) -> None: ...


def _to_psycopg_sql(sql: str, params: Sequence[Any]) -> tuple[str, tuple[Any, ...]]:
    """Convert $1, $2 positional placeholders to psycopg %s placeholders."""
    ordered_params: list[Any] = []

    def _replace(match: re.Match[str]) -> str:
        idx = int(match.group(1)) - 1
        ordered_params.append(params[idx])
        return "%s"

    converted = _PG_PLACEHOLDER_RE.sub(_replace, sql)
    if not ordered_params and params:
        return sql, tuple(params)
    return converted, tuple(ordered_params)


def _to_sqlite_sql(sql: str, params: Sequence[Any]) -> tuple[str, tuple[Any, ...]]:
    """Convert $1, $2 positional placeholders to sqlite3 ? placeholders."""
    ordered_params: list[Any] = []

    def _replace(match: re.Match[str]) -> str:
        idx = int(match.group(1)) - 1
        ordered_params.append(params[idx])
        return "?"

    converted = _PG_PLACEHOLDER_RE.sub(_replace, sql)
    if not ordered_params and params:
        return sql, tuple(params)
    return converted, tuple(ordered_params)


class _PostgresTxExecutor:
    def __init__(self, conn: Any) -> None:
        self._conn = conn

    def fetchone(self, sql: str, params: Sequence[Any] = ()) -> dict[str, Any] | None:
        query, bound = _to_psycopg_sql(sql, params)
        from psycopg.rows import dict_row
        with self._conn.cursor(row_factory=dict_row) as cur:
            cur.execute(query, bound)
            row = cur.fetchone()
            return dict(row) if row is not None else None

    def fetchall(self, sql: str, params: Sequence[Any] = ()) -> list[dict[str, Any]]:
        query, bound = _to_psycopg_sql(sql, params)
        from psycopg.rows import dict_row
        with self._conn.cursor(row_factory=dict_row) as cur:
            cur.execute(query, bound)
            return [dict(row) for row in cur.fetchall()]

    def execute(self, sql: str, params: Sequence[Any] = ()) -> int:
        query, bound = _to_psycopg_sql(sql, params)
        with self._conn.cursor() as cur:
            cur.execute(query, bound)
            return cur.rowcount if cur.rowcount is not None else 0


class PostgresDatabase:
    """Real PostgreSQL / Supabase connection pool backed by psycopg 3."""

    def __init__(
        self,
        dsn: str,
        *,
        schema: str = "triapp",
        min_size: int = 1,
        max_size: int = 5,
        connect_timeout: int = 5,
    ) -> None:
        if not re.fullmatch(r"[a-z_][a-z0-9_]*", schema):
            raise ValueError(f"Invalid PostgreSQL schema identifier: {schema}")
        from psycopg_pool import ConnectionPool
        self._schema = schema
        self._pool = ConnectionPool(
            conninfo=dsn,
            min_size=min_size,
            max_size=max_size,
            kwargs={
                "connect_timeout": connect_timeout,
                "options": f"-c search_path={schema}",
            },
            open=True,
        )

    @property
    def dialect(self) -> str:
        return "postgres"

    def fetchone(self, sql: str, params: Sequence[Any] = ()) -> dict[str, Any] | None:
        query, bound = _to_psycopg_sql(sql, params)
        from psycopg.rows import dict_row
        with self._pool.connection() as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(query, bound)
                row = cur.fetchone()
                return dict(row) if row is not None else None

    def fetchall(self, sql: str, params: Sequence[Any] = ()) -> list[dict[str, Any]]:
        query, bound = _to_psycopg_sql(sql, params)
        from psycopg.rows import dict_row
        with self._pool.connection() as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(query, bound)
                return [dict(row) for row in cur.fetchall()]

    def execute(self, sql: str, params: Sequence[Any] = ()) -> int:
        query, bound = _to_psycopg_sql(sql, params)
        with self._pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query, bound)
                rowcount = cur.rowcount if cur.rowcount is not None else 0
            conn.commit()
            return rowcount

    @contextmanager
    def transaction(self) -> Iterator[QueryExecutor]:
        with self._pool.connection() as conn:
            with conn.transaction():
                yield _PostgresTxExecutor(conn)

    def health_check(self) -> bool:
        try:
            row = self.fetchone("SELECT 1 AS ok")
            return row is not None and row.get("ok") == 1
        except Exception:
            return False

    def close(self) -> None:
        self._pool.close()


class _SqliteTxExecutor:
    def __init__(self, conn: sqlite3.Connection) -> None:
        self._conn = conn

    def fetchone(self, sql: str, params: Sequence[Any] = ()) -> dict[str, Any] | None:
        query, bound = _to_sqlite_sql(sql, params)
        cur = self._conn.execute(query, bound)
        row = cur.fetchone()
        return dict(row) if row is not None else None

    def fetchall(self, sql: str, params: Sequence[Any] = ()) -> list[dict[str, Any]]:
        query, bound = _to_sqlite_sql(sql, params)
        cur = self._conn.execute(query, bound)
        return [dict(row) for row in cur.fetchall()]

    def execute(self, sql: str, params: Sequence[Any] = ()) -> int:
        query, bound = _to_sqlite_sql(sql, params)
        cur = self._conn.execute(query, bound)
        return cur.rowcount if cur.rowcount is not None else 0


class SqliteDatabase:
    """Real SQLite engine for deterministic local/CI tests with identical SQL semantics."""

    def __init__(self, path: str = ":memory:") -> None:
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA foreign_keys = ON")

    @property
    def dialect(self) -> str:
        return "sqlite"

    def fetchone(self, sql: str, params: Sequence[Any] = ()) -> dict[str, Any] | None:
        query, bound = _to_sqlite_sql(sql, params)
        cur = self._conn.execute(query, bound)
        row = cur.fetchone()
        return dict(row) if row is not None else None

    def fetchall(self, sql: str, params: Sequence[Any] = ()) -> list[dict[str, Any]]:
        query, bound = _to_sqlite_sql(sql, params)
        cur = self._conn.execute(query, bound)
        return [dict(row) for row in cur.fetchall()]

    def execute(self, sql: str, params: Sequence[Any] = ()) -> int:
        query, bound = _to_sqlite_sql(sql, params)
        cur = self._conn.execute(query, bound)
        self._conn.commit()
        return cur.rowcount if cur.rowcount is not None else 0

    @contextmanager
    def transaction(self) -> Iterator[QueryExecutor]:
        try:
            self._conn.execute("BEGIN")
            yield _SqliteTxExecutor(self._conn)
            self._conn.commit()
        except Exception:
            self._conn.rollback()
            raise

    def apply_core_schema(self) -> None:
        """Apply core TRINITY REBIRTH tables for SQLite test runs."""
        self._conn.executescript(CORE_SQLITE_SCHEMA)
        self._conn.commit()

    def health_check(self) -> bool:
        try:
            row = self.fetchone("SELECT 1 AS ok")
            return row is not None and row.get("ok") == 1
        except Exception:
            return False

    def close(self) -> None:
        self._conn.close()


CORE_SQLITE_SCHEMA = """
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS budget_reservations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  reserved_cents INTEGER NOT NULL CHECK (reserved_cents > 0),
  settled_cents INTEGER CHECK (settled_cents IS NULL OR settled_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('held', 'committed', 'released')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS event_outbox (
  event_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'published', 'dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  next_attempt_at TEXT NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS nexus_jobs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'leased', 'completed', 'failed', 'cancelled')),
  estimated_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_cents >= 0),
  reservation_id TEXT REFERENCES budget_reservations(id) ON DELETE RESTRICT,
  leased_by TEXT,
  lease_expires_at TEXT,
  payload_json TEXT NOT NULL,
  result_json TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS worker_heartbeats (
  worker_id TEXT PRIMARY KEY,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('healthy', 'degraded', 'draining')),
  last_seen_at TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS workspace_memberships (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS budget_policies (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  prepaid_only INTEGER NOT NULL DEFAULT 1,
  daily_cap_cents INTEGER NOT NULL CHECK (daily_cap_cents >= 0),
  weekly_cap_cents INTEGER NOT NULL CHECK (weekly_cap_cents >= 0),
  monthly_cap_cents INTEGER NOT NULL CHECK (monthly_cap_cents >= 0),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hermes_suppressions (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'sms', 'push', 'webhook')),
  recipient TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, channel, recipient)
);

CREATE TABLE IF NOT EXISTS hermes_dispatches (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'sms', 'push', 'webhook')),
  recipient TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('sent', 'blocked_suppressed', 'blocked_quiet_hours', 'blocked_unconfigured', 'failed')
  ),
  reason TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (workspace_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  objective TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'paused', 'completed', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS missions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  objective TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'critical')),
  autonomy_level INTEGER NOT NULL CHECK (autonomy_level BETWEEN 0 AND 5),
  budget_cap_cents INTEGER NOT NULL CHECK (budget_cap_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('proposed', 'approved', 'running', 'paused', 'completed', 'failed', 'cancelled')),
  stop_conditions_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mission_agent_steps (
  job_id text PRIMARY KEY REFERENCES nexus_jobs(id) ON DELETE CASCADE,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  mission_id text NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  step_key text NOT NULL,
  actor_user_id text NOT NULL,
  plan_sha256 text NOT NULL,
  spec_json text NOT NULL,
  created_at text NOT NULL,
  UNIQUE (workspace_id, mission_id, step_key)
);
CREATE TABLE IF NOT EXISTS mission_agent_dependencies (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  job_id text NOT NULL REFERENCES mission_agent_steps(job_id) ON DELETE CASCADE,
  prerequisite_job_id text NOT NULL REFERENCES mission_agent_steps(job_id) ON DELETE CASCADE,
  PRIMARY KEY (job_id, prerequisite_job_id),
  CHECK (job_id <> prerequisite_job_id)
);

CREATE TABLE IF NOT EXISTS memory_records (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (
    category IN (
      'executive', 'personal', 'business', 'project', 'episodic',
      'semantic', 'procedural', 'creative', 'technical', 'commercial', 'financial'
    )
  ),
  epistemic_type TEXT NOT NULL CHECK (epistemic_type IN ('verified_fact', 'hypothesis', 'decision')),
  provenance TEXT NOT NULL,
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  sensitivity TEXT NOT NULL CHECK (sensitivity IN ('public', 'internal', 'confidential', 'owner_private')),
  content TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quality_inspections (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (
    target_type IN ('software', 'creative_asset', 'digital_product', 'mission_output', 'art_3d')
  ),
  target_id TEXT NOT NULL,
  inspector TEXT NOT NULL CHECK (inspector = 'SENTINEL'),
  passed INTEGER NOT NULL,
  critical_defects_json TEXT NOT NULL,
  evidence_summary TEXT NOT NULL,
  inspected_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  checkout_enabled INTEGER NOT NULL DEFAULT 0,
  stripe_price_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (workspace_id, code)
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  customer_ref TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  status TEXT NOT NULL CHECK (
    status IN ('pending_payment', 'payment_verified', 'fulfilled', 'refunded', 'disputed')
  ),
  external_payment_id TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entitlements (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  customer_ref TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked', 'expired')),
  granted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS financial_transactions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  category TEXT NOT NULL CHECK (
    category IN (
      'gross_sale', 'collected_revenue', 'settled_cash', 'refund', 'chargeback',
      'payment_fee', 'fulfillment_cost', 'provider_cost', 'infrastructure_cost',
      'operating_expense', 'tax_provision'
    )
  ),
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  external_ref TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  occurred_at TEXT NOT NULL,
  UNIQUE (workspace_id, category, external_ref)
);

CREATE TABLE IF NOT EXISTS emergency_controls (
  scope_type TEXT NOT NULL CHECK (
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
  scope_id TEXT NOT NULL,
  halted INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (scope_type, scope_id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'failed')),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tool_invocations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  risk_level TEXT NOT NULL CHECK (risk_level IN ('read_only', 'write_internal', 'external_side_effect', 'financial')),
  status TEXT NOT NULL CHECK (status IN ('succeeded', 'blocked', 'failed')),
  reservation_id TEXT REFERENCES budget_reservations(id) ON DELETE RESTRICT,
  input_hash TEXT NOT NULL,
  output_json TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS approval_requests (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL,
  action_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  estimated_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  decided_by TEXT,
  decision_reason TEXT,
  payload_hash TEXT,
  expires_at TEXT,
  consumed_at TEXT,
  consumed_by TEXT,
  business_id TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE IF NOT EXISTS model_usage_logs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  mission_id TEXT,
  provider TEXT NOT NULL,
  model_id TEXT NOT NULL,
  reservation_id TEXT REFERENCES budget_reservations(id) ON DELETE RESTRICT,
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('succeeded', 'blocked', 'failed')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feature_flags (
  flag_key TEXT NOT NULL,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('global', 'environment', 'workspace', 'provider', 'agent', 'commercial')),
  scope_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  owner TEXT NOT NULL,
  purpose TEXT NOT NULL,
  rollback_behavior TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (flag_key, scope_type, scope_id)
);

CREATE TABLE IF NOT EXISTS webhook_receipts (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  signature_verified INTEGER NOT NULL,
  payload_sha256 TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('accepted', 'processed', 'rejected', 'duplicate')),
  received_at TEXT NOT NULL,
  UNIQUE (provider, external_event_id)
);

CREATE TABLE IF NOT EXISTS private_assets (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL,
  asset_type TEXT NOT NULL CHECK (asset_type IN ('digital_product', 'art_design', 'video', 'image', 'document', 'software_artifact', 'agent_evidence')),
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
  sha256_checksum TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hermes_sessions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT,
  mission_id TEXT,
  owner_user_id TEXT NOT NULL,
  agent_role TEXT NOT NULL CHECK (agent_role IN ('APEX', 'TRINITY', 'NEXUS', 'SENTINEL', 'FINANCE')),
  hermes_session_ref TEXT NOT NULL UNIQUE,
  model_config_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS skills_registry (
  skill_id TEXT NOT NULL,
  version TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  purpose TEXT NOT NULL,
  procedure_json TEXT NOT NULL,
  required_tools_json TEXT NOT NULL,
  max_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (max_cost_cents >= 0),
  lifecycle_status TEXT NOT NULL CHECK (lifecycle_status IN ('experimental', 'certified', 'deprecated', 'revoked')),
  provenance TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (skill_id, version, workspace_id)
);

CREATE TABLE IF NOT EXISTS mcp_servers (
  server_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source_repo TEXT NOT NULL,
  pinned_version TEXT NOT NULL,
  license TEXT NOT NULL,
  permission_scope TEXT NOT NULL,
  network_policy TEXT NOT NULL,
  cost_policy TEXT NOT NULL,
  timeout_ms INTEGER NOT NULL DEFAULT 15000 CHECK (timeout_ms > 0),
  enabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_documents (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
  source_attribution TEXT NOT NULL,
  parsed_text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (workspace_id, content_sha256)
);

CREATE TABLE IF NOT EXISTS brand_profiles (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL UNIQUE REFERENCES workspaces(id) ON DELETE CASCADE,
  brand_name TEXT NOT NULL,
  positioning TEXT NOT NULL,
  voice_tone TEXT NOT NULL,
  palette_json TEXT NOT NULL,
  typography_json TEXT NOT NULL,
  prohibited_elements_json TEXT NOT NULL DEFAULT '[]',
  approved_claims_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_references (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  material_notes TEXT NOT NULL,
  dimensions_json TEXT NOT NULL DEFAULT '{}',
  preservation_rules_json TEXT NOT NULL DEFAULT '[]',
  asset_id TEXT REFERENCES private_assets(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS creative_campaigns (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT,
  title TEXT NOT NULL,
  commercial_objective TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'draft', 'researching', 'strategy_ready', 'concept_ready', 'script_ready',
    'storyboard_ready', 'generating_images', 'inspecting_images', 'generating_video',
    'editing', 'inspecting_final_media', 'awaiting_approval', 'approved',
    'scheduled', 'publishing', 'published', 'measuring_performance',
    'completed', 'blocked', 'failed', 'cancelled'
  )),
  budget_cap_cents INTEGER NOT NULL DEFAULT 0 CHECK (budget_cap_cents >= 0 AND budget_cap_cents <= 500),
  visual_bible_json TEXT NOT NULL DEFAULT '{}',
  script_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS creative_scenes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES creative_campaigns(id) ON DELETE CASCADE,
  scene_number INTEGER NOT NULL CHECK (scene_number >= 1),
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 1 AND duration_seconds <= 60),
  image_prompt TEXT NOT NULL,
  motion_prompt TEXT NOT NULL DEFAULT '',
  keyframe_asset_id TEXT REFERENCES private_assets(id) ON DELETE SET NULL,
  video_asset_id TEXT REFERENCES private_assets(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'image_ready', 'video_ready', 'rejected', 'approved')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (campaign_id, scene_number)
);

CREATE TABLE IF NOT EXISTS media_generation_jobs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES creative_campaigns(id) ON DELETE CASCADE,
  scene_id TEXT REFERENCES creative_scenes(id) ON DELETE SET NULL,
  provider TEXT NOT NULL CHECK (provider IN ('openai_images', 'ltx_direct', 'elevenlabs')),
  model TEXT NOT NULL,
  generation_type TEXT NOT NULL CHECK (generation_type IN ('text_to_image', 'image_edit', 'text_to_video', 'image_to_video', 'narration')),
  idempotency_key TEXT NOT NULL,
  prompt TEXT NOT NULL,
  estimated_cost_cents INTEGER NOT NULL CHECK (estimated_cost_cents >= 0 AND estimated_cost_cents <= 500),
  actual_cost_cents INTEGER CHECK (actual_cost_cents IS NULL OR actual_cost_cents >= 0),
  reservation_id TEXT REFERENCES budget_reservations(id) ON DELETE RESTRICT,
  provider_job_ref TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  result_asset_id TEXT REFERENCES private_assets(id) ON DELETE SET NULL,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS editable_timelines (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES creative_campaigns(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  tracks_json TEXT NOT NULL,
  export_settings_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS carousel_compositions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES creative_campaigns(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  slides_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'inspected', 'approved', 'exported')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS publication_schedules (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES creative_campaigns(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('instagram_reels', 'instagram_carousel', 'tiktok', 'youtube_shorts', 'facebook', 'linkedin')),
  ghl_account_ref TEXT NOT NULL,
  approved_asset_id TEXT NOT NULL REFERENCES private_assets(id) ON DELETE RESTRICT,
  approved_asset_version INTEGER NOT NULL CHECK (approved_asset_version >= 1),
  caption TEXT NOT NULL,
  scheduled_for TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/New_York',
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'publishing', 'published', 'failed', 'cancelled')),
  external_post_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS model_registry (
  canonical_model_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_model_id TEXT NOT NULL,
  route_combo TEXT NOT NULL,
  billing_category TEXT NOT NULL CHECK (billing_category IN (
    'deterministic', 'cached', 'local', 'free_quota', 'subscription_allowance',
    'promo_credits', 'prepaid_credits', 'metered_paid', 'unknown'
  )),
  context_window INTEGER NOT NULL CHECK (context_window > 0),
  supports_tools INTEGER NOT NULL DEFAULT 0,
  supports_structured_output INTEGER NOT NULL DEFAULT 0,
  supports_vision INTEGER NOT NULL DEFAULT 0,
  max_privacy_tier TEXT NOT NULL CHECK (max_privacy_tier IN ('public', 'internal', 'confidential', 'highly_restricted')),
  commercial_eligible INTEGER NOT NULL DEFAULT 0,
  estimated_cost_cents_per_call INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_cents_per_call >= 0),
  health_status TEXT NOT NULL DEFAULT 'healthy' CHECK (health_status IN (
    'healthy', 'degraded', 'rate_limited', 'quota_exhausted', 'unavailable', 'disabled'
  )),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prompt_registry (
  prompt_id TEXT NOT NULL,
  version TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_role TEXT NOT NULL,
  purpose TEXT NOT NULL,
  system_prompt TEXT NOT NULL,
  token_budget INTEGER NOT NULL CHECK (token_budget > 0),
  approval_state TEXT NOT NULL CHECK (approval_state IN ('draft', 'approved', 'deprecated')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (prompt_id, version, workspace_id)
);

CREATE TABLE IF NOT EXISTS knowledge_packs (
  pack_id TEXT NOT NULL,
  version TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  content_json TEXT NOT NULL,
  privacy_tier TEXT NOT NULL CHECK (privacy_tier IN ('public', 'internal', 'confidential', 'highly_restricted')),
  content_sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (pack_id, version, workspace_id)
);

CREATE TABLE IF NOT EXISTS inference_cache (
  cache_key TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  route_id TEXT NOT NULL,
  dependency_version TEXT NOT NULL,
  privacy_tier TEXT NOT NULL CHECK (privacy_tier IN ('public', 'internal')),
  response_json TEXT NOT NULL,
  tokens_saved INTEGER NOT NULL DEFAULT 0 CHECK (tokens_saved >= 0),
  hit_count INTEGER NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS routing_decisions (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  operating_mode TEXT NOT NULL CHECK (operating_mode IN ('FREE_ONLY', 'ECONOMY', 'BALANCED', 'PREMIUM', 'SUBSCRIPTION_PREFERRED', 'EMERGENCY')),
  requested_capability TEXT NOT NULL,
  selected_model_id TEXT NOT NULL,
  selected_provider TEXT NOT NULL,
  billing_category TEXT NOT NULL,
  cache_hit INTEGER NOT NULL DEFAULT 0,
  estimated_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_cents >= 0),
  actual_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (actual_cost_cents >= 0),
  routing_reason TEXT NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  outcome TEXT NOT NULL CHECK (outcome IN ('succeeded', 'blocked', 'failed', 'waiting_for_owner')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subscription_entitlements (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  plan_name TEXT NOT NULL,
  integration_mode TEXT NOT NULL CHECK (integration_mode IN ('official_oauth', 'owner_assisted', 'api_credits')),
  eligible_capabilities_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'unverified', 'exhausted', 'revoked')),
  last_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS semantic_cache_entries (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  route_id TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  dependency_version TEXT NOT NULL,
  privacy_tier TEXT NOT NULL CHECK (privacy_tier IN ('public', 'internal')),
  normalized_input TEXT NOT NULL,
  embedding_json TEXT NOT NULL,
  embedding_dimensions INTEGER NOT NULL CHECK (embedding_dimensions > 0),
  response_json TEXT NOT NULL,
  tokens_saved INTEGER NOT NULL DEFAULT 0 CHECK (tokens_saved >= 0),
  hit_count INTEGER NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS certification_evidence (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  capability_id TEXT NOT NULL,
  requirement_id TEXT NOT NULL,
  test_id TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('development', 'test', 'sandbox', 'staging', 'production')),
  source_commit TEXT NOT NULL,
  verification_method TEXT NOT NULL CHECK (verification_method IN (
    'static_verification', 'simulated_verification', 'sandbox_verification',
    'live_integration_verification', 'physical_device_verification', 'production_verification'
  )),
  result TEXT NOT NULL CHECK (result IN ('passed', 'failed', 'blocked')),
  evidence_ref TEXT NOT NULL,
  limitations TEXT NOT NULL DEFAULT '',
  expires_at TEXT,
  executed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS journey_certifications (
  journey_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'unverified', 'static_verified', 'sandbox_verified',
    'live_verified', 'physical_device_verified', 'externally_blocked', 'failed'
  )),
  verification_method TEXT NOT NULL,
  evidence_ref TEXT NOT NULL DEFAULT '',
  blocker_reason TEXT,
  last_verified_at TEXT NOT NULL,
  PRIMARY KEY (journey_id, workspace_id)
);

CREATE TABLE IF NOT EXISTS system_health_probes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  component TEXT NOT NULL,
  health_state TEXT NOT NULL CHECK (health_state IN (
    'verified_operational', 'degraded', 'unavailable', 'authentication_required',
    'quota_exhausted', 'budget_blocked', 'unverified', 'disabled'
  )),
  latency_ms INTEGER NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  details_json TEXT NOT NULL DEFAULT '{}',
  checked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS repair_incidents (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  capability_id TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  root_cause TEXT NOT NULL,
  regression_test_ref TEXT NOT NULL,
  proposed_branch TEXT NOT NULL,
  touches_governance_or_finance INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('open', 'reproduced', 'patch_proposed', 'verified', 'rejected_policy')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS commercial_offers (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  offer_code TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('high_ticket_service', 'digital_product', 'subscription', 'custom_automation')),
  active_price_cents INTEGER NOT NULL CHECK (active_price_cents >= 0),
  estimated_margin_bps INTEGER NOT NULL CHECK (estimated_margin_bps BETWEEN 0 AND 10000),
  turnaround_days INTEGER NOT NULL CHECK (turnaround_days >= 0),
  deliverables_json TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, offer_code)
);

CREATE TABLE IF NOT EXISTS commercial_opportunities (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  estimated_revenue_cents INTEGER NOT NULL CHECK (estimated_revenue_cents >= 0),
  expected_margin_bps INTEGER NOT NULL CHECK (expected_margin_bps BETWEEN 0 AND 10000),
  startup_cost_cents INTEGER NOT NULL CHECK (startup_cost_cents >= 0),
  time_to_first_sale_days INTEGER NOT NULL CHECK (time_to_first_sale_days >= 1),
  risk_score INTEGER NOT NULL CHECK (risk_score BETWEEN 1 AND 10),
  compliance_verified INTEGER NOT NULL DEFAULT 0,
  expected_value_score INTEGER NOT NULL,
  evidence_summary TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('evaluated', 'experimenting', 'approved', 'rejected')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sales_leads (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_channel TEXT NOT NULL CHECK (contact_channel IN ('email', 'instagram', 'linkedin', 'whatsapp', 'ghl_form')),
  contact_handle TEXT NOT NULL,
  qualification_score INTEGER NOT NULL CHECK (qualification_score BETWEEN 0 AND 100),
  consent_verified INTEGER NOT NULL DEFAULT 0,
  opted_out INTEGER NOT NULL DEFAULT 0,
  stage TEXT NOT NULL CHECK (stage IN ('discovered', 'qualified', 'proposal_prepared', 'contacted', 'booked', 'closed_won', 'closed_lost')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sales_proposals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  lead_id TEXT NOT NULL REFERENCES sales_leads(id) ON DELETE CASCADE,
  offer_id TEXT NOT NULL REFERENCES commercial_offers(id) ON DELETE RESTRICT,
  quoted_price_cents INTEGER NOT NULL CHECK (quoted_price_cents >= 0),
  proposal_summary TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'sent', 'accepted', 'declined')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lex_executive_handoffs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  anonymous_matter_ref TEXT NOT NULL,
  status TEXT NOT NULL,
  urgency TEXT NOT NULL CHECK (urgency IN ('low', 'normal', 'high', 'critical')),
  verified_deadline TEXT,
  required_action TEXT NOT NULL,
  estimated_minutes INTEGER NOT NULL CHECK (estimated_minutes >= 0),
  confidence_level REAL NOT NULL CHECK (confidence_level >= 0 AND confidence_level <= 1),
  uncertainties TEXT NOT NULL DEFAULT '',
  authorized_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS learning_records (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_domain TEXT NOT NULL CHECK (source_domain IN (
    'sales', 'content', 'campaign', 'tool_execution', 'regression', 'owner_feedback', 'profitability', 'workflow'
  )),
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failure', 'mixed')),
  observation TEXT NOT NULL,
  lesson_learned TEXT NOT NULL,
  proposed_action TEXT NOT NULL,
  touches_governance_or_finance INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('recorded', 'skill_proposed', 'applied', 'rejected_policy')),
  evidence_ref TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS experiments (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  domain TEXT NOT NULL,
  champion_ref TEXT NOT NULL,
  challenger_ref TEXT NOT NULL,
  metric_name TEXT NOT NULL,
  champion_score REAL NOT NULL DEFAULT 0,
  challenger_score REAL NOT NULL DEFAULT 0,
  sample_size INTEGER NOT NULL DEFAULT 0 CHECK (sample_size >= 0),
  winner TEXT NOT NULL CHECK (winner IN ('pending', 'champion', 'challenger', 'inconclusive')),
  status TEXT NOT NULL CHECK (status IN ('running', 'concluded', 'rolled_back')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS business_procedures (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  department TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('teach_apex', 'sop_document', 'transcript', 'workflow_export')),
  raw_content_sha256 TEXT NOT NULL,
  extracted_steps_json TEXT NOT NULL,
  required_inputs_json TEXT NOT NULL,
  expected_outputs_json TEXT NOT NULL,
  restrictions_json TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS skill_packages (
  skill_id TEXT NOT NULL,
  version TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  department TEXT NOT NULL,
  slash_command TEXT,
  skill_markdown TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  workflow_graph_json TEXT NOT NULL,
  risk_level TEXT NOT NULL CHECK (risk_level IN ('low', 'moderate', 'high', 'critical')),
  lifecycle_state TEXT NOT NULL CHECK (lifecycle_state IN (
    'DISCOVERED', 'DRAFT', 'SPECIFIED', 'IMPLEMENTED', 'TESTING', 'REVIEW_REQUIRED',
    'CERTIFIED', 'ACTIVE', 'PAUSED', 'DEPRECATED', 'REJECTED', 'FAILED_CERTIFICATION', 'ARCHIVED', 'REVOKED'
  )),
  rollback_version TEXT,
  provenance TEXT NOT NULL,
  last_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (skill_id, version, workspace_id)
);

CREATE TABLE IF NOT EXISTS skill_evaluation_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  skill_id TEXT NOT NULL,
  skill_version TEXT NOT NULL,
  cases_total INTEGER NOT NULL CHECK (cases_total >= 0),
  cases_passed INTEGER NOT NULL CHECK (cases_passed >= 0),
  sentinel_certified INTEGER NOT NULL DEFAULT 0,
  estimated_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_cents >= 0),
  report_json TEXT NOT NULL,
  executed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS automation_opportunities (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  process_name TEXT NOT NULL,
  department TEXT NOT NULL,
  executions_per_month INTEGER NOT NULL CHECK (executions_per_month >= 0),
  manual_minutes_per_exec INTEGER NOT NULL CHECK (manual_minutes_per_exec >= 0),
  review_minutes_per_exec INTEGER NOT NULL CHECK (review_minutes_per_exec >= 0),
  hourly_labor_cents INTEGER NOT NULL CHECK (hourly_labor_cents >= 0),
  monthly_ai_cost_cents INTEGER NOT NULL CHECK (monthly_ai_cost_cents >= 0),
  estimated_monthly_minutes_saved INTEGER NOT NULL CHECK (estimated_monthly_minutes_saved >= 0),
  estimated_monthly_labor_capacity_cents INTEGER NOT NULL,
  estimated_net_monthly_value_cents INTEGER NOT NULL,
  recommended_mode TEXT NOT NULL CHECK (recommended_mode IN ('deterministic', 'hybrid_ai', 'manual_keep')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS skill_schedules (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  skill_id TEXT NOT NULL,
  cron_expression TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Bogota',
  missed_run_policy TEXT NOT NULL DEFAULT 'run_once' CHECK (missed_run_policy IN ('skip', 'run_once')),
  max_executions INTEGER NOT NULL DEFAULT 1000,
  executions_count INTEGER NOT NULL DEFAULT 0,
  input_json TEXT NOT NULL DEFAULT '{}',
  paused INTEGER NOT NULL DEFAULT 0,
  next_run_at TEXT NOT NULL,
  last_run_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prospect_businesses (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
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
  suppressed INTEGER NOT NULL DEFAULT 0,
  stage TEXT NOT NULL DEFAULT 'Discovered',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, canonical_domain)
);

CREATE TABLE IF NOT EXISTS creative_previews (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  prospect_id TEXT NOT NULL REFERENCES prospect_businesses(id) ON DELETE CASCADE,
  preview_type TEXT NOT NULL CHECK (preview_type IN ('product_hero', 'visual_campaign', 'storyboard', 'brand_diagnosis')),
  estimated_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_cents >= 0),
  expected_contribution_cents INTEGER NOT NULL DEFAULT 0,
  sentinel_score INTEGER NOT NULL DEFAULT 0 CHECK (sentinel_score BETWEEN 0 AND 100),
  sentinel_certified INTEGER NOT NULL DEFAULT 0,
  hard_failure_reason TEXT,
  private_asset_id TEXT,
  public_release_authorized INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recurring_subscriptions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL,
  offer_code TEXT NOT NULL,
  monthly_price_cents INTEGER NOT NULL CHECK (monthly_price_cents > 0),
  contracted_deliverables_per_period INTEGER NOT NULL CHECK (contracted_deliverables_per_period > 0),
  delivered_this_period INTEGER NOT NULL DEFAULT 0 CHECK (delivered_this_period >= 0),
  direct_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (direct_cost_cents >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customer_referrals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  referring_customer TEXT NOT NULL,
  referred_business TEXT NOT NULL,
  communication_eligible INTEGER NOT NULL DEFAULT 0,
  verified_revenue_cents INTEGER NOT NULL DEFAULT 0 CHECK (verified_revenue_cents >= 0),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS integration_sync_mappings (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  external_provider TEXT NOT NULL,
  external_account_id TEXT NOT NULL,
  external_entity_type TEXT NOT NULL,
  internal_entity_id TEXT NOT NULL,
  external_entity_id TEXT NOT NULL,
  source_of_truth TEXT NOT NULL CHECK (source_of_truth IN ('ghl', 'triapp', 'payment_processor')),
  last_known_version INTEGER NOT NULL DEFAULT 1 CHECK (last_known_version >= 1),
  sync_status TEXT NOT NULL CHECK (sync_status IN ('synced', 'pending_verification', 'conflict', 'failed')),
  conflict_state TEXT,
  payload_checksum TEXT NOT NULL DEFAULT '',
  last_synced_at TEXT NOT NULL,
  last_verified_at TEXT,
  UNIQUE (workspace_id, external_provider, external_entity_type, internal_entity_id)
);

CREATE TABLE IF NOT EXISTS youtube_production_plans (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel_handle TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('educational_faceless', 'original_ranking_editorial', 'product_showcase')),
  topic TEXT NOT NULL,
  stage TEXT NOT NULL,
  rights_validated INTEGER NOT NULL DEFAULT 0,
  license_type TEXT NOT NULL CHECK (license_type IN ('original_trinity', 'licensed_stock', 'public_domain')),
  ranking_items_json TEXT NOT NULL DEFAULT '[]',
  revenue_status TEXT NOT NULL DEFAULT 'forecast_only_unverified',
  verified_ad_revenue_cents INTEGER NOT NULL DEFAULT 0 CHECK (verified_ad_revenue_cents >= 0),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS persistent_goals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  business_objective TEXT NOT NULL,
  target_outcome TEXT NOT NULL,
  current_baseline TEXT NOT NULL,
  success_metric TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  autonomy_level TEXT NOT NULL CHECK (autonomy_level IN ('L0_OBSERVE', 'L1_PREPARE', 'L2_EXECUTE_INTERNAL', 'L3_DELEGATED_EXTERNAL', 'L4_CONTINUOUS_MANAGED')),
  dependencies_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'blocked', 'paused')),
  progress_pct INTEGER NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  supporting_evidence_json TEXT NOT NULL DEFAULT '[]',
  next_action TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_graph_edges (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  from_type TEXT NOT NULL,
  from_id TEXT NOT NULL,
  relation TEXT NOT NULL,
  to_type TEXT NOT NULL,
  to_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delivery_records (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  contracted_deliverables_json TEXT NOT NULL DEFAULT '[]',
  manifest_items_json TEXT NOT NULL DEFAULT '[]',
  artifact_count INTEGER NOT NULL DEFAULT 0 CHECK (artifact_count >= 0),
  access_scope TEXT NOT NULL DEFAULT 'private_customer_only' CHECK (access_scope IN ('private_customer_only')),
  delivered_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS revision_requests (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  affected_scenes_json TEXT NOT NULL DEFAULT '[]',
  decision TEXT NOT NULL CHECK (decision IN ('in_scope_scene_regen', 'out_of_scope_quote_required')),
  estimated_direct_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (estimated_direct_cost_cents >= 0),
  quoted_additional_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (quoted_additional_price_cents >= 0),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customer_feedback (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  satisfaction_score INTEGER NOT NULL CHECK (satisfaction_score BETWEEN 1 AND 5),
  feedback_text TEXT NOT NULL,
  repeat_order_interest INTEGER NOT NULL DEFAULT 0,
  testimonial_authorized INTEGER NOT NULL DEFAULT 0,
  portfolio_authorized INTEGER NOT NULL DEFAULT 0,
  recorded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portfolio_items (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  ownership_type TEXT NOT NULL CHECK (ownership_type IN ('speculative_demo', 'authorized_client_work')),
  deliverable_type TEXT NOT NULL,
  customer_authorization_verified INTEGER NOT NULL DEFAULT 0,
  publishing_restrictions TEXT NOT NULL DEFAULT 'private_only',
  verified_evidence_summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customer_profiles (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  normalized_email TEXT NOT NULL,
  normalized_phone TEXT,
  full_name TEXT NOT NULL,
  acquisition_source TEXT NOT NULL DEFAULT 'direct',
  consent_status TEXT NOT NULL DEFAULT 'pending' CHECK (consent_status IN ('pending', 'granted', 'revoked', 'opted_out')),
  journey_state TEXT NOT NULL DEFAULT 'identified_lead' CHECK (journey_state IN (
    'anonymous_visitor', 'identified_lead', 'qualified_lead', 'engaged_prospect',
    'appointment_scheduled', 'proposal_delivered', 'checkout_initiated', 'payment_pending',
    'payment_confirmed', 'fulfillment_pending', 'product_delivered', 'active_customer',
    'support_requested', 'renewal_pending', 'retained_customer', 'refunded_customer', 'churned_customer'
  )),
  external_ghl_contact_id TEXT,
  ambiguous_merge_flagged INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, normalized_email)
);

CREATE TABLE IF NOT EXISTS customer_conversations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customer_profiles(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('ghl_email', 'ghl_sms', 'ghl_whatsapp', 'inbound_form', 'tri_portal')),
  latest_message TEXT NOT NULL,
  intent TEXT NOT NULL CHECK (intent IN ('purchase_intent', 'sales_objection', 'refund_request', 'technical_support', 'high_ticket_opportunity', 'general_inquiry')),
  sentiment TEXT NOT NULL CHECK (sentiment IN ('positive', 'neutral', 'negative', 'urgent')),
  urgency TEXT NOT NULL CHECK (urgency IN ('low', 'medium', 'high', 'critical')),
  assigned_agent_id TEXT,
  draft_reply TEXT,
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'sent', 'escalated')),
  unread INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS commercial_checkout_bindings (
  order_id text PRIMARY KEY REFERENCES orders(id) ON DELETE RESTRICT,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  customer_id text NOT NULL REFERENCES customer_profiles(id) ON DELETE RESTRICT,
  approval_id text NOT NULL UNIQUE REFERENCES approval_requests(id) ON DELETE RESTRICT,
  request_sha256 text NOT NULL,
  ghl_contact_id text NOT NULL,
  ghl_opportunity_id text NOT NULL,
  stripe_session_id text UNIQUE,
  checkout_url text,
  status text NOT NULL CHECK (status IN ('claimed','session_created','reconciliation_required')),
  created_at text NOT NULL,
  updated_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS commercial_funnels (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  offer_code TEXT NOT NULL,
  funnel_url TEXT NOT NULL,
  checkout_configured INTEGER NOT NULL DEFAULT 0,
  fulfillment_connected INTEGER NOT NULL DEFAULT 0,
  mobile_verified INTEGER NOT NULL DEFAULT 0,
  sandbox_checkout_verified INTEGER NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 0,
  visitors_count INTEGER NOT NULL DEFAULT 0 CHECK (visitors_count >= 0),
  checkout_initiations INTEGER NOT NULL DEFAULT 0 CHECK (checkout_initiations >= 0),
  completed_purchases INTEGER NOT NULL DEFAULT 0 CHECK (completed_purchases >= 0),
  payment_failures INTEGER NOT NULL DEFAULT 0 CHECK (payment_failures >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS content_attributions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  content_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  attribution_model TEXT NOT NULL CHECK (attribution_model IN ('first_touch', 'last_touch', 'assisted', 'direct', 'unknown')),
  verified_revenue_cents INTEGER NOT NULL DEFAULT 0 CHECK (verified_revenue_cents >= 0),
  recorded_at TEXT NOT NULL,
  UNIQUE (workspace_id, order_id, attribution_model)
);

CREATE TABLE IF NOT EXISTS idea_inbox (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  description TEXT NOT NULL,
  business_area TEXT NOT NULL,
  source_channel TEXT NOT NULL DEFAULT 'tri_voice' CHECK (source_channel IN ('tri_voice', 'tri_text', 'hq_console', 'apex_discovery', 'external_signal')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'critical')),
  triage_status TEXT NOT NULL DEFAULT 'captured' CHECK (triage_status IN ('captured', 'execute_now', 'research', 'attach_to_project', 'defer', 'archive')),
  attached_project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  duplicate_of_id TEXT REFERENCES idea_inbox(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS venture_proposals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  business_model TEXT NOT NULL,
  operating_stage TEXT NOT NULL DEFAULT 'IDEA' CHECK (operating_stage IN (
    'IDEA', 'RESEARCHING', 'VALIDATING', 'BUILDING', 'LAUNCH_READY',
    'ACTIVE', 'PROFITABLE', 'SCALING', 'PAUSED', 'RETIRED'
  )),
  target_customer TEXT NOT NULL,
  problem_statement TEXT NOT NULL,
  estimated_unit_price_cents INTEGER NOT NULL CHECK (estimated_unit_price_cents >= 0),
  estimated_unit_cost_cents INTEGER NOT NULL CHECK (estimated_unit_cost_cents >= 0),
  validation_budget_cents INTEGER NOT NULL DEFAULT 0 CHECK (validation_budget_cents >= 0),
  gates_json TEXT NOT NULL DEFAULT '{}',
  launch_approved INTEGER NOT NULL DEFAULT 0,
  owner_approved_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS art_collections (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('accessible', 'signature', 'collector_edition', 'monumental', 'custom_commission')),
  edition_size INTEGER NOT NULL DEFAULT 1 CHECK (edition_size >= 1),
  physical_engineering_validated INTEGER NOT NULL DEFAULT 0,
  manufacturable INTEGER NOT NULL DEFAULT 0,
  resin_and_material_cents INTEGER NOT NULL DEFAULT 0 CHECK (resin_and_material_cents >= 0),
  printing_time_cents INTEGER NOT NULL DEFAULT 0 CHECK (printing_time_cents >= 0),
  failed_print_allowance_cents INTEGER NOT NULL DEFAULT 0 CHECK (failed_print_allowance_cents >= 0),
  post_processing_cents INTEGER NOT NULL DEFAULT 0 CHECK (post_processing_cents >= 0),
  finishing_cents INTEGER NOT NULL DEFAULT 0 CHECK (finishing_cents >= 0),
  packaging_cents INTEGER NOT NULL DEFAULT 0 CHECK (packaging_cents >= 0),
  shipping_and_insurance_cents INTEGER NOT NULL DEFAULT 0 CHECK (shipping_and_insurance_cents >= 0),
  payment_fees_cents INTEGER NOT NULL DEFAULT 0 CHECK (payment_fees_cents >= 0),
  returns_allowance_cents INTEGER NOT NULL DEFAULT 0 CHECK (returns_allowance_cents >= 0),
  target_price_cents INTEGER NOT NULL CHECK (target_price_cents >= 0),
  contribution_margin_cents INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS business_playbooks (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('acquisition', 'fulfillment', 'retention', 'product_launch', 'pricing', 'operations', 'expansion')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  preconditions_json TEXT NOT NULL DEFAULT '[]',
  steps_json TEXT NOT NULL DEFAULT '[]',
  estimated_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_cents >= 0),
  risk_level TEXT NOT NULL DEFAULT 'medium' CHECK (risk_level IN ('low', 'medium', 'high', 'critical')),
  approval_required INTEGER NOT NULL DEFAULT 1,
  success_criteria TEXT NOT NULL,
  validated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, slug, version)
);

CREATE TABLE IF NOT EXISTS execution_traces (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  agent_id TEXT NOT NULL,
  capability_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('started', 'completed', 'failed', 'blocked', 'halted')),
  cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  error_classification TEXT,
  evidence_ref TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oss_evaluations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  repo_url TEXT NOT NULL,
  category TEXT NOT NULL,
  license TEXT NOT NULL,
  pinned_version TEXT,
  maintenance_score INTEGER NOT NULL CHECK (maintenance_score BETWEEN 0 AND 100),
  security_score INTEGER NOT NULL CHECK (security_score BETWEEN 0 AND 100),
  compatibility_score INTEGER NOT NULL CHECK (compatibility_score BETWEEN 0 AND 100),
  commercial_value_score INTEGER NOT NULL CHECK (commercial_value_score BETWEEN 0 AND 100),
  decision TEXT NOT NULL CHECK (decision IN ('approved_poc', 'approved_pinned', 'deferred', 'rejected')),
  rationale TEXT NOT NULL,
  evaluated_at TEXT NOT NULL,
  UNIQUE (workspace_id, repo_url)
);

CREATE TABLE IF NOT EXISTS compute_benchmarks (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  engine TEXT NOT NULL CHECK (engine IN ('ollama', 'llama_cpp', 'cloud_omniroute', 'cloud_neokens', 'deterministic')),
  model_name TEXT NOT NULL,
  reasoning_score INTEGER NOT NULL CHECK (reasoning_score BETWEEN 0 AND 100),
  tool_call_accuracy_pct INTEGER NOT NULL CHECK (tool_call_accuracy_pct BETWEEN 0 AND 100),
  structured_output_pct INTEGER NOT NULL CHECK (structured_output_pct BETWEEN 0 AND 100),
  latency_ms INTEGER NOT NULL CHECK (latency_ms >= 0),
  memory_mb INTEGER NOT NULL CHECK (memory_mb >= 0),
  estimated_cost_per_1k_cents INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_per_1k_cents >= 0),
  paid_gpu_required INTEGER NOT NULL DEFAULT 0,
  owner_gpu_approved INTEGER NOT NULL DEFAULT 0,
  approved_for_routing INTEGER NOT NULL DEFAULT 0,
  benchmarked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS voice_sessions (
  session_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'es' CHECK (language IN ('es', 'en')),
  audio_state TEXT NOT NULL DEFAULT 'idle' CHECK (audio_state IN ('idle', 'speaking', 'interrupted')),
  operation_state TEXT NOT NULL DEFAULT 'idle' CHECK (operation_state IN ('idle', 'running', 'completed', 'cancelled')),
  active_operation_id TEXT,
  last_result_json TEXT,
  turn_count INTEGER NOT NULL DEFAULT 0 CHECK (turn_count >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS design_showroom_sessions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL,
  brand_preset TEXT NOT NULL DEFAULT 'atome_design' CHECK (brand_preset IN ('atome_design', 'only_home_demo', 'custom_workspace')),
  mode TEXT NOT NULL DEFAULT 'website' CHECK (mode IN ('website', 'showroom')),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD', 'COP')),
  style TEXT NOT NULL DEFAULT 'Orgánico moderno',
  palette_index INTEGER NOT NULL DEFAULT 0 CHECK (palette_index BETWEEN 0 AND 5),
  budget_amount INTEGER NOT NULL CHECK (budget_amount > 0),
  strict_budget INTEGER NOT NULL DEFAULT 1,
  concept_tier TEXT NOT NULL DEFAULT 'Equilibrio' CHECK (concept_tier IN ('Esencial', 'Equilibrio', 'Signature')),
  state_json TEXT NOT NULL DEFAULT '{}',
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  approved INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS design_showroom_shares (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES design_showroom_sessions(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  snapshot_json TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prepaid_wallets (
  provider TEXT PRIMARY KEY,
  balance_cents INTEGER NOT NULL CHECK (balance_cents >= 0),
  verified_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_push_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform = 'android'),
  token_hash TEXT NOT NULL,
  token_last4 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'registered_hash_only'
    CHECK (status IN ('registered_hash_only', 'revoked')),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  UNIQUE (user_id, token_hash)
);

CREATE TABLE IF NOT EXISTS jarvis_bridge_messages (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  text TEXT NOT NULL,
  route TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'claimed', 'completed', 'failed', 'approval_required')),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  claimed_at TEXT,
  completed_at TEXT,
  result TEXT,
  evidence TEXT
);

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY,
  hit_count INTEGER NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
  window_reset_at_ms INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS revenue_businesses (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  business_type text NOT NULL,
  brand_code text NOT NULL,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','emergency_stopped','archived')),
  automation_mode text NOT NULL DEFAULT 'supervised' CHECK (automation_mode IN ('supervised','controlled','advanced')),
  daily_spend_limit_minor INTEGER NOT NULL DEFAULT 0 CHECK (daily_spend_limit_minor >= 0),
  monthly_budget_minor INTEGER NOT NULL DEFAULT 0 CHECK (monthly_budget_minor >= 0),
  currency text NOT NULL DEFAULT 'USD',
  snapshot TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS revenue_opportunities (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  business_id text ,
  title text NOT NULL,
  score_bps integer CHECK (score_bps BETWEEN 0 AND 10000),
  decision text NOT NULL DEFAULT 'insufficient_evidence' CHECK (decision IN ('insufficient_evidence','rejected_compliance','rejected_budget','candidate','approved','rejected')),
  evidence TEXT NOT NULL DEFAULT '[]',
  scenarios TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS revenue_research_evidence (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  opportunity_id text ,
  source text NOT NULL,
  retrieved_at TEXT NOT NULL,
  confidence_bps integer NOT NULL CHECK (confidence_bps BETWEEN 0 AND 10000),
  claim text NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS asset_provenance (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  private_asset_id text,
  business_id text ,
  provider text,
  model text,
  generated_at TEXT,
  commercial_rights text NOT NULL DEFAULT 'unknown' CHECK (commercial_rights IN ('unknown','restricted','commercial_allowed','owner_created')),
  is_sample INTEGER NOT NULL DEFAULT 0,
  evidence TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS asset_licenses (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  asset_id text NOT NULL ,
  tier text NOT NULL,
  terms text NOT NULL,
  price_minor INTEGER NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  currency text NOT NULL DEFAULT 'USD',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS asset_derivatives (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  parent_asset_id text NOT NULL ,
  child_asset_id text NOT NULL ,
  derivative_kind text NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (parent_asset_id, child_asset_id, derivative_kind)

);

CREATE TABLE IF NOT EXISTS kdp_book_projects (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  business_id text ,
  title text NOT NULL,
  category text NOT NULL,
  stage text NOT NULL DEFAULT 'opportunity',
  spec TEXT NOT NULL DEFAULT '{}',
  asin text,
  isbn text,
  listing_url text,
  snapshot TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS kdp_book_pages (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  project_id text NOT NULL ,
  page_number integer NOT NULL CHECK (page_number > 0),
  kind text NOT NULL,
  asset_id text ,
  qa_status text NOT NULL DEFAULT 'pending' CHECK (qa_status IN ('pending','passed','rejected')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (project_id, page_number)

);

CREATE TABLE IF NOT EXISTS kdp_publication_packages (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  project_id text NOT NULL ,
  manifest TEXT NOT NULL,
  manifest_sha256 text NOT NULL,
  checklist TEXT NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'manual_required' CHECK (status IN ('manual_required','owner_submitted','confirmed','rejected')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS digital_product_variants (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  product_id text NOT NULL ,
  business_id text ,
  sku text NOT NULL,
  format text NOT NULL,
  price_minor INTEGER NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  currency text NOT NULL DEFAULT 'USD',
  file_sha256 text,
  version text NOT NULL DEFAULT '1.0.0',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (workspace_id, sku)

);

CREATE TABLE IF NOT EXISTS digital_product_bundles (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  business_id text ,
  name text NOT NULL,
  discount_bps integer NOT NULL DEFAULT 0 CHECK (discount_bps BETWEEN 0 AND 10000),
  snapshot TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS marketplace_connections (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  business_id text ,
  marketplace text NOT NULL CHECK (marketplace IN ('kdp','etsy','gumroad','payhip','shopify','own_store','printful','printify','framer','affiliates')),
  state text NOT NULL DEFAULT 'not_configured' CHECK (state IN ('not_configured','authorization_required','connected','read_only','manual_required','sandbox_verified','production_verified','error','restricted')),
  evidence TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (workspace_id, marketplace, business_id)

);

CREATE TABLE IF NOT EXISTS marketplace_listings (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  connection_id text ,
  business_id text ,
  product_ref text NOT NULL,
  external_id text,
  status text NOT NULL DEFAULT 'prepared',
  listing_hash text NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (workspace_id, listing_hash)

);

CREATE TABLE IF NOT EXISTS revenue_royalties (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  business_id text ,
  marketplace text NOT NULL,
  asin text,
  period text NOT NULL,
  units integer NOT NULL DEFAULT 0 CHECK (units >= 0),
  royalty_minor INTEGER NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'USD',
  idempotency_key text NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (workspace_id, idempotency_key)

);

CREATE TABLE IF NOT EXISTS revenue_payouts (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  business_id text ,
  marketplace text NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency text NOT NULL DEFAULT 'USD',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','received','failed')),
  idempotency_key text NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (workspace_id, idempotency_key)

);

CREATE TABLE IF NOT EXISTS revenue_portfolio_entries (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  business_id text ,
  kind text NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency text NOT NULL DEFAULT 'USD',
  marketplace text,
  product_ref text,
  period_month text NOT NULL,
  is_forecast INTEGER NOT NULL DEFAULT 0,
  idempotency_key text NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (workspace_id, idempotency_key)

);

CREATE TABLE IF NOT EXISTS revenue_campaigns (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  business_id text ,
  name text NOT NULL,
  channel text NOT NULL,
  status text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared','approved','published','rejected')),
  approval_id text,
  snapshot TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS automation_policies (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  business_id text ,
  mode text NOT NULL DEFAULT 'supervised' CHECK (mode IN ('supervised','controlled','advanced')),
  daily_spend_limit_minor INTEGER NOT NULL DEFAULT 0 CHECK (daily_spend_limit_minor >= 0),
  publication_allowed INTEGER NOT NULL DEFAULT 0,
  snapshot TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS revenue_qa_results (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  subject_ref text NOT NULL,
  check_kind text NOT NULL,
  passed INTEGER NOT NULL,
  evidence TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS quant_accounts (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  name text NOT NULL,
  environment text NOT NULL DEFAULT 'paper' CHECK (environment IN ('paper','live')),
  mode text NOT NULL DEFAULT 'paper' CHECK (mode IN ('research','backtest','paper','shadow','restricted_live')),
  live_authorized INTEGER NOT NULL DEFAULT 0,
  certification_expires_at TEXT,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','killed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS quant_strategies (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  code text NOT NULL,
  version text NOT NULL,
  methodology text NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  certification_status text NOT NULL DEFAULT 'research' CHECK (certification_status IN ('research','backtested','paper','certified','rejected')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (workspace_id, code, version)

);

CREATE TABLE IF NOT EXISTS quant_experiments (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  strategy_id text ,
  dataset_fingerprint text NOT NULL,
  code_version text NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  seed INTEGER NOT NULL DEFAULT 0,
  assumptions TEXT NOT NULL DEFAULT '{}',
  results TEXT NOT NULL DEFAULT '{}',
  certified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS quant_backtests (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  experiment_id text ,
  metrics TEXT NOT NULL DEFAULT '{}',
  is_simulated INTEGER NOT NULL DEFAULT 1 CHECK (is_simulated = 1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS quant_signals (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  strategy_id text ,
  symbol text NOT NULL,
  side text NOT NULL CHECK (side IN ('buy','sell','hold')),
  data_timestamp TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS quant_risk_policies (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  account_id text ,
  limits TEXT NOT NULL DEFAULT '{}',
  leverage_allowed INTEGER NOT NULL DEFAULT 0 CHECK (leverage_allowed = 0),
  short_allowed INTEGER NOT NULL DEFAULT 0 CHECK (short_allowed = 0),
  derivatives_allowed INTEGER NOT NULL DEFAULT 0 CHECK (derivatives_allowed = 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS quant_order_intents (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  account_id text ,
  strategy_id text ,
  symbol text NOT NULL,
  side text NOT NULL CHECK (side IN ('buy','sell')),
  quantity REAL NOT NULL CHECK (quantity > 0),
  environment text NOT NULL DEFAULT 'paper' CHECK (environment IN ('paper','live')),
  status text NOT NULL DEFAULT 'proposed',
  idempotency_key text NOT NULL,
  risk_decision TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (workspace_id, idempotency_key)

);

CREATE TABLE IF NOT EXISTS quant_orders (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  intent_id text ,
  broker_ref text,
  status text NOT NULL DEFAULT 'submitted',
  filled_quantity REAL NOT NULL DEFAULT 0 CHECK (filled_quantity >= 0),
  avg_fill_price_minor INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS quant_positions (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  account_id text ,
  symbol text NOT NULL,
  quantity REAL NOT NULL DEFAULT 0,
  environment text NOT NULL DEFAULT 'paper' CHECK (environment IN ('paper','live')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (workspace_id, account_id, symbol, environment)

);

CREATE TABLE IF NOT EXISTS quant_risk_events (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  account_id text ,
  kind text NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS quant_market_snapshots (
  id text PRIMARY KEY,
  workspace_id text NOT NULL ,
  symbol text NOT NULL,
  source text NOT NULL,
  data_timestamp TEXT NOT NULL,
  bars TEXT NOT NULL DEFAULT '[]',
  provenance TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);


CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  timezone TEXT NOT NULL DEFAULT 'America/Bogota',
  source TEXT NOT NULL DEFAULT 'manual_tri' CHECK (source IN ('manual_tri','google','apple','outlook')),
  external_ref TEXT,
  last_synced_at TEXT,
  reminder_minutes_before INTEGER CHECK (reminder_minutes_before IS NULL OR reminder_minutes_before >= 0),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE TABLE IF NOT EXISTS apex_threads (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE TABLE IF NOT EXISTS apex_thread_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES apex_threads(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','apex','system')),
  content TEXT NOT NULL,
  mission_id TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS phone_idempotency_keys (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  route TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (workspace_id, route, idempotency_key)
);
CREATE TABLE IF NOT EXISTS phone_upload_intents (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
  sha256 TEXT NOT NULL,
  purpose TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'awaiting_bytes' CHECK (status IN ('awaiting_bytes','completed','expired')),
  asset_id TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

-- BEGIN GENERATED INDEXES (scripts/generate-schema-mirrors.mjs; source: supabase/migrations)
CREATE INDEX IF NOT EXISTS idx_triapp_workspace_memberships_user_id ON workspace_memberships (user_id);
CREATE INDEX IF NOT EXISTS idx_triapp_budget_reservations_workspace_created ON budget_reservations (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_event_outbox_pending_schedule ON event_outbox (status, next_attempt_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_triapp_event_outbox_workspace_id ON event_outbox (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_nexus_jobs_workspace_status ON nexus_jobs (workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_triapp_nexus_jobs_reservation_id ON nexus_jobs (reservation_id) WHERE reservation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_triapp_worker_heartbeats_last_seen ON worker_heartbeats (last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_worker_heartbeats_workspace_id ON worker_heartbeats (workspace_id) WHERE workspace_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_triapp_hermes_dispatches_workspace_created ON hermes_dispatches (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_projects_workspace_id ON projects (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_missions_workspace_project ON missions (workspace_id, project_id);
CREATE INDEX IF NOT EXISTS idx_triapp_missions_project_id ON missions (project_id);
CREATE INDEX IF NOT EXISTS idx_triapp_memory_records_workspace_category ON memory_records (workspace_id, category);
CREATE INDEX IF NOT EXISTS idx_triapp_quality_inspections_target ON quality_inspections (workspace_id, target_id);
CREATE INDEX IF NOT EXISTS idx_triapp_orders_workspace_status ON orders (workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_triapp_orders_product_id ON orders (product_id);
CREATE INDEX IF NOT EXISTS idx_triapp_entitlements_workspace_id ON entitlements (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_entitlements_product_id ON entitlements (product_id);
CREATE INDEX IF NOT EXISTS idx_triapp_financial_transactions_workspace ON financial_transactions (workspace_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_financial_transactions_project_id ON financial_transactions (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_triapp_audit_logs_workspace_created ON audit_logs (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_tool_invocations_workspace_created ON tool_invocations (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_tool_invocations_reservation_id ON tool_invocations (reservation_id) WHERE reservation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_triapp_approval_requests_workspace_status ON approval_requests (workspace_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_model_usage_logs_workspace_created ON model_usage_logs (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_model_usage_logs_mission_id ON model_usage_logs (mission_id) WHERE mission_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_triapp_model_usage_logs_reservation_id ON model_usage_logs (reservation_id) WHERE reservation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_triapp_webhook_receipts_workspace_received ON webhook_receipts (workspace_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_private_assets_workspace_type ON private_assets (workspace_id, asset_type);
CREATE INDEX IF NOT EXISTS idx_triapp_hermes_sessions_workspace_status ON hermes_sessions (workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_triapp_hermes_sessions_project_id ON hermes_sessions (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_triapp_hermes_sessions_mission_id ON hermes_sessions (mission_id) WHERE mission_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_triapp_skills_registry_workspace_status ON skills_registry (workspace_id, lifecycle_status);
CREATE INDEX IF NOT EXISTS idx_triapp_knowledge_documents_workspace_created ON knowledge_documents (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_semantic_cache_scope ON semantic_cache_entries (workspace_id, route_id, prompt_version, dependency_version, expires_at);
CREATE INDEX IF NOT EXISTS idx_triapp_cert_evidence_ws ON certification_evidence (workspace_id, capability_id, executed_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_health_probes_ws ON system_health_probes (workspace_id, component, checked_at DESC);
CREATE INDEX IF NOT EXISTS idx_skill_schedules_ws_due ON skill_schedules (workspace_id, paused, next_run_at);
CREATE INDEX IF NOT EXISTS idx_prospect_businesses_ws_tier ON prospect_businesses (workspace_id, qualification_tier, suppressed);
CREATE INDEX IF NOT EXISTS idx_creative_previews_ws_prospect ON creative_previews (workspace_id, prospect_id);
CREATE INDEX IF NOT EXISTS idx_recurring_subscriptions_ws_status ON recurring_subscriptions (workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_customer_referrals_ws ON customer_referrals (workspace_id);
CREATE INDEX IF NOT EXISTS idx_sync_mappings_ws ON integration_sync_mappings (workspace_id, external_provider);
CREATE INDEX IF NOT EXISTS idx_yt_plans_ws ON youtube_production_plans (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_persistent_goals_ws ON persistent_goals (workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_kg_edges_ws_target ON knowledge_graph_edges (workspace_id, to_type, to_id);
CREATE INDEX IF NOT EXISTS idx_triapp_delivery_records_ws_order ON delivery_records (workspace_id, order_id, delivered_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_revision_requests_ws_created ON revision_requests (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_customer_feedback_ws_order ON customer_feedback (workspace_id, order_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_portfolio_items_ws_created ON portfolio_items (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_customer_profiles_ws_state ON customer_profiles (workspace_id, journey_state, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_customer_conversations_ws_unread ON customer_conversations (workspace_id, unread, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_commercial_funnels_ws_pub ON commercial_funnels (workspace_id, published, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_content_attributions_ws_content ON content_attributions (workspace_id, content_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_idea_inbox_ws_norm ON idea_inbox (workspace_id, normalized_title);
CREATE INDEX IF NOT EXISTS idx_triapp_idea_inbox_ws_status ON idea_inbox (workspace_id, triage_status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_venture_proposals_ws_stage ON venture_proposals (workspace_id, operating_stage, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_art_collections_ws_tier ON art_collections (workspace_id, tier, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_business_playbooks_ws_cat ON business_playbooks (workspace_id, category, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_execution_traces_ws_time ON execution_traces (workspace_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_oss_evaluations_ws_dec ON oss_evaluations (workspace_id, decision, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_compute_benchmarks_ws_eng ON compute_benchmarks (workspace_id, engine, benchmarked_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_voice_sessions_ws_owner ON voice_sessions (workspace_id, owner_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_showroom_sessions_ws_updated ON design_showroom_sessions (workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_triapp_showroom_shares_ws_session ON design_showroom_shares (workspace_id, session_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_triapp_financial_transactions_replay_guard ON financial_transactions (workspace_id, category, external_ref) WHERE external_ref IS NOT NULL AND category IN ('refund', 'chargeback', 'gross_sale', 'collected_revenue');
CREATE INDEX IF NOT EXISTS idx_triapp_budget_reservations_status_created ON budget_reservations (status, created_at);
CREATE INDEX IF NOT EXISTS idx_triapp_approval_requests_ws_status ON approval_requests (workspace_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_triapp_approval_requests_expiry ON approval_requests (workspace_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_triapp_device_push_tokens_user_status ON device_push_tokens (user_id, status);
CREATE INDEX IF NOT EXISTS idx_triapp_rate_limit_buckets_reset ON rate_limit_buckets (window_reset_at_ms);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_businesses_workspace ON revenue_businesses (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_opportunities_workspace ON revenue_opportunities (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_research_evidence_workspace ON revenue_research_evidence (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_asset_provenance_workspace ON asset_provenance (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_asset_licenses_workspace ON asset_licenses (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_asset_derivatives_workspace ON asset_derivatives (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_kdp_book_projects_workspace ON kdp_book_projects (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_kdp_book_pages_workspace ON kdp_book_pages (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_kdp_publication_packages_workspace ON kdp_publication_packages (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_digital_product_variants_workspace ON digital_product_variants (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_digital_product_bundles_workspace ON digital_product_bundles (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_marketplace_connections_workspace ON marketplace_connections (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_marketplace_listings_workspace ON marketplace_listings (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_royalties_workspace ON revenue_royalties (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_payouts_workspace ON revenue_payouts (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_portfolio_entries_workspace ON revenue_portfolio_entries (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_campaigns_workspace ON revenue_campaigns (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_automation_policies_workspace ON automation_policies (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_revenue_qa_results_workspace ON revenue_qa_results (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_accounts_workspace ON quant_accounts (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_strategies_workspace ON quant_strategies (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_experiments_workspace ON quant_experiments (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_backtests_workspace ON quant_backtests (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_signals_workspace ON quant_signals (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_risk_policies_workspace ON quant_risk_policies (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_order_intents_workspace ON quant_order_intents (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_orders_workspace ON quant_orders (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_positions_workspace ON quant_positions (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_risk_events_workspace ON quant_risk_events (workspace_id);
CREATE INDEX IF NOT EXISTS idx_triapp_quant_market_snapshots_workspace ON quant_market_snapshots (workspace_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ghl_external_binding_unique ON integration_sync_mappings (external_account_id, external_entity_type, external_entity_id) WHERE external_provider = 'ghl';
CREATE INDEX IF NOT EXISTS idx_calendar_events_ws_start ON calendar_events (workspace_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_apex_threads_ws_updated ON apex_threads (workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_apex_thread_messages_thread ON apex_thread_messages (thread_id, created_at);
CREATE INDEX IF NOT EXISTS idx_phone_idempotency_ws_route ON phone_idempotency_keys (workspace_id, route);
CREATE INDEX IF NOT EXISTS idx_phone_upload_intents_ws_owner ON phone_upload_intents (workspace_id, owner_user_id);
CREATE INDEX IF NOT EXISTS idx_triapp_mission_agent_steps_mission ON mission_agent_steps (workspace_id, mission_id);
CREATE INDEX IF NOT EXISTS idx_triapp_mission_agent_dependencies_workspace ON mission_agent_dependencies (workspace_id, job_id);
CREATE INDEX IF NOT EXISTS idx_triapp_commercial_checkout_bindings_workspace ON commercial_checkout_bindings (workspace_id);
CREATE INDEX IF NOT EXISTS idx_jarvis_bridge_messages_workspace_status ON jarvis_bridge_messages (workspace_id, status, created_at);
-- END GENERATED INDEXES
"""
