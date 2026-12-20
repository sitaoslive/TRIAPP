from __future__ import annotations

import os
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

MAX_AUTHORIZED_DAILY_CEILING_CENTS = 500


class WorkerConfig(BaseModel):
    """Validated fail-closed configuration for the TRINITY REBIRTH Python worker."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    worker_id: str = Field(default="triapp-python-worker-1", min_length=1, max_length=128)
    database_url: str | None = None
    database_schema: str = Field(default="triapp", pattern=r"^[a-z_][a-z0-9_]*$")
    database_pool_min: int = Field(default=1, ge=1, le=20)
    database_pool_max: int = Field(default=5, ge=1, le=50)
    database_connect_timeout_seconds: int = Field(default=5, ge=1, le=30)
    prepaid_only: bool = True
    daily_ceiling_cents: int = Field(
        default=MAX_AUTHORIZED_DAILY_CEILING_CENTS,
        ge=0,
        le=MAX_AUTHORIZED_DAILY_CEILING_CENTS,
    )
    hermes_upstream_enabled: bool = False
    internal_worker_secret: str | None = Field(default=None, repr=False)
    hermes_upstream_url: str | None = None
    hermes_upstream_secret: str | None = Field(default=None, repr=False)
    outbox_sink_url: str | None = None
    outbox_sink_secret: str | None = Field(default=None, repr=False)
    alert_webhook_url: str | None = None
    scheduler_enabled: bool = True
    scheduler_interval_seconds: int = Field(default=30, ge=5, le=3600)
    scheduler_max_workspaces: int = Field(default=25, ge=1, le=100)
    scheduler_max_jobs_per_workspace: int = Field(default=10, ge=1, le=100)
    scheduler_outbox_limit: int = Field(default=25, ge=1, le=100)
    job_max_attempts: int = Field(default=5, ge=1, le=20)
    http_timeout_seconds: int = Field(default=15, ge=1, le=120)
    lease_seconds: int = Field(default=60, ge=5, le=600)
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    @field_validator("internal_worker_secret", "hermes_upstream_url", "hermes_upstream_secret", "outbox_sink_url", "outbox_sink_secret", "alert_webhook_url")
    @classmethod
    def normalize_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped if stripped else None

    @field_validator("hermes_upstream_url", "outbox_sink_url", "alert_webhook_url")
    @classmethod
    def validate_urls(cls, value: str | None) -> str | None:
        if value is not None and not value.startswith(("http://", "https://")):
            raise ValueError("worker upstream/sink URLs must use http:// or https://")
        return value

    @field_validator("database_url")
    @classmethod
    def normalize_database_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped if stripped else None

    @field_validator("prepaid_only")
    @classmethod
    def enforce_prepaid_only(cls, value: bool) -> bool:
        if not value:
            raise ValueError(
                "TRINITY_PREPAID_ONLY cannot be disabled; Section 16 mandates prepaid-only mode."
            )
        return value

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> WorkerConfig:
        source = env if env is not None else dict(os.environ)

        def parse_bool(key: str, default: bool) -> bool:
            raw = source.get(key)
            if raw is None or not raw.strip():
                return default
            normalized = raw.strip().lower()
            if normalized in {"1", "true", "yes"}:
                return True
            if normalized in {"0", "false", "no"}:
                return False
            raise ValueError(f"Invalid boolean value for {key}")

        def parse_int(key: str, default: int) -> int:
            raw = source.get(key)
            if raw is None or not raw.strip():
                return default
            return int(raw.strip())

        log_level_raw = source.get("LOG_LEVEL", "INFO").strip().upper()
        if log_level_raw not in {"DEBUG", "INFO", "WARNING", "ERROR"}:
            log_level_raw = "INFO"

        return cls(
            worker_id=source.get("TRINITY_WORKER_ID", "triapp-python-worker-1").strip()
            or "triapp-python-worker-1",
            database_url=source.get("DATABASE_URL"),
            database_schema=source.get("DATABASE_SCHEMA", "triapp").strip() or "triapp",
            database_pool_min=parse_int("DATABASE_POOL_MIN", 1),
            database_pool_max=parse_int("DATABASE_POOL_MAX", 5),
            database_connect_timeout_seconds=parse_int("DATABASE_CONNECT_TIMEOUT_SECONDS", 5),
            prepaid_only=parse_bool("TRINITY_PREPAID_ONLY", True),
            daily_ceiling_cents=parse_int(
                "TRINITY_DAILY_CEILING_CENTS", MAX_AUTHORIZED_DAILY_CEILING_CENTS
            ),
            hermes_upstream_enabled=parse_bool("TRINITY_HERMES_UPSTREAM_ENABLED", False),
            internal_worker_secret=source.get("INTERNAL_WORKER_SECRET"),
            hermes_upstream_url=source.get("HERMES_UPSTREAM_URL"),
            hermes_upstream_secret=source.get("HERMES_UPSTREAM_SECRET"),
            outbox_sink_url=source.get("OUTBOX_SINK_URL"),
            outbox_sink_secret=source.get("OUTBOX_SINK_SECRET"),
            alert_webhook_url=source.get("WORKER_ALERT_WEBHOOK_URL"),
            scheduler_enabled=parse_bool("TRINITY_WORKER_SCHEDULER_ENABLED", True),
            scheduler_interval_seconds=parse_int("TRINITY_WORKER_SCHEDULER_INTERVAL_SECONDS", 30),
            scheduler_max_workspaces=parse_int("TRINITY_WORKER_SCHEDULER_MAX_WORKSPACES", 25),
            scheduler_max_jobs_per_workspace=parse_int("TRINITY_WORKER_SCHEDULER_MAX_JOBS", 10),
            scheduler_outbox_limit=parse_int("TRINITY_WORKER_SCHEDULER_OUTBOX_LIMIT", 25),
            job_max_attempts=parse_int("TRINITY_WORKER_JOB_MAX_ATTEMPTS", 5),
            http_timeout_seconds=parse_int("TRINITY_WORKER_HTTP_TIMEOUT_SECONDS", 15),
            lease_seconds=parse_int("TRINITY_LEASE_SECONDS", 60),
            log_level=log_level_raw,  # type: ignore[arg-type]
        )
