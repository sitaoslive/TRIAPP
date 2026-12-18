from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class WorkerHealthResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["ok"] = "ok"
    service: Literal["triapp-python-worker"] = "triapp-python-worker"
    version: str = "0.1.0"
    timestamp: datetime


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
