from __future__ import annotations

import os
from datetime import datetime, timezone

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from .contracts import (
    HermesTaskRequest,
    WorkerErrorDetail,
    WorkerErrorEnvelope,
    WorkerHealthResponse,
)

DAILY_PREPAID_CEILING_CENTS = 500


def create_app() -> FastAPI:
    app = FastAPI(
        title="TRINITY REBIRTH Python Worker",
        version="0.1.0",
        docs_url=None,
        redoc_url=None,
    )

    @app.get("/health/live", response_model=WorkerHealthResponse)
    def health_live() -> WorkerHealthResponse:
        return WorkerHealthResponse(timestamp=datetime.now(timezone.utc))

    @app.post("/v1/hermes/execute")
    def execute_hermes_task(payload: HermesTaskRequest) -> JSONResponse:
        # Section 16: Fail-closed prepaid budget ceiling & reservation requirement
        if payload.estimated_cost_cents > DAILY_PREPAID_CEILING_CENTS:
            body = WorkerErrorEnvelope(
                error=WorkerErrorDetail(
                    code="BUDGET_EXCEEDED",
                    message="Requested task exceeds the USD $5/day (500 cents) prepaid ceiling.",
                )
            )
            return JSONResponse(status_code=402, content=body.model_dump())

        if payload.estimated_cost_cents > 0 and not payload.reservation_id:
            body = WorkerErrorEnvelope(
                error=WorkerErrorDetail(
                    code="PREPAID_ONLY_VIOLATION",
                    message="Paid Hermes execution requires a verified Financial Governor reservation_id.",
                )
            )
            return JSONResponse(status_code=402, content=body.model_dump())

        # Section 21: Fail closed when no upstream verified Hermes runtime is configured
        upstream_enabled = os.getenv("TRINITY_HERMES_UPSTREAM_ENABLED", "false").lower() == "true"
        if not upstream_enabled:
            body = WorkerErrorEnvelope(
                error=WorkerErrorDetail(
                    code="TRANSPORT_UNCONFIGURED",
                    message="Upstream Hermes runtime is not commissioned; execution fails closed.",
                )
            )
            return JSONResponse(status_code=503, content=body.model_dump())

        body = WorkerErrorEnvelope(
            error=WorkerErrorDetail(
                code="TRANSPORT_UNCONFIGURED",
                message="No verified model provider adapter attached to Hermes worker.",
            )
        )
        return JSONResponse(status_code=503, content=body.model_dump())

    return app


app = create_app()
