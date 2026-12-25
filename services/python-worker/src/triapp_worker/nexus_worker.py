from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Literal
from uuid import uuid4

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

    def extend_lease(self, *, workspace_id: str, job_id: str, lease_owner: str, now: datetime | None = None) -> str:
        timestamp = now or datetime.now(timezone.utc)
        expires = (timestamp + timedelta(seconds=self._lease_seconds)).isoformat()
        changed = self._db.execute(
            """UPDATE nexus_jobs SET lease_expires_at = $1, updated_at = $2
               WHERE id = $3 AND workspace_id = $4 AND status = 'leased' AND leased_by = $5
                 AND lease_expires_at > $2""",
            (expires, timestamp.isoformat(), job_id, workspace_id, lease_owner),
        )
        if changed != 1:
            raise PermissionError("Job is not actively leased by this claim.")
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
                SET status = 'leased', leased_by = $1, lease_expires_at = $2, updated_at = $3,
                    last_error = CASE WHEN status = 'leased' AND last_error IS NULL THEN 'attempt:1/5:lease expired; reconcile effects' ELSE last_error END
                WHERE id = $4 AND workspace_id = $5
                """,
                (f"{self._worker_id}:{uuid4()}", lease_expires_iso, now_iso, job_id, workspace_id),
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
        lease_owner: str,
        result: dict[str, Any],
        actual_cost_cents: int | None = None,
        now: datetime | None = None,
    ) -> None:
        timestamp = now or datetime.now(timezone.utc)
        now_iso = timestamp.isoformat()

        with self._db.transaction() as tx:
            row = tx.fetchone(
                """SELECT status, leased_by, estimated_cost_cents, reservation_id
                FROM nexus_jobs WHERE id = $1 AND workspace_id = $2
                  AND status = 'leased' AND leased_by = $3 AND lease_expires_at > $4"""
                + (" FOR UPDATE" if self._db.dialect == "postgres" else ""),
                (job_id, workspace_id, lease_owner, now_iso),
            )
            if row is None:
                raise PermissionError("Job is not actively leased by this claim.")

            reservation_id = row["reservation_id"]
            if reservation_id is not None:
                if actual_cost_cents is None or not isinstance(actual_cost_cents, int) or isinstance(actual_cost_cents, bool) or not 0 <= actual_cost_cents <= int(row["estimated_cost_cents"]):
                    raise ValueError("Paid settlement requires actual bounded integer cost")
                settled = actual_cost_cents
                self._finance.commit_reservation(
                    workspace_id,
                    str(reservation_id),
                    settled,
                    tx=tx,
                    now=timestamp,
                )

            changed = tx.execute(
                """UPDATE nexus_jobs SET status = 'completed', result_json = $1, lease_expires_at = NULL, updated_at = $2
                WHERE id = $3 AND workspace_id = $4 AND status = 'leased' AND leased_by = $5 AND lease_expires_at > $2""",
                (json.dumps(result, sort_keys=True), now_iso, job_id, workspace_id, lease_owner),
            )
            if changed != 1:
                raise PermissionError("Job claim lost before settlement.")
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
        lease_owner: str,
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
                   WHERE id = $1 AND workspace_id = $2 AND status = 'leased' AND leased_by = $3 AND lease_expires_at > $4"""
                + (" FOR UPDATE" if self._db.dialect == "postgres" else ""),
                (job_id, workspace_id, lease_owner, now_iso),
            )
            if row is None:
                raise PermissionError("Job is not actively leased by this claim.")
            reservation_id = row["reservation_id"]
            if reservation_id is not None and release_budget and not will_retry:
                self._finance.release_reservation(workspace_id, str(reservation_id), tx=tx, now=timestamp)
            if will_retry:
                changed = tx.execute(
                    """UPDATE nexus_jobs SET status = 'pending', leased_by = NULL,
                       lease_expires_at = $1, last_error = $2, updated_at = $3
                       WHERE id = $4 AND workspace_id = $5 AND status = 'leased' AND leased_by = $6 AND lease_expires_at > $3""",
                    (next_attempt.isoformat(), stored_error, now_iso, job_id, workspace_id, lease_owner),
                )
                if changed != 1:
                    raise PermissionError("Job claim lost before retry.")
            else:
                terminal_error = stored_error if not retryable else ("dead_letter:" + stored_error)[:1000]
                changed = tx.execute(
                    """UPDATE nexus_jobs SET status = 'failed', last_error = $1,
                       lease_expires_at = NULL, updated_at = $2
                       WHERE id = $3 AND workspace_id = $4 AND status = 'leased' AND leased_by = $5 AND lease_expires_at > $2""",
                    (terminal_error, now_iso, job_id, workspace_id, lease_owner),
                )
                if changed != 1:
                    raise PermissionError("Job claim lost before failure settlement.")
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

        if not job.leased_by:
            raise PermissionError("NEXUS did not return a claim token.")
        lease_owner = job.leased_by
        def settlement_now() -> datetime:
            return now or datetime.now(timezone.utc)

        external = (job.payload.get("externalMutation") is True or job.payload.get("externalSideEffect") is True
                    or job.payload.get("sideEffectPolicy") == "external_mutation")
        paid = job.estimated_cost_cents > 0
        reconciliation = job.payload.get("reconciliation")
        state = reconciliation.get("state") if isinstance(reconciliation, dict) else None
        dispatch_started = False
        try:
            if job.attempt > 1 and (paid or (external and state != "verified_not_applied")):
                raise BlockedJobError("RECONCILIATION_REQUIRED", "Provider readback must prove non-application before retry")
            if paid:
                self._emergency.assert_not_halted([("global_paid_execution", "global")])
                if not job.reservation_id:
                    raise BlockedJobError("PREPAID_ONLY_VIOLATION", "Paid job missing verified reservation")
                self._finance.verify_held_reservation(workspace_id, job.reservation_id, job.estimated_cost_cents)
            handler = handlers.get(job.job_type)
            if handler is None:
                raise BlockedJobError("UNSUPPORTED_JOB_TYPE", f"No registered handler for {job.job_type}")
            self.extend_lease(workspace_id=workspace_id, job_id=job.id, lease_owner=lease_owner, now=settlement_now())
            dispatch_started = True
            raw_result = handler(job)
            result, actual_cost_cents = raw_result if isinstance(raw_result, tuple) else (raw_result, None)
            if actual_cost_cents is not None and (type(actual_cost_cents) is not int or not 0 <= actual_cost_cents <= job.estimated_cost_cents):
                raise BlockedJobError("COST_SETTLEMENT_BLOCKED", "Actual cost outside reservation bounds")
            if paid and actual_cost_cents is None:
                raise BlockedJobError("UNKNOWN_COST_BLOCKED", "Paid handler must report actual cost")
            self.complete_job(workspace_id=workspace_id, job_id=job.id, lease_owner=lease_owner,
                              result=result, actual_cost_cents=actual_cost_cents, now=settlement_now())
            return {"outcome": "completed", "job_id": job.id, "job_type": job.job_type, "attempt": job.attempt}
        except Exception as exc:
            ambiguous = (paid or external) and (dispatch_started or job.attempt > 1)
            code = exc.code if isinstance(exc, BlockedJobError) else ("RECONCILIATION_REQUIRED" if ambiguous else "HANDLER_ERROR")
            retry = not ambiguous and not isinstance(exc, BlockedJobError)
            try:
                failure = self.fail_job(workspace_id=workspace_id, job_id=job.id, lease_owner=lease_owner,
                    error_message=f"{code}: {exc}", release_budget=not ambiguous,
                    retryable=retry, attempt=job.attempt, now=settlement_now())
            except PermissionError:
                return {"outcome": "blocked", "job_id": job.id, "job_type": job.job_type, "reason": "LEASE_LOST", "attempt": job.attempt}
            return {"outcome": "retry_scheduled" if failure["retry_scheduled"] else ("blocked" if ambiguous or isinstance(exc, BlockedJobError) else "failed"),
                    "job_id": job.id, "job_type": job.job_type, "reason": "DEAD_LETTER" if retry and not failure["retry_scheduled"] else code,
                    "attempt": job.attempt, "next_attempt_at": failure["next_attempt_at"]}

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
