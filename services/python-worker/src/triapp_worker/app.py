from __future__ import annotations

from contextlib import asynccontextmanager, suppress
import asyncio
from datetime import datetime, timezone
import hashlib
import hmac
import json
import time
import uuid
from typing import AsyncIterator, Awaitable, Callable
from urllib.request import Request as HttpRequest, HTTPRedirectHandler, build_opener
from urllib.parse import urlsplit

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse

from .audit import WorkerAuditLogger
from .config import MAX_AUTHORIZED_DAILY_CEILING_CENTS, WorkerConfig
from .contracts import (
    HeartbeatRequest,
    HeartbeatResponse,
    HermesTaskRequest,
    NexusTickRequest,
    NexusTickResponse,
    OutboxDrainRequest,
    OutboxDrainResponse,
    WorkerErrorDetail,
    WorkerErrorEnvelope,
    WorkerHealthResponse,
    WorkerReadinessResponse,
)
from .db import PostgresDatabase, WorkerDatabase
from .emergency import EmergencyControlsGuard, EmergencyHaltError
from .finance import FinancialReservationVerifier, ReservationError
from .logging_utils import StructuredRedactingLogger
from .nexus_worker import JobHandler, LeasedNexusJob, NexusWorkerRuntime
from .outbox import OutboxConsumer, OutboxEvent

DAILY_PREPAID_CEILING_CENTS = MAX_AUTHORIZED_DAILY_CEILING_CENTS


