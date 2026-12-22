from __future__ import annotations

import json
import re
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
    attempt: int = 1


JobHandler = Callable[[LeasedNexusJob], tuple[dict[str, Any], int | None]]


class BlockedJobError(RuntimeError):
    """Explicit terminal block (not_configured / approval / missing real input)."""
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


class NexusWorkerRuntime:
    """Durable NEXUS job worker: heartbeats, leases, execution, budget commit/release."""

    def __init__(self, db: WorkerDatabase, worker_id: str, lease_seconds: int = 60, max_attempts: int = 5) -> None:
        self._db = db
        self._worker_id = worker_id
        self._lease_seconds = lease_seconds
        self._max_attempts = max(1, min(max_attempts, 20))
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

    def extend_lease(self, *, workspace_id: str, job_id: str, now: datetime | None = None) -> str:
        timestamp = now or datetime.now(timezone.utc)
        expires = (timestamp + timedelta(seconds=self._lease_seconds)).isoformat()
        self._db.execute(
            """UPDATE nexus_jobs SET lease_expires_at = $1, updated_at = $2
               WHERE id = $3 AND workspace_id = $4 AND status = 'leased' AND leased_by = $5""",
            (expires, timestamp.isoformat(), job_id, workspace_id, self._worker_id),
        )
        row = self._db.fetchone("SELECT lease_expires_at FROM nexus_jobs WHERE id = $1 AND workspace_id = $2", (job_id, workspace_id))
        if row is None or str(row["lease_expires_at"]) != expires:
            raise PermissionError("Job is not actively leased by this worker.")
        self.record_heartbeat(status="healthy", workspace_id=workspace_id, now=timestamp)
        return expires

    def lease_next_job(
        self,
        workspace_id: str,
        *,
        lease_seconds: int | None = None,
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
                WHERE workspace_id = $1
                  AND job_type <> 'agent.fabric.step'
                  AND ((status = 'pending' AND (lease_expires_at IS NULL OR lease_expires_at <= $2)) OR (status = 'leased' AND lease_expires_at <= $2))
                ORDER BY created_at ASC
                LIMIT 1{lock_clause}
                """,
                (workspace_id, now_iso),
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
                       lease_expires_at, payload_json, last_error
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
        now: datetime | None = None,
    ) -> None:
        timestamp = now or datetime.now(timezone.utc)
        now_iso = timestamp.isoformat()

        with self._db.transaction() as tx:
            row = tx.fetchone(
                """
                SELECT status, leased_by, estimated_cost_cents, reservation_id
                FROM nexus_jobs
                WHERE id = $1 AND workspace_id = $2
                """,
                (job_id, workspace_id),
            )
            if row is None:
                raise KeyError(f"NEXUS job not found: {job_id}")
            if str(row["status"]) != "leased" or str(row["leased_by"]) != self._worker_id:
                raise PermissionError("Job is not actively leased by this worker.")

            reservation_id = row["reservation_id"]
            if reservation_id is not None:
                settled = (
                    actual_cost_cents
                    if actual_cost_cents is not None
                    else int(row["estimated_cost_cents"])
                )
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
        release_budget: bool = True,
        retryable: bool = False,
        attempt: int = 1,
        now: datetime | None = None,
    ) -> dict[str, Any]:
        timestamp = now or datetime.now(timezone.utc)
        now_iso = timestamp.isoformat()
        will_retry = retryable and attempt < self._max_attempts
        backoff = min(3600, 5 * (2 ** max(0, attempt - 1)))
        next_attempt = timestamp + timedelta(seconds=backoff)
        marker = f"attempt:{attempt}/{self._max_attempts}:"
        stored_error = (marker + error_message)[:1000]
        with self._db.transaction() as tx:
            row = tx.fetchone(
                """SELECT status, leased_by, reservation_id FROM nexus_jobs
                   WHERE id = $1 AND workspace_id = $2""",
                (job_id, workspace_id),
            )
            if row is None:
                raise KeyError(f"NEXUS job not found: {job_id}")
            if str(row["status"]) != "leased" or str(row["leased_by"]) != self._worker_id:
                raise PermissionError("Job is not actively leased by this worker.")
            reservation_id = row["reservation_id"]
            if reservation_id is not None and release_budget and not will_retry:
                self._finance.release_reservation(workspace_id, str(reservation_id), tx=tx, now=timestamp)
            if will_retry:
                tx.execute(
                    """UPDATE nexus_jobs SET status = 'pending', leased_by = NULL,
                       lease_expires_at = $1, last_error = $2, updated_at = $3
                       WHERE id = $4 AND workspace_id = $5""",
                    (next_attempt.isoformat(), stored_error, now_iso, job_id, workspace_id),
                )
            else:
                terminal_error = stored_error if not retryable else ("dead_letter:" + stored_error)[:1000]
                tx.execute(
                    """UPDATE nexus_jobs SET status = 'failed', last_error = $1,
                       lease_expires_at = NULL, updated_at = $2
                       WHERE id = $3 AND workspace_id = $4""",
                    (terminal_error, now_iso, job_id, workspace_id),
                )
                self._outbox.enqueue(
                    event_id=f"nexus.job.dead_letter:{job_id}",
                    workspace_id=workspace_id,
                    event_type="nexus.job.dead_letter",
                    payload={"jobId": job_id, "attempt": attempt, "error": error_message[:500]},
                    tx=tx, now=timestamp,
                )
        return {"retry_scheduled": will_retry, "attempt": attempt,
                "next_attempt_at": next_attempt.isoformat() if will_retry else None}

    def process_next_job(
        self,
        workspace_id: str,
        handlers: dict[str, JobHandler],
        *,
        now: datetime | None = None,
    ) -> dict[str, Any]:
        """Executes a single bounded NEXUS worker tick (no unbounded loops)."""
        timestamp = now or datetime.now(timezone.utc)
        self.record_heartbeat(status="healthy", workspace_id=workspace_id, now=timestamp)

        job = self.lease_next_job(workspace_id, now=timestamp)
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
                    now=timestamp,
                )
                return {"outcome": "blocked", "job_id": job.id, "job_type": job.job_type, "reason": "PREPAID_ONLY_VIOLATION", "attempt": job.attempt}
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
                now=timestamp,
            )
            return {"outcome": "blocked", "job_id": job.id, "job_type": job.job_type, "reason": "UNSUPPORTED_JOB_TYPE", "attempt": job.attempt}

        try:
            self.extend_lease(workspace_id=workspace_id, job_id=job.id, now=timestamp)
            raw_result = handler(job)
            result, actual_cost_cents = raw_result if isinstance(raw_result, tuple) else (raw_result, 0)
            if actual_cost_cents is not None and (actual_cost_cents < 0 or actual_cost_cents > job.estimated_cost_cents):
                raise BlockedJobError("COST_SETTLEMENT_BLOCKED", "actual_cost_cents must be between 0 and estimated_cost_cents; unknown/overrun cost is never settled silently")
            if job.estimated_cost_cents > 0 and actual_cost_cents is None:
                raise BlockedJobError("UNKNOWN_COST_BLOCKED", "Paid handler must report actual_cost_cents")
        except BlockedJobError as exc:
            self.fail_job(workspace_id=workspace_id, job_id=job.id,
                          error_message=f"{exc.code}: {exc}", release_budget=True,
                          retryable=False, attempt=job.attempt, now=timestamp)
            return {"outcome": "blocked", "job_id": job.id, "job_type": job.job_type,
                    "reason": exc.code, "attempt": job.attempt}
        except Exception as exc:
            failure = self.fail_job(
                workspace_id=workspace_id, job_id=job.id,
                error_message=str(exc) or exc.__class__.__name__,
                release_budget=True, retryable=True, attempt=job.attempt, now=timestamp,
            )
            return {"outcome": "retry_scheduled" if failure["retry_scheduled"] else "failed",
                    "job_id": job.id, "job_type": job.job_type,
                    "reason": "HANDLER_ERROR" if failure["retry_scheduled"] else "DEAD_LETTER",
                    "attempt": job.attempt, "next_attempt_at": failure["next_attempt_at"]}

        self.complete_job(
            workspace_id=workspace_id,
            job_id=job.id,
            result=result,
            actual_cost_cents=actual_cost_cents,
            now=timestamp,
        )
        return {"outcome": "completed", "job_id": job.id, "job_type": job.job_type, "attempt": job.attempt}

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
            attempt=(int(m.group(1)) + 1 if (m := re.match(r"(?:dead_letter:)?attempt:(\d+)/", str(row.get("last_error") or ""))) else 1),
        )
