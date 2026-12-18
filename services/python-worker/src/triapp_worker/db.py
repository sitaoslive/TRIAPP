from __future__ import annotations

import re
import sqlite3
from contextlib import contextmanager
from typing import Any, Iterator, Protocol, Sequence

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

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
        with self._conn.cursor(row_factory=dict_row) as cur:
            cur.execute(query, bound)
            row = cur.fetchone()
            return dict(row) if row is not None else None

    def fetchall(self, sql: str, params: Sequence[Any] = ()) -> list[dict[str, Any]]:
        query, bound = _to_psycopg_sql(sql, params)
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
        self._schema = schema
        self._pool = ConnectionPool(
            conninfo=dsn,
            min_size=min_size,
            max_size=max_size,
            kwargs={
                "connect_timeout": connect_timeout,
                "options": f"-c search_path={schema},public",
            },
            open=True,
        )

    @property
    def dialect(self) -> str:
        return "postgres"

    def fetchone(self, sql: str, params: Sequence[Any] = ()) -> dict[str, Any] | None:
        query, bound = _to_psycopg_sql(sql, params)
        with self._pool.connection() as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(query, bound)
                row = cur.fetchone()
                return dict(row) if row is not None else None

    def fetchall(self, sql: str, params: Sequence[Any] = ()) -> list[dict[str, Any]]:
        query, bound = _to_psycopg_sql(sql, params)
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
"""