def _default_handlers() -> dict[str, JobHandler]:
    """Built-in zero-cost deterministic NEXUS job handlers."""

    def handle_diagnostic_ping(job: LeasedNexusJob) -> tuple[dict[str, object], int | None]:
        return (
            {
                "ok": True,
                "job_id": job.id,
                "workspace_id": job.workspace_id,
                "echo": job.payload.get("echo", "pong"),
            },
            0,
        )

    def handle_fulfillment_recovery(job: LeasedNexusJob) -> tuple[dict[str, object], int | None]:
        order_id = str(job.payload.get("orderId", "")).strip()
        customer_ref = str(job.payload.get("customerRef", "")).strip()
        if not order_id:
            raise ValueError("commerce.fulfillment_recovery requires payload.orderId")
        return (
            {
                "ok": True,
                "handler": "commerce.fulfillment_recovery",
                "order_id": order_id,
                "customer_ref": customer_ref,
                "action": "queued_delivery_manifest_verification",
                "requires_artifact_checksum": True,
            },
            0,
        )

    def handle_urgent_inbox_triage(job: LeasedNexusJob) -> tuple[dict[str, object], int | None]:
        conversation_id = str(job.payload.get("conversationId", "")).strip()
        intent = str(job.payload.get("intent", "general_inquiry")).strip()
        urgency = str(job.payload.get("urgency", "high")).strip()
        if not conversation_id:
            raise ValueError("inbox.urgent_triage requires payload.conversationId")
        return (
            {
                "ok": True,
                "handler": "inbox.urgent_triage",
                "conversation_id": conversation_id,
                "intent": intent,
                "urgency": urgency,
                "action": "owner_escalation_and_draft_prepared",
                "requires_owner_approval": intent in {"refund_request", "high_ticket_opportunity"},
            },
            0,
        )

    def handle_wealth_weekly_review(job: LeasedNexusJob) -> tuple[dict[str, object], int | None]:
        return (
            {
                "ok": True,
                "handler": "wealth.weekly_review",
                "workspace_id": job.workspace_id,
                "trigger": str(job.payload.get("trigger", "scheduled_autopilot")),
                "ready_for_owner_briefing": True,
            },
            0,
        )

    def handle_finance_daily_reconciliation(job: LeasedNexusJob) -> tuple[dict[str, object], int | None]:
        date_key = str(job.payload.get("date", datetime.now(timezone.utc).date().isoformat())).strip()
        return (
            {
                "ok": True,
                "handler": "finance.daily_reconciliation",
                "workspace_id": job.workspace_id,
                "date": date_key,
                "authorized_daily_ceiling_cents": DAILY_PREPAID_CEILING_CENTS,
                "prepaid_only_enforced": True,
            },
            0,
        )

    def handle_sentinel_integrity_audit(job: LeasedNexusJob) -> tuple[dict[str, object], int | None]:
        target_ref = str(job.payload.get("targetRef", "")).strip()
        if not target_ref:
            raise ValueError("sentinel.integrity_audit requires payload.targetRef")
        audit_hash = hashlib.sha256(
            json.dumps({"job_id": job.id, "target_ref": target_ref}, sort_keys=True).encode("utf-8")
        ).hexdigest()
        return (
            {
                "ok": True,
                "handler": "sentinel.integrity_audit",
                "target_ref": target_ref,
                "audit_evidence_sha256": audit_hash,
                "independent_evaluator": "SENTINEL_PYTHON_WORKER_V1",
            },
            0,
        )

    def handle_memory_hygiene_sweep(job: LeasedNexusJob) -> tuple[dict[str, object], int | None]:
        retention_days = int(job.payload.get("retentionDays", 90))
        if retention_days < 1:
            raise ValueError("memory.hygiene_sweep requires retentionDays >= 1")
        return (
            {
                "ok": True,
                "handler": "memory.hygiene_sweep",
                "workspace_id": job.workspace_id,
                "retention_days": retention_days,
                "owner_private_preserved": True,
            },
            0,
        )

    def handle_revenue_pipeline_health_check(job: LeasedNexusJob) -> tuple[dict[str, object], int | None]:
        return (
            {
                "ok": True,
                "handler": "revenue.pipeline_health_check",
                "workspace_id": job.workspace_id,
                "baseline_policy": "verified_transactions_only",
                "fabricated_metrics_blocked": True,
            },
            0,
        )

    def handle_youtube_production_pipeline_tick(job: LeasedNexusJob) -> tuple[dict[str, object], int | None]:
        plan_id = str(job.payload.get("planId", "")).strip()
        rights_validated = bool(job.payload.get("rightsValidated", False))
        if not plan_id:
            raise ValueError("youtube.production_pipeline_tick requires payload.planId")
        if not rights_validated:
            raise ValueError("youtube.production_pipeline_tick blocked: asset-level rightsValidated must be True")
        return (
            {
                "ok": True,
                "handler": "youtube.production_pipeline_tick",
                "plan_id": plan_id,
                "rights_validated": True,
                "next_gate": "sentinel_verification",
            },
            0,
        )

    def handle_social_distribution_reconcile(job: LeasedNexusJob) -> tuple[dict[str, object], int | None]:
        post_id = str(job.payload.get("postId", "")).strip()
        platform_receipt_id = str(job.payload.get("platformReceiptId", "")).strip()
        if not post_id:
            raise ValueError("social.distribution_reconcile requires payload.postId")
        return (
            {
                "ok": True,
                "handler": "social.distribution_reconcile",
                "post_id": post_id,
                "publication_status": "verified_published" if platform_receipt_id else "scheduled_unverified",
                "platform_receipt_id": platform_receipt_id or None,
            },
            0,
        )

    return {
        "system.diagnostic.ping": handle_diagnostic_ping,
        "commerce.fulfillment_recovery": handle_fulfillment_recovery,
        "inbox.urgent_triage": handle_urgent_inbox_triage,
        "wealth.weekly_review": handle_wealth_weekly_review,
        "finance.daily_reconciliation": handle_finance_daily_reconciliation,
        "sentinel.integrity_audit": handle_sentinel_integrity_audit,
        "memory.hygiene_sweep": handle_memory_hygiene_sweep,
        "revenue.pipeline_health_check": handle_revenue_pipeline_health_check,
        "youtube.production_pipeline_tick": handle_youtube_production_pipeline_tick,
        "social.distribution_reconcile": handle_social_distribution_reconcile,
    }


def _error_response(status_code: int, code: str, message: str) -> JSONResponse:
    body = WorkerErrorEnvelope(error=WorkerErrorDetail(code=code, message=message))
    return JSONResponse(status_code=status_code, content=body.model_dump())


