from __future__ import annotations

from contextlib import asynccontextmanager
import asyncio
import hmac
from typing import Any
from datetime import datetime, timezone
import hashlib
import json
import time
import uuid
from typing import AsyncIterator, Awaitable, Callable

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
from .handlers import build_default_handlers
from .nexus_worker import BlockedJobError, JobHandler, LeasedNexusJob, NexusWorkerRuntime
from .outbox import HttpOutboxSink, OutboxConsumer, OutboxEvent, claim_due_events

DAILY_PREPAID_CEILING_CENTS = MAX_AUTHORIZED_DAILY_CEILING_CENTS


def _default_handlers(db: WorkerDatabase | None = None) -> dict[str, JobHandler]:
    return build_default_handlers(db)


def _error_response(status_code: int, code: str, message: str) -> JSONResponse:
    body = WorkerErrorEnvelope(error=WorkerErrorDetail(code=code, message=message))
    return JSONResponse(status_code=status_code, content=body.model_dump())


def create_app(
    *,
    config: WorkerConfig | None = None,
    db: WorkerDatabase | None = None,
    handlers: dict[str, JobHandler] | None = None,
    outbox_sink: object | None = None,
    hermes_transport: object | None = None,
    alert_hook: object | None = None,
) -> FastAPI:
    cfg = config or WorkerConfig.from_env()
    logger = StructuredRedactingLogger(level=cfg.log_level)
    registered_handlers = handlers if handlers is not None else _default_handlers(db)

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

    if handlers is None:
        registered_handlers = _default_handlers(active_db)
    effective_sink = outbox_sink
    if effective_sink is None and cfg.outbox_sink_url:
        effective_sink = HttpOutboxSink(cfg.outbox_sink_url, cfg.outbox_sink_secret, cfg.http_timeout_seconds)
    metrics: dict[str, int] = {"requests": 0, "auth_rejected": 0, "jobs_completed": 0,
                               "jobs_blocked": 0, "jobs_retry_scheduled": 0, "outbox_published": 0,
                               "outbox_dead_lettered": 0, "scheduler_cycles": 0, "scheduler_errors": 0}

    def emit_alert(kind: str, detail: dict[str, object]) -> None:
        logger.error("worker_alert", alert_kind=kind, **detail)
        if callable(alert_hook):
            try:
                alert_hook(kind, detail)
            except Exception:
                logger.error("alert_hook_failed", alert_kind=kind)
        elif cfg.alert_webhook_url:
            try:
                import urllib.request
                body = json.dumps({"kind": kind, "worker_id": cfg.worker_id, **detail}, default=str).encode()
                req = urllib.request.Request(cfg.alert_webhook_url, data=body,
                                             headers={"Content-Type": "application/json"}, method="POST")
                urllib.request.urlopen(req, timeout=cfg.http_timeout_seconds).close()
            except Exception as exc:
                logger.error("alert_webhook_failed", alert_kind=kind, error=str(exc)[:200])

    def drain_workspace(workspace_id: str, limit: int) -> dict[str, int]:
        if active_db is None or effective_sink is None or not callable(effective_sink):
            return {"processed": 0, "published": 0, "failed": 0, "dead_lettered": 0, "blocked": 1}
        consumer = OutboxConsumer(active_db)
        auditor = WorkerAuditLogger(active_db, actor_id=cfg.worker_id)
        due = claim_due_events(consumer, workspace_id, limit=limit)
        published = failed = dead = 0
        for event in due:
            try:
                effective_sink(event)
                consumer.mark_published(workspace_id, event.event_id)
                auditor.record(workspace_id=workspace_id, action="outbox.event.published",
                               resource_type="event_outbox", resource_id=event.event_id,
                               outcome="allowed", metadata={"event_type": event.event_type})
                published += 1
            except Exception as exc:
                nxt = consumer.mark_failed(workspace_id, event.event_id, str(exc) or exc.__class__.__name__)
                auditor.record(workspace_id=workspace_id, action="outbox.event.failed",
                               resource_type="event_outbox", resource_id=event.event_id,
                               outcome="failed", metadata={"next_status": nxt})
                if nxt == "dead_letter":
                    dead += 1
                    emit_alert("outbox_dead_letter", {"workspace_id": workspace_id, "event_id": event.event_id})
                else:
                    failed += 1
        metrics["outbox_published"] += published
        metrics["outbox_dead_lettered"] += dead
        return {"processed": len(due), "published": published, "failed": failed, "dead_lettered": dead, "blocked": 0}

    def scheduler_cycle() -> dict[str, object]:
        if active_db is None:
            return {"blocked": "database_unconfigured"}
        if not cfg.internal_worker_secret:
            return {"blocked": "worker_auth_unconfigured"}
        runtime = NexusWorkerRuntime(active_db, worker_id=cfg.worker_id,
                                     lease_seconds=cfg.lease_seconds, max_attempts=cfg.job_max_attempts)
        rows = active_db.fetchall("SELECT id FROM workspaces ORDER BY created_at ASC LIMIT $1",
                                  (cfg.scheduler_max_workspaces,))
        summary: dict[str, object] = {"workspaces": len(rows), "jobs": 0, "outbox_published": 0, "outbox_blocked": 0}
        for row in rows:
            ws = str(row["id"])
            runtime.record_heartbeat(status="healthy", workspace_id=ws,
                                     metadata={"scheduler": True, "correlation_id": str(uuid.uuid4())})
            for _ in range(cfg.scheduler_max_jobs_per_workspace):
                outcome = runtime.process_next_job(ws, registered_handlers)
                if outcome["outcome"] == "idle":
                    break
                summary["jobs"] = int(summary["jobs"]) + 1
                if outcome["outcome"] == "completed":
                    metrics["jobs_completed"] += 1
                elif outcome["outcome"] == "blocked":
                    metrics["jobs_blocked"] += 1
                elif outcome["outcome"] == "retry_scheduled":
                    metrics["jobs_retry_scheduled"] += 1
            drained = drain_workspace(ws, cfg.scheduler_outbox_limit)
            summary["outbox_published"] = int(summary["outbox_published"]) + drained["published"]
            summary["outbox_blocked"] = int(summary["outbox_blocked"]) + drained["blocked"]
        metrics["scheduler_cycles"] += 1
        logger.info("scheduler_cycle_completed", **summary)
        return summary

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        logger.info(
            "Worker starting",
            worker_id=cfg.worker_id,
            database_configured=active_db is not None,
        )
        task: asyncio.Task[None] | None = None
        if cfg.scheduler_enabled and active_db is not None:
            async def _loop() -> None:
                while True:
                    try:
                        await asyncio.to_thread(scheduler_cycle)
                    except Exception as exc:
                        metrics["scheduler_errors"] += 1
                        emit_alert("scheduler_cycle_failed", {"error": str(exc)[:300]})
                    await asyncio.sleep(cfg.scheduler_interval_seconds)
            task = asyncio.create_task(_loop())
        try:
            yield
        finally:
            if task is not None:
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass
            if owned_db is not None:
                owned_db.close()

    app = FastAPI(
        title="TRINITY REBIRTH Python Worker",
        version="0.1.0",
        docs_url=None,
        redoc_url=None,
        lifespan=lifespan,
    )

    @app.middleware("http")
    async def auth_and_tracing(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        req_id = request.headers.get("x-request-id") or request.headers.get("x-correlation-id") or str(uuid.uuid4())
        started = time.perf_counter()
        metrics["requests"] += 1
        if request.url.path.startswith("/v1/"):
            if not cfg.internal_worker_secret:
                metrics["auth_rejected"] += 1
                response = _error_response(503, "WORKER_AUTH_UNCONFIGURED",
                                           "INTERNAL_WORKER_SECRET is required; /v1 routes fail closed")
                response.headers["X-Request-Id"] = req_id
                return response
            presented = request.headers.get("x-internal-worker-secret") or ""
            auth = request.headers.get("authorization") or ""
            if not presented and auth.lower().startswith("bearer "):
                presented = auth[7:].strip()
            if not presented or not hmac.compare_digest(presented, cfg.internal_worker_secret):
                metrics["auth_rejected"] += 1
                response = _error_response(401, "WORKER_UNAUTHORIZED", "invalid internal worker secret")
                response.headers["X-Request-Id"] = req_id
                logger.warning("worker_auth_rejected", correlation_id=req_id, path=request.url.path)
                return response
        response = await call_next(request)
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        response.headers["X-Request-Id"] = req_id
        response.headers["X-Correlation-Id"] = req_id
        response.headers["X-Response-Time-Ms"] = str(elapsed_ms)
        logger.info("worker_request", correlation_id=req_id, method=request.method,
                    path=request.url.path, status=response.status_code, duration_ms=elapsed_ms)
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
                "registered_handler_count": len(registered_handlers), "counters": dict(metrics), "scheduler_enabled": cfg.scheduler_enabled, "outbox_sink_configured": effective_sink is not None,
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
            lease_seconds=cfg.lease_seconds, max_attempts=cfg.job_max_attempts,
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
            lease_seconds=cfg.lease_seconds, max_attempts=cfg.job_max_attempts,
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
        if effective_sink is None or not callable(effective_sink):
            return _error_response(503, "TRANSPORT_UNCONFIGURED",
                                   "No verified event sink is configured (OUTBOX_SINK_URL); outbox drain fails closed.")
        result = drain_workspace(payload.workspace_id, payload.limit)
        return JSONResponse(status_code=200, content=OutboxDrainResponse(
            processed=result["processed"], published=result["published"],
            failed=result["failed"], dead_lettered=result["dead_lettered"]).model_dump())

    @app.post("/v1/hermes/execute")
    def execute_hermes_task(payload: HermesTaskRequest) -> JSONResponse:
        # Section 16: Fail-closed prepaid budget ceiling & reservation requirement
        if payload.estimated_cost_cents > cfg.daily_ceiling_cents:
            return _error_response(
                402,
                "BUDGET_EXCEEDED",
                "Requested task exceeds the USD $5/day (500 cents) prepaid ceiling.",
            )

        if payload.estimated_cost_cents > 0 and not payload.reservation_id:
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

        if not cfg.hermes_upstream_enabled or (hermes_transport is None and not cfg.hermes_upstream_url):
            return _error_response(503, "TRANSPORT_UNCONFIGURED",
                "Hermes upstream not configured (TRINITY_HERMES_UPSTREAM_ENABLED + HERMES_UPSTREAM_URL); execution fails closed, no fake completion.")
        retrieved_memories: list[dict[str, object]] = []
        if active_db is not None:
            rows = active_db.fetchall(
                """SELECT id, category, content FROM memory_records
                   WHERE workspace_id = $1 AND sensitivity <> 'owner_private' AND archived = 0
                   ORDER BY created_at DESC LIMIT 5""", (payload.workspace_id,))
            retrieved_memories = [{"id": str(r["id"]), "category": str(r["category"]),
                                   "content": str(r["content"])} for r in rows]
        upstream_payload = {
            "workspace_id": payload.workspace_id, "mission_id": payload.mission_id,
            "idempotency_key": payload.idempotency_key, "autonomy_level": payload.autonomy_level,
            "max_turns": payload.max_turns, "estimated_cost_cents": payload.estimated_cost_cents,
            "reservation_id": payload.reservation_id, "prompt": payload.prompt,
            "memories": retrieved_memories,
        }
        started = time.perf_counter()
        try:
            if callable(hermes_transport):
                upstream = hermes_transport(upstream_payload)
            else:
                import urllib.request
                headers = {"Content-Type": "application/json", "Idempotency-Key": payload.idempotency_key}
                if cfg.hermes_upstream_secret:
                    headers["X-Internal-Worker-Secret"] = cfg.hermes_upstream_secret
                req = urllib.request.Request(str(cfg.hermes_upstream_url),
                    data=json.dumps(upstream_payload).encode(), headers=headers, method="POST")
                with urllib.request.urlopen(req, timeout=cfg.http_timeout_seconds) as resp:
                    if resp.status < 200 or resp.status >= 300:
                        return _error_response(502, "HERMES_UPSTREAM_ERROR", f"Hermes upstream HTTP {resp.status}")
                    upstream = json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            emit_alert("hermes_upstream_failed", {"workspace_id": payload.workspace_id, "error": str(exc)[:200]})
            return _error_response(502, "HERMES_UPSTREAM_ERROR", str(exc)[:300])
        if not isinstance(upstream, dict) or upstream.get("status") != "completed" or not upstream.get("execution_id"):
            return _error_response(502, "HERMES_UPSTREAM_MALFORMED",
                                   "Hermes upstream must return status=completed and execution_id")
        actual_cost = upstream.get("actual_cost_cents")
        if not isinstance(actual_cost, int) or actual_cost < 0 or actual_cost > payload.estimated_cost_cents:
            return _error_response(502, "UNKNOWN_COST_BLOCKED",
                                   "Hermes upstream actual_cost_cents missing or exceeds estimate; not settled silently")
        execution_id = str(upstream["execution_id"])
        now_iso = datetime.now(timezone.utc).isoformat()
        duration_ms = max(1, round((time.perf_counter() - started) * 1000))
        evidence_hash = hashlib.sha256(json.dumps(
            {"execution_id": execution_id, "idempotency_key": payload.idempotency_key,
             "memory_ids": [m["id"] for m in retrieved_memories],
             "upstream_evidence": upstream.get("evidence_hash")}, sort_keys=True).encode()).hexdigest()
        if active_db is not None:
            active_db.execute(
                """INSERT INTO execution_traces
                   (id, workspace_id, project_id, agent_id, capability_id, status, cost_cents,
                    duration_ms, error_classification, evidence_ref, recorded_at)
                   VALUES ($1,$2,NULL,'hermes-runtime','hermes.governed_execute','completed',$3,$4,NULL,$5,$6)
                   ON CONFLICT (id) DO NOTHING""",
                (execution_id, payload.workspace_id, actual_cost, duration_ms,
                 f"sha256:{evidence_hash}", now_iso))
        return JSONResponse(status_code=200, content={
            "status": "completed", "execution_id": execution_id,
            "workspace_id": payload.workspace_id, "mission_id": payload.mission_id,
            "idempotency_key": payload.idempotency_key,
            "bounded_turns_used": int(upstream.get("bounded_turns_used", 1)),
            "retrieved_memory_count": len(retrieved_memories),
            "evidence_hash": evidence_hash, "actual_cost_cents": actual_cost,
            "cost_source": "provider_reported", "completed_at": now_iso,
            "upstream_result": upstream.get("result"),
        })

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
                "hermes_upstream_enabled": cfg.hermes_upstream_enabled,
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
            raw_input = payload.get("input", {})
            job = LeasedNexusJob(id=str(payload.get("job_id") or uuid.uuid4()), workspace_id=workspace_id,
                                 job_type=capability_id, idempotency_key=str(payload.get("idempotency_key") or uuid.uuid4()),
                                 status="leased", estimated_cost_cents=estimated_cost,
                                 reservation_id=str(reservation_id) if reservation_id else None,
                                 leased_by=cfg.worker_id, lease_expires_at=None,
                                 payload=raw_input if isinstance(raw_input, dict) else {"value": raw_input})
            try:
                raw_output = registered_handlers[capability_id](job)
                output, actual_cost = raw_output if isinstance(raw_output, tuple) else (raw_output, 0)
            except BlockedJobError as exc:
                return JSONResponse(status_code=422, content={
                    "protocol_version": "1.0.0", "status": "blocked",
                    "sentinel_verified": False, "finance_verified": estimated_cost == 0,
                    "error": {"code": exc.code, "category": "not_configured",
                              "authority": "HERMES", "message": str(exc)}})
            return JSONResponse(
                status_code=200,
                content={
                    "protocol_version": "1.0.0",
                    "status": "completed",
                    "authorities_involved": ["APEX", "FINANCE", "NEXUS", "HERMES", "SENTINEL"],
                    "sentinel_verified": False,
                    "finance_verified": estimated_cost == 0 or bool(reservation_id),
                    "actual_cost_cents": actual_cost or 0,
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
