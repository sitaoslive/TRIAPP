from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Literal

from .db import WorkerDatabase
from .emergency import EmergencyControlsGuard
from .finance import FinancialReservationVerifier
from .outbox import OutboxConsumer

HeartbeatStatus = Literal["healthy", "degraded", "draining"]


@dataclass(frozen=True)
class LeasedNexusJob:
    id: str
    workspace_id: str
    job_type: str
    idempotency_key: str
    status: str
    estimated_cost_cents: int
    reservation_id: str | None
    leased_by: str | None
    lease_expires_at: str | None
    payload: dict[str, Any]


JobHandler = Callable[[LeasedNexusJob], tuple[dict[str, Any], int | None]]


class NexusWorkerRuntime:
    """Durable NEXUS job worker: heartbeats, leases, execution, budget commit/release."""

    def __init__(self, db: WorkerDatabase, worker_id: str, lease_seconds: int = 60) -> None:
        self._db = db
        self._worker_id = worker_id
        self._lease_seconds = lease_seconds
        self._emergency = EmergencyControlsGuard(db)
        self._finance = FinancialReservationVerifier(db)
        self._outbox = OutboxConsumer(db)

    @property
    def worker_id(self) -> str:
        return self._worker_id

    def record_heartbeat(
        self,
        *,
        status: HeartbeatStatus = "healthy",
        workspace_id: str | None = None,
        metadata: dict[str, Any] | None = None,
        now: datetime | None = None,
    ) -> dict[str, Any]:
        now_iso = (now or datetime.now(timezone.utc)).isoformat()
        metadata_json = json.dumps(metadata or {}, sort_keys=True)
        self._db.execute(
            """
            INSERT INTO worker_heartbeats
              (worker_id, workspace_id, status, last_seen_at, metadata_json)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (worker_id) DO UPDATE SET
              workspace_id = EXCLUDED.workspace_id,
              status = EXCLUDED.status,
              last_seen_at = EXCLUDED.last_seen_at,
              metadata_json = EXCLUDED.metadata_json
            """,
            (self._worker_id, workspace_id, status, now_iso, metadata_json),
        )
        return {
            "worker_id": self._worker_id,
            "workspace_id": workspace_id,
            "status": status,
            "last_seen_at": now_iso,
        }

    def lease_next_job(
        self,
        workspace_id: str,
        *,
        lease_seconds: int | None = None,
        job_type: str | None = None,
        now: datetime | None = None,
    ) -> LeasedNexusJob | None:
        self._emergency.assert_not_halted(
            [
                ("global_autonomous_missions", "global"),
                ("workspace", workspace_id),
            ]
        )

        timestamp = now or datetime.now(timezone.utc)
        now_iso = timestamp.isoformat()
        duration = lease_seconds if lease_seconds is not None else self._lease_seconds
        lease_expires_iso = (timestamp + timedelta(seconds=duration)).isoformat()

        lock_clause = " FOR UPDATE SKIP LOCKED" if self._db.dialect == "postgres" else ""

        with self._db.transaction() as tx:
            candidate = tx.fetchone(
                f"""
                SELECT id FROM nexus_jobs
                WHERE workspace_id = $1 AND job_type NOT LIKE 'protocol:%'
                  AND (status = 'pending' OR (status = 'leased' AND reservation_id IS NULL AND estimated_cost_cents = 0 AND lease_expires_at <= $2))
                  {"AND job_type = $3" if job_type is not None else ""}
                ORDER BY created_at ASC
                LIMIT 1{lock_clause}
                """,
                (workspace_id, now_iso, job_type) if job_type is not None else (workspace_id, now_iso),
            )
            if candidate is None:
                return None

            job_id = str(candidate["id"])
            tx.execute(
                """
                UPDATE nexus_jobs
                SET status = 'leased', leased_by = $1, lease_expires_at = $2, updated_at = $3
                WHERE id = $4 AND workspace_id = $5
                """,
                (self._worker_id, lease_expires_iso, now_iso, job_id, workspace_id),
            )
            row = tx.fetchone(
                """
                SELECT id, workspace_id, job_type, idempotency_key, status,
                       estimated_cost_cents, reservation_id, leased_by,
                       lease_expires_at, payload_json
                FROM nexus_jobs
                WHERE id = $1 AND workspace_id = $2
                """,
                (job_id, workspace_id),
            )
            if row is None:
                return None
            return self._map_job(row)

    def complete_job(
        self,
        *,
        workspace_id: str,
        job_id: str,
        result: dict[str, Any],
        actual_cost_cents: int | None = None,
        expected_lease_expires_at: str | None = None,
        now: datetime | None = None,
    ) -> None:
        timestamp = now or datetime.now(timezone.utc)
        now_iso = timestamp.isoformat()

        lock_clause = " FOR UPDATE" if self._db.dialect == "postgres" else ""
        with self._db.transaction() as tx:
            row = tx.fetchone(
                f"""
                SELECT status, leased_by, lease_expires_at, estimated_cost_cents, reservation_id
                FROM nexus_jobs
                WHERE id = $1 AND workspace_id = $2{lock_clause}
                """,
                (job_id, workspace_id),
            )
            if row is None:
                raise KeyError(f"NEXUS job not found: {job_id}")
            if str(row["status"]) != "leased" or str(row["leased_by"]) != self._worker_id:
                raise PermissionError("Job is not actively leased by this worker.")
            if expected_lease_expires_at is not None and str(row["lease_expires_at"]) != expected_lease_expires_at:
                raise PermissionError("Job lease changed; reconcile before reporting an outcome.")

            reservation_id = row["reservation_id"]
            if actual_cost_cents is not None and (type(actual_cost_cents) is not int or actual_cost_cents < 0):
                raise ValueError("Actual cost must be a non-negative integer.")
            if reservation_id is None and (int(row["estimated_cost_cents"]) > 0 or (actual_cost_cents or 0) > 0):
                raise ValueError("Paid job completion requires a held reservation.")
            if reservation_id is not None:
                if actual_cost_cents is None:
                    raise ValueError("Paid job requires actual cost evidence before settlement.")
                settled = actual_cost_cents
                if self._db.dialect == "postgres":
                    tx.fetchone("SELECT pg_advisory_xact_lock(547210, 16)")
                self._finance.commit_reservation(
                    workspace_id,
                    str(reservation_id),
                    settled,
                    tx=tx,
                    now=timestamp,
                )

            tx.execute(
                """
                UPDATE nexus_jobs
                SET status = 'completed', result_json = $1, lease_expires_at = NULL, updated_at = $2
                WHERE id = $3 AND workspace_id = $4
                """,
                (json.dumps(result, sort_keys=True), now_iso, job_id, workspace_id),
            )
            self._outbox.enqueue(
                event_id=f"nexus.job.completed:{job_id}",
                workspace_id=workspace_id,
                event_type="nexus.job.completed",
                payload={"jobId": job_id, "workerId": self._worker_id},
                tx=tx,
                now=timestamp,
            )

    def fail_job(
        self,
        *,
        workspace_id: str,
        job_id: str,
        error_message: str,
        release_budget: bool = False,
        expected_lease_expires_at: str | None = None,
        now: datetime | None = None,
    ) -> None:
        timestamp = now or datetime.now(timezone.utc)
        now_iso = timestamp.isoformat()

        lock_clause = " FOR UPDATE" if self._db.dialect == "postgres" else ""
        with self._db.transaction() as tx:
            row = tx.fetchone(
                f"""
                SELECT status, leased_by, lease_expires_at, reservation_id
                FROM nexus_jobs
                WHERE id = $1 AND workspace_id = $2{lock_clause}
                """,
                (job_id, workspace_id),
            )
            if row is None:
                raise KeyError(f"NEXUS job not found: {job_id}")
            if str(row["status"]) != "leased" or str(row["leased_by"]) != self._worker_id:
                raise PermissionError("Job is not actively leased by this worker.")
            if expected_lease_expires_at is not None and str(row["lease_expires_at"]) != expected_lease_expires_at:
                raise PermissionError("Job lease changed; reconcile before reporting an outcome.")

            reservation_id = row["reservation_id"]
            if reservation_id is not None and release_budget:
                if self._db.dialect == "postgres":
                    tx.fetchone("SELECT pg_advisory_xact_lock(547210, 16)")
                self._finance.release_reservation(
                    workspace_id,
                    str(reservation_id),
                    tx=tx,
                    now=timestamp,
                )

            tx.execute(
                """
                UPDATE nexus_jobs
                SET status = 'failed', last_error = $1, lease_expires_at = NULL, updated_at = $2
                WHERE id = $3 AND workspace_id = $4
                """,
                (error_message[:1000], now_iso, job_id, workspace_id),
            )

    def process_next_job(
        self,
        workspace_id: str,
        handlers: dict[str, JobHandler],
        *,
        job_type: str | None = None,
        now: datetime | None = None,
    ) -> dict[str, Any]:
        """Executes a single bounded NEXUS worker tick (no unbounded loops)."""
        timestamp = now or datetime.now(timezone.utc)
        self.record_heartbeat(status="healthy", workspace_id=workspace_id, now=timestamp)

        job = self.lease_next_job(workspace_id, now=timestamp, job_type=job_type)
        if job is None:
            return {"outcome": "idle", "job_id": None}

        if job.estimated_cost_cents > 0:
            self._emergency.assert_not_halted([("global_paid_execution", "global")])
            if not job.reservation_id:
                self.fail_job(
                    workspace_id=workspace_id,
                    job_id=job.id,
                    error_message="Paid job missing verified budget reservation_id",
                    release_budget=False,
                    expected_lease_expires_at=job.lease_expires_at,
                    now=timestamp,
                )
                return {"outcome": "failed", "job_id": job.id, "reason": "PREPAID_ONLY_VIOLATION"}
            self._finance.verify_held_reservation(
                workspace_id,
                job.reservation_id,
                job.estimated_cost_cents,
            )

        handler = handlers.get(job.job_type)
        if handler is None:
            self.fail_job(
                workspace_id=workspace_id,
                job_id=job.id,
                error_message=f"No registered handler for job_type '{job.job_type}'",
                release_budget=True,
                expected_lease_expires_at=job.lease_expires_at,
                now=timestamp,
            )
            return {"outcome": "failed", "job_id": job.id, "reason": "UNSUPPORTED_JOB_TYPE"}

        try:
            result, actual_cost_cents = handler(job)
        except Exception as exc:
            self.fail_job(
                workspace_id=workspace_id,
                job_id=job.id,
                error_message=str(exc) or exc.__class__.__name__,
                release_budget=False,
                expected_lease_expires_at=job.lease_expires_at,
                now=timestamp,
            )
            return {"outcome": "failed", "job_id": job.id, "reason": "HANDLER_ERROR"}

        if (job.reservation_id is not None and actual_cost_cents is None) or (
            actual_cost_cents is not None and (
                type(actual_cost_cents) is not int or actual_cost_cents < 0
                or (job.reservation_id is None and actual_cost_cents > 0)
            )
        ):
            self.fail_job(
                workspace_id=workspace_id, job_id=job.id,
                error_message="Actual cost evidence missing, invalid or unreserved; reconciliation required.",
                release_budget=False, expected_lease_expires_at=job.lease_expires_at, now=timestamp,
            )
            return {"outcome": "failed", "job_id": job.id, "reason": "UNKNOWN_COST_BLOCKED"}
        self.complete_job(
            workspace_id=workspace_id,
            job_id=job.id,
            result=result,
            actual_cost_cents=actual_cost_cents,
            expected_lease_expires_at=job.lease_expires_at,
            now=timestamp,
        )
        return {"outcome": "completed", "job_id": job.id, "job_type": job.job_type}

    @staticmethod
    def _map_job(row: dict[str, Any]) -> LeasedNexusJob:
        return LeasedNexusJob(
            id=str(row["id"]),
            workspace_id=str(row["workspace_id"]),
            job_type=str(row["job_type"]),
            idempotency_key=str(row["idempotency_key"]),
            status=str(row["status"]),
            estimated_cost_cents=int(row["estimated_cost_cents"]),
            reservation_id=str(row["reservation_id"]) if row["reservation_id"] is not None else None,
            leased_by=str(row["leased_by"]) if row["leased_by"] is not None else None,
            lease_expires_at=(
                str(row["lease_expires_at"]) if row["lease_expires_at"] is not None else None
            ),
            payload=json.loads(str(row["payload_json"])),
        )
