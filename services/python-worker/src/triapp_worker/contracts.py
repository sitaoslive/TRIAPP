from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class WorkerHealthResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["ok"] = "ok"
    service: Literal["triapp-python-worker"] = "triapp-python-worker"
    version: str = "0.1.0"
    timestamp: datetime


class WorkerReadinessResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["ready", "not_ready"]
    service: Literal["triapp-python-worker"] = "triapp-python-worker"
    database: Literal["connected", "unconfigured", "unreachable"]
    dialect: str | None = None
    worker_id: str
    timestamp: datetime


class HeartbeatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["healthy", "degraded", "draining"] = "healthy"
    workspace_id: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class HeartbeatResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    worker_id: str
    workspace_id: str | None = None
    status: Literal["healthy", "degraded", "draining"]
    last_seen_at: str


class NexusTickRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workspace_id: str = Field(min_length=1)


class NexusTickResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    outcome: Literal["idle", "completed", "failed", "retry_scheduled", "blocked"]
    job_id: str | None = None
    job_type: str | None = None
    reason: str | None = None
    attempt: int | None = None
    next_attempt_at: str | None = None


class OutboxDrainRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workspace_id: str = Field(min_length=1)
    limit: int = Field(default=10, ge=1, le=50)


class OutboxDrainResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    processed: int
    published: int
    failed: int
    dead_lettered: int


class HermesTaskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workspace_id: str = Field(min_length=1)
    mission_id: str = Field(min_length=1)
    idempotency_key: str = Field(min_length=1)
    autonomy_level: int = Field(ge=0, le=5)
    max_turns: int = Field(ge=1, le=20, default=5)
    estimated_cost_cents: int = Field(ge=0, default=0)
    reservation_id: str | None = None
    prompt: str = Field(min_length=1, max_length=4000)


class WorkerErrorDetail(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str
    message: str


class WorkerErrorEnvelope(BaseModel):
    model_config = ConfigDict(extra="forbid")

    error: WorkerErrorDetail