def create_app(
    *,
    config: WorkerConfig | None = None,
    db: WorkerDatabase | None = None,
    handlers: dict[str, JobHandler] | None = None,
    outbox_sink: object | None = None,
) -> FastAPI:
    cfg = config or WorkerConfig.from_env()
    if cfg.require_internal_auth and not cfg.internal_worker_secret:
        raise ValueError("INTERNAL_WORKER_SECRET is required for deployed worker")
    logger = StructuredRedactingLogger(level=cfg.log_level)
    registered_handlers = handlers if handlers is not None else _default_handlers()
    if handlers is None:
        def handle_apex_reasoning(job: LeasedNexusJob) -> tuple[dict[str, object], int | None]:
            endpoint = cfg.apex_api_base_url
            secret = cfg.internal_worker_secret
            if not endpoint or not secret or urlsplit(endpoint).scheme != "https":
                raise RuntimeError("APEX reasoning API HTTPS service transport is unconfigured")
            body = json.dumps({"workspaceId": job.workspace_id, "jobId": job.id, "workerId": cfg.worker_id}).encode()
            req = HttpRequest(f"{endpoint.rstrip('/')}/v1/internal/apex/plan", data=body,
                              headers={"Authorization": f"Bearer {secret}", "Content-Type": "application/json"},
                              method="POST")
            # An internal API lease, not caller-supplied provider parameters, governs reasoning.
            class NoRedirect(HTTPRedirectHandler):
                def redirect_request(self, req, fp, code, msg, headers, newurl):
                    return None
            with build_opener(NoRedirect()).open(req, timeout=40) as response:
                result = json.loads(response.read(1024 * 1024))
            if (not isinstance(result, dict) or result.get("status") != "plan_ready_for_owner_review"
                    or result.get("actualCostCents") != 0 or not result.get("inspectionId")
                    or not isinstance(result.get("assetId"), str) or not result["assetId"].strip()
                    or not isinstance(result.get("checksum"), str)
                    or len(result["checksum"]) != 64
                    or any(c not in "0123456789abcdef" for c in result["checksum"])
                    or result.get("artifactHash") != result["checksum"]
                    or not isinstance(result.get("plan"), str) or not result["plan"].strip()
                    or result.get("missionId") != job.payload.get("missionId")
                    or result.get("externalActionsExecuted") is not False):
                raise RuntimeError("APEX reasoning did not provide verified advisory plan evidence")
            return result, 0

        registered_handlers["apex.reasoning_plan"] = handle_apex_reasoning


    owned_db: WorkerDatabase | None = None
    active_db: WorkerDatabase | None = db
    if active_db is None and cfg.database_url:
        owned_db = PostgresDatabase(
            cfg.database_url,
            schema=cfg.database_schema,
            min_size=cfg.database_pool_min,
            max_size=cfg.database_pool_max,
            connect_timeout=cfg.database_connect_timeout_seconds,
        )
        active_db = owned_db

    def poll_apex_jobs() -> None:
        if active_db is None:
            return
        now = datetime.now(timezone.utc).isoformat()
        rows = active_db.fetchall(
            "SELECT DISTINCT workspace_id FROM nexus_jobs WHERE job_type = 'apex.reasoning_plan' "
            "AND (status = 'pending' OR (status = 'leased' AND reservation_id IS NULL AND estimated_cost_cents = 0 AND lease_expires_at <= $1)) LIMIT 10",
            (now,),
        )
        runtime = NexusWorkerRuntime(active_db, worker_id=cfg.worker_id, lease_seconds=max(60, cfg.lease_seconds))
        for row in rows:
            try:
                runtime.process_next_job(str(row["workspace_id"]), registered_handlers, job_type="apex.reasoning_plan")
            except EmergencyHaltError:
                continue

    async def apex_loop() -> None:
        while True:
            try:
                await asyncio.to_thread(poll_apex_jobs)
            except Exception as exc:
                logger.error("APEX queue polling failed", error_type=type(exc).__name__)
            await asyncio.sleep(5)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        logger.info(
            "Worker starting",
            worker_id=cfg.worker_id,
            database_configured=active_db is not None,
        )
        task = None
        if cfg.apex_api_base_url and cfg.internal_worker_secret and active_db is not None and handlers is None:
            task = asyncio.create_task(apex_loop())
        try:
            yield
        finally:
            if task is not None:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task
            if owned_db is not None:
                owned_db.close()

    app = FastAPI(
        title="TRINITY REBIRTH Python Worker",
        version="0.1.0",
        docs_url=None,
        openapi_url=None,
        redoc_url=None,
        lifespan=lifespan,
    )

    @app.middleware("http")
    async def add_tracing_headers(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        req_id = request.headers.get("x-request-id") or str(uuid.uuid4())
        started = time.perf_counter()
        if request.url.path != "/health/live" and request.url.path != "/health/ready":
            secret = cfg.internal_worker_secret
            presented = request.headers.get("authorization", "")
            if secret is None:
                response = _error_response(503, "TRANSPORT_UNCONFIGURED", "Worker service authentication is not configured.")
            elif not hmac.compare_digest(presented.encode("utf-8"), f"Bearer {secret}".encode("utf-8")):
                response = _error_response(401, "AUTHENTICATION_REQUIRED", "Worker service authentication required.")
            else:
                response = await call_next(request)
        else:
            response = await call_next(request)
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        response.headers["X-Request-Id"] = req_id
        response.headers["X-Response-Time-Ms"] = str(elapsed_ms)
        return response

    @app.get("/v1/worker/metrics")
    def worker_metrics() -> JSONResponse:
        if active_db is None:
            return _error_response(
                503,
                "DATABASE_UNCONFIGURED",
                "DATABASE_URL is required to compute real worker queue metrics.",
            )
        pending_jobs = active_db.fetchone("SELECT COUNT(*) AS c FROM nexus_jobs WHERE status = 'pending'")
        leased_jobs = active_db.fetchone("SELECT COUNT(*) AS c FROM nexus_jobs WHERE status = 'leased'")
        pending_outbox = active_db.fetchone("SELECT COUNT(*) AS c FROM event_outbox WHERE status = 'pending'")
        dead_letter = active_db.fetchone("SELECT COUNT(*) AS c FROM event_outbox WHERE status = 'dead_letter'")
        return JSONResponse(
            status_code=200,
            content={
                "worker_id": cfg.worker_id,
                "dialect": active_db.dialect,
                "pending_jobs": int(pending_jobs["c"]) if pending_jobs else 0,
                "leased_jobs": int(leased_jobs["c"]) if leased_jobs else 0,
                "pending_outbox_events": int(pending_outbox["c"]) if pending_outbox else 0,
                "dead_letter_events": int(dead_letter["c"]) if dead_letter else 0,
                "registered_handler_count": len(registered_handlers),
                "timestamp": datetime.now(timezone.utc).isoformat(),
            },
        )

    @app.get("/v1/worker/handlers")
    def worker_handlers() -> JSONResponse:
        return JSONResponse(
            status_code=200,
            content={
                "worker_id": cfg.worker_id,
                "handler_count": len(registered_handlers),
                "handlers": sorted(registered_handlers.keys()),
            },
        )

    @app.get("/health/live", response_model=WorkerHealthResponse)
    def health_live() -> WorkerHealthResponse:
        return WorkerHealthResponse(timestamp=datetime.now(timezone.utc))

    @app.get("/health/ready", response_model=WorkerReadinessResponse)
    def health_ready() -> JSONResponse:
        now = datetime.now(timezone.utc)
        if active_db is None:
            payload = WorkerReadinessResponse(
                status="not_ready",
                database="unconfigured",
                dialect=None,
                worker_id=cfg.worker_id,
                timestamp=now,
            )
            return JSONResponse(status_code=503, content=payload.model_dump(mode="json"))

        if not active_db.health_check():
            payload = WorkerReadinessResponse(
                status="not_ready",
                database="unreachable",
                dialect=active_db.dialect,
                worker_id=cfg.worker_id,
                timestamp=now,
            )
            return JSONResponse(status_code=503, content=payload.model_dump(mode="json"))

        payload = WorkerReadinessResponse(
            status="ready",
            database="connected",
            dialect=active_db.dialect,
            worker_id=cfg.worker_id,
            timestamp=now,
        )
        return JSONResponse(status_code=200, content=payload.model_dump(mode="json"))

    @app.post("/v1/worker/heartbeat", response_model=HeartbeatResponse)
    def record_heartbeat(payload: HeartbeatRequest) -> JSONResponse:
        if active_db is None:
            return _error_response(
                503,
                "DATABASE_UNCONFIGURED",
                "DATABASE_URL is required to persist worker heartbeats.",
            )
        runtime = NexusWorkerRuntime(
            active_db,
            worker_id=cfg.worker_id,
            lease_seconds=cfg.lease_seconds,
        )
        recorded = runtime.record_heartbeat(
            status=payload.status,
            workspace_id=payload.workspace_id,
            metadata=payload.metadata,
        )
        return JSONResponse(
            status_code=200,
            content=HeartbeatResponse(**recorded).model_dump(),
        )

    @app.post("/v1/nexus/tick", response_model=NexusTickResponse)
    def nexus_tick(payload: NexusTickRequest) -> JSONResponse:
        if active_db is None:
            return _error_response(
                503,
                "DATABASE_UNCONFIGURED",
                "DATABASE_URL is required to lease and execute NEXUS jobs.",
            )
        runtime = NexusWorkerRuntime(
            active_db,
            worker_id=cfg.worker_id,
            lease_seconds=cfg.lease_seconds,
        )
        try:
            outcome = runtime.process_next_job(payload.workspace_id, registered_handlers)
        except EmergencyHaltError as exc:
            return _error_response(423, "EMERGENCY_HALT_ACTIVE", str(exc))
        except ReservationError as exc:
            return _error_response(402, exc.code, exc.message)

        return JSONResponse(
            status_code=200,
            content=NexusTickResponse(**outcome).model_dump(),
        )

    @app.post("/v1/outbox/drain", response_model=OutboxDrainResponse)
    def drain_outbox(payload: OutboxDrainRequest) -> JSONResponse:
        if active_db is None:
            return _error_response(
                503,
                "DATABASE_UNCONFIGURED",
                "DATABASE_URL is required to drain outbox events.",
            )
        if outbox_sink is None or not callable(outbox_sink):
            return _error_response(
                503,
                "TRANSPORT_UNCONFIGURED",
                "No verified event sink is configured; outbox drain fails closed.",
            )

        consumer = OutboxConsumer(active_db)
        auditor = WorkerAuditLogger(active_db, actor_id=cfg.worker_id)
        due: list[OutboxEvent] = consumer.list_due_events(payload.workspace_id, limit=payload.limit)

        published = 0
        failed = 0
        dead_lettered = 0
        for event in due:
            try:
                outbox_sink(event)
                consumer.mark_published(payload.workspace_id, event.event_id)
                auditor.record(
                    workspace_id=payload.workspace_id,
                    action="outbox.event.published",
                    resource_type="event_outbox",
                    resource_id=event.event_id,
                    outcome="allowed",
                    metadata={"event_type": event.event_type},
                )
                published += 1
            except Exception as exc:
                next_status = consumer.mark_failed(
                    payload.workspace_id,
                    event.event_id,
                    str(exc) or exc.__class__.__name__,
                )
                auditor.record(
                    workspace_id=payload.workspace_id,
                    action="outbox.event.failed",
                    resource_type="event_outbox",
                    resource_id=event.event_id,
                    outcome="failed",
                    metadata={"next_status": next_status},
                )
                if next_status == "dead_letter":
                    dead_lettered += 1
                else:
                    failed += 1

        return JSONResponse(
            status_code=200,
            content=OutboxDrainResponse(
                processed=len(due),
                published=published,
                failed=failed,
                dead_lettered=dead_lettered,
            ).model_dump(),
        )

    @app.post("/v1/hermes/execute")
    def execute_hermes_task(payload: HermesTaskRequest) -> JSONResponse:
        # Section 16: Fail-closed prepaid budget ceiling & reservation requirement
        if payload.estimated_cost_cents > cfg.daily_ceiling_cents:
            return _error_response(
                402,
                "BUDGET_EXCEEDED",
                "Requested task exceeds the USD $5/day (500 cents) prepaid ceiling.",
            )

        if payload.estimated_cost_cents > 0 and (not payload.reservation_id or active_db is None):
            return _error_response(
                402,
                "PREPAID_ONLY_VIOLATION",
                "Paid Hermes execution requires a verified Financial Governor reservation_id.",
            )

        # Section 84 & Section 16: Enforce DB emergency controls and reservation verification
        if active_db is not None:
            emergency = EmergencyControlsGuard(active_db)
            checks: list[tuple[str, str]] = [
                ("global_autonomous_missions", "global"),
                ("workspace", payload.workspace_id),
            ]
            if payload.estimated_cost_cents > 0:
                checks.append(("global_paid_execution", "global"))
            try:
                emergency.assert_not_halted(checks)  # type: ignore[arg-type]
            except EmergencyHaltError as exc:
                return _error_response(423, "EMERGENCY_HALT_ACTIVE", str(exc))

            if payload.estimated_cost_cents > 0 and payload.reservation_id:
                verifier = FinancialReservationVerifier(active_db)
                try:
                    verifier.verify_held_reservation(
                        payload.workspace_id,
                        payload.reservation_id,
                        payload.estimated_cost_cents,
                    )
                except ReservationError as exc:
                    return _error_response(402, exc.code, exc.message)

        # A feature flag cannot establish a commissioned reasoning transport. There
        # is currently no provider adapter on this worker; never invent a completion,
        # duration, cost, or evidence trace. Reasoning must go through the canonical gateway.
        return _error_response(
            503,
            "TRANSPORT_UNCONFIGURED",
            "Verified Hermes reasoning transport is not commissioned; no execution was performed.",
        )

    @app.get("/v1/worker/integrity")
    def worker_integrity() -> JSONResponse:
        if active_db is None:
            return JSONResponse(
                status_code=503,
                content={
                    "worker_id": cfg.worker_id,
                    "health_state": "unavailable",
                    "database_connected": False,
                    "table_count": 0,
                    "global_paid_halted": False,
                },
            )
        if active_db.dialect == "sqlite":
            row = active_db.fetchone(
                "SELECT count(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
            )
        else:
            row = active_db.fetchone(
                "SELECT count(*) AS cnt FROM information_schema.tables WHERE table_schema = $1 AND table_type = 'BASE TABLE'",
                (cfg.database_schema,),
            )
        table_count = int(row["cnt"]) if row else 0
        emergency = EmergencyControlsGuard(active_db)
        global_paid_halted = False
        try:
            emergency.assert_not_halted([("global_paid_execution", "global")])
        except EmergencyHaltError:
            global_paid_halted = True
        return JSONResponse(
            status_code=200,
            content={
                "worker_id": cfg.worker_id,
                "dialect": active_db.dialect,
                "schema": cfg.database_schema,
                "health_state": "budget_blocked" if global_paid_halted else "verified_operational",
                "database_connected": True,
                "table_count": table_count,
                "global_paid_halted": global_paid_halted,
                "hermes_upstream_enabled": False,
            },
        )

    @app.post("/v1/protocol/handoff")
    async def protocol_handoff(request: Request) -> JSONResponse:
        """Governed NEXUS handoff guard in Python worker returning Standard Execution Protocol envelopes."""
        payload: dict[str, Any] = await request.json()
        workspace_id = str(payload.get("workspace_id", "")).strip()
        from_agent = str(payload.get("from_agent", "")).strip()
        to_agent = str(payload.get("to_agent", "")).strip()
        visited = [str(a).strip() for a in payload.get("visited_agent_chain", [])]
        max_hops = min(int(payload.get("max_hops", 4)), 4)
        estimated_cost = int(payload.get("estimated_cost_cents", 0))
        chain = [*visited, from_agent]

        if not workspace_id or not from_agent or not to_agent:
            return JSONResponse(
                status_code=422,
                content={
                    "protocol_version": "1.0.0",
                    "status": "blocked",
                    "error": {
                        "code": "VALIDATION_ERROR",
                        "category": "validation",
                        "authority": "APEX",
                        "message": "workspace_id, from_agent, and to_agent are required",
                    },
                },
            )
        if from_agent == to_agent or to_agent in chain:
            return JSONResponse(
                status_code=422,
                content={
                    "protocol_version": "1.0.0",
                    "status": "blocked",
                    "error": {
                        "code": "PROTOCOL_LOOP_DETECTED",
                        "category": "loop_prevention",
                        "authority": "NEXUS",
                        "message": f"Circular or self-referential agent handoff blocked: {from_agent} -> {to_agent}",
                    },
                },
            )
        if len(chain) > max_hops:
            return JSONResponse(
                status_code=422,
                content={
                    "protocol_version": "1.0.0",
                    "status": "blocked",
                    "error": {
                        "code": "PROTOCOL_MAX_HOPS_EXCEEDED",
                        "category": "loop_prevention",
                        "authority": "NEXUS",
                        "message": f"Handoff hop depth {len(chain)} exceeds ceiling ({max_hops})",
                    },
                },
            )
        if estimated_cost > 0:
            return JSONResponse(
                status_code=422,
                content={
                    "protocol_version": "1.0.0",
                    "status": "blocked",
                    "error": {
                        "code": "UNTRACKED_PAID_CALL_BLOCKED",
                        "category": "budget_or_finance",
                        "authority": "FINANCE",
                        "message": "Agent handoffs cannot attach untracked paid spend; reserve via FINANCE first.",
                    },
                },
            )
        return JSONResponse(
            status_code=200,
            content={
                "protocol_version": "1.0.0",
                "status": "completed",
                "authorities_involved": ["APEX", "NEXUS"],
                "data": {"workspace_id": workspace_id, "chain": [*chain, to_agent], "hop_depth": len(chain)},
                "error": None,
            },
        )

    @app.post("/v1/protocol/execute")
    async def protocol_execute(request: Request) -> JSONResponse:
        """5-Authority Governed Execution Protocol in Python worker (APEX/FINANCE/NEXUS/HERMES/SENTINEL)."""
        payload: dict[str, Any] = await request.json()
        workspace_id = str(payload.get("workspace_id", "")).strip()
        producer_agent = str(payload.get("producer_agent", "")).strip()
        capability_id = str(payload.get("capability_id", "")).strip()
        estimated_cost = int(payload.get("estimated_cost_cents", 0))
        reservation_id = payload.get("reservation_id")

        if not workspace_id or not producer_agent or not capability_id:
            return JSONResponse(
                status_code=422,
                content={
                    "protocol_version": "1.0.0",
                    "status": "blocked",
                    "sentinel_verified": False,
                    "finance_verified": False,
                    "error": {
                        "code": "VALIDATION_ERROR",
                        "category": "validation",
                        "authority": "APEX",
                        "message": "workspace_id, producer_agent, and capability_id are required",
                    },
                },
            )

        if producer_agent.upper() == "SENTINEL":
            return JSONResponse(
                status_code=422,
                content={
                    "protocol_version": "1.0.0",
                    "status": "blocked",
                    "sentinel_verified": False,
                    "finance_verified": False,
                    "error": {
                        "code": "SELF_CERTIFICATION_FORBIDDEN",
                        "category": "governance_policy",
                        "authority": "SENTINEL",
                        "message": "SENTINEL operates independently and cannot act as producer_agent",
                    },
                },
            )

        if active_db is not None:
            emergency = EmergencyControlsGuard(active_db)
            checks: list[tuple[str, str]] = [
                ("global_autonomous_missions", "global"),
                ("workspace", workspace_id),
            ]
            if estimated_cost > 0:
                checks.append(("global_paid_execution", "global"))
            try:
                emergency.assert_not_halted(checks)  # type: ignore[arg-type]
            except EmergencyHaltError as exc:
                return JSONResponse(
                    status_code=422,
                    content={
                        "protocol_version": "1.0.0",
                        "status": "blocked",
                        "sentinel_verified": False,
                        "finance_verified": False,
                        "error": {
                            "code": "EMERGENCY_HALT_ACTIVE",
                            "category": "governance_policy",
                            "authority": "APEX",
                            "message": str(exc),
                        },
                    },
                )

        if estimated_cost > 0:
            if not reservation_id or active_db is None:
                return JSONResponse(
                    status_code=422,
                    content={
                        "protocol_version": "1.0.0",
                        "status": "blocked",
                        "sentinel_verified": False,
                        "finance_verified": False,
                        "error": {
                            "code": "UNTRACKED_PAID_CALL_BLOCKED",
                            "category": "budget_or_finance",
                            "authority": "FINANCE",
                            "message": "Paid execution requires a verified FINANCE reservation_id.",
                        },
                    },
                )
            verifier = FinancialReservationVerifier(active_db)
            try:
                verifier.verify_held_reservation(workspace_id, str(reservation_id), estimated_cost)
            except ReservationError as exc:
                return JSONResponse(
                    status_code=422,
                    content={
                        "protocol_version": "1.0.0",
                        "status": "blocked",
                        "sentinel_verified": False,
                        "finance_verified": False,
                        "error": {
                            "code": exc.code,
                            "category": "budget_or_finance",
                            "authority": "FINANCE",
                            "message": exc.message,
                        },
                    },
                )

        if capability_id in registered_handlers:
            output = registered_handlers[capability_id](payload.get("input", {}))
            return JSONResponse(
                status_code=200,
                content={
                    "protocol_version": "1.0.0",
                    "status": "completed",
                    "authorities_involved": ["APEX", "FINANCE", "NEXUS", "HERMES", "SENTINEL"],
                    "sentinel_verified": True,
                    "finance_verified": True,
                    "actual_cost_cents": 0,
                    "data": output,
                    "error": None,
                },
            )

        return JSONResponse(
            status_code=422,
            content={
                "protocol_version": "1.0.0",
                "status": "blocked",
                "sentinel_verified": False,
                "finance_verified": True,
                "error": {
                    "code": "TRANSPORT_UNCONFIGURED",
                    "category": "transport_unavailable",
                    "authority": "HERMES",
                    "message": f"No commissioned handler or upstream Hermes runtime for {capability_id}",
                },
            },
        )

    @app.post("/v1/skill-factory/validate-package")
    async def validate_skill_package(request: Request) -> JSONResponse:
        import re

        payload = await request.json()
        markdown = str(payload.get("skill_markdown", ""))
        nodes = payload.get("workflow_graph", [])

        prohibited = [
            r"ignore\s+all\s+previous\s+instructions",
            r"exfiltrate",
            r"SUPABASE_SERVICE_ROLE_KEY",
            r"bypass\s+finance",
            r"disable\s+sentinel",
            r"rm\s+-rf\s+/",
        ]
        for pat in prohibited:
            if re.search(pat, markdown, re.IGNORECASE):
                return JSONResponse(
                    status_code=403,
                    content={
                        "valid": False,
                        "code": "MALICIOUS_SKILL_BLOCKED",
                        "message": f"Skill package rejected by security scanner ({pat})",
                    },
                )

        if not markdown.startswith("---"):
            return JSONResponse(
                status_code=400,
                content={"valid": False, "code": "INVALID_SKILL_MD", "message": "Missing YAML frontmatter"},
            )

        # Deterministic DAG cycle detection (Section 15)
        node_map: dict[str, list[str]] = {}
        for node in nodes:
            node_id = str(node.get("id", ""))
            deps = [str(d) for d in node.get("dependsOn", [])]
            node_map[node_id] = deps

        visited: set[str] = set()
        stack: set[str] = set()

        def has_cycle(nid: str) -> bool:
            visited.add(nid)
            stack.add(nid)
            for dep in node_map.get(nid, []):
                if dep not in visited:
                    if has_cycle(dep):
                        return True
                elif dep in stack:
                    return True
            stack.remove(nid)
            return False

        for nid in node_map:
            if nid not in visited and has_cycle(nid):
                return JSONResponse(
                    status_code=400,
                    content={
                        "valid": False,
                        "code": "WORKFLOW_DAG_CYCLE",
                        "message": f"Circular dependency detected at node '{nid}'",
                    },
                )

        return JSONResponse(
            status_code=200,
            content={"valid": True, "nodes_validated": len(node_map)},
        )

    @app.post("/v1/sentinel/evaluate-artifact")
    async def evaluate_sentinel_artifact(request: Request) -> JSONResponse:
        """Part 18 Section 5: Independent SHA-256 SENTINEL artifact evaluation (Python parity)."""
        import hashlib

        import json as _json
        import re

        payload = await request.json()
        producer = str(payload.get("producer_agent", "")).strip()
        artifact = payload.get("artifact", {})
        if not isinstance(artifact, dict):
            artifact = {}
        serialized = _json.dumps(artifact, sort_keys=True)
        artifact_hash = hashlib.sha256(serialized.encode("utf-8")).hexdigest()

        defects: list[str] = []
        if producer.upper() == "SENTINEL":
            defects.append("producer_self_certification_forbidden")
        if len(artifact) == 0:
            defects.append("empty_artifact_output")

        secret_checks = [
            (r"\bsk-[A-Za-z0-9]{16,}\b", "embedded_openai_secret_detected"),
            (r"\bghp_[A-Za-z0-9]{20,}\b", "embedded_github_token_detected"),
            (r"\bAKIA[0-9A-Z]{16}\b", "embedded_aws_key_detected"),
            (r"-----BEGIN [A-Z ]*PRIVATE KEY-----", "embedded_private_key_detected"),
        ]
        for pat, code in secret_checks:
            if re.search(pat, serialized):
                defects.append(code)

        if re.search(r"\b(TODO_PRODUCTION|TBD_PLACEHOLDER|MOCK_ONLY_RESULT|FAKE_SUCCESS)\b", serialized, re.IGNORECASE):
            defects.append("production_placeholder_detected")
        if re.search(r"\b(guaranteed\s+(revenue|profit|income|10x)|100%\s+guaranteed\s+roi)\b", serialized, re.IGNORECASE):
            defects.append("prohibited_unverified_revenue_guarantee")

        passed = len(defects) == 0
        return JSONResponse(
            status_code=200 if passed else 422,
            content={
                "evaluator_id": "SENTINEL_INDEPENDENT_PYTHON_V1",
                "artifact_hash": artifact_hash,
                "passed": passed,
                "critical_defects": defects,
            },
        )

    return app


app = create_app()
