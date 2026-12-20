from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

from .db import QueryExecutor, WorkerDatabase


@dataclass(frozen=True)
class OutboxEvent:
    event_id: str
    workspace_id: str
    event_type: str
    payload: dict[str, Any]
    status: str
    attempts: int
    max_attempts: int
    next_attempt_at: str
    last_error: str | None


class OutboxConsumer:
    """Durable transactional outbox reader/updater for the Python worker."""

    def __init__(self, db: WorkerDatabase) -> None:
        self._db = db

    def enqueue(
        self,
        *,
        event_id: str,
        workspace_id: str,
        event_type: str,
        payload: dict[str, Any],
        tx: QueryExecutor | None = None,
        now: datetime | None = None,
    ) -> None:
        executor = tx if tx is not None else self._db
        now_iso = (now or datetime.now(timezone.utc)).isoformat()
        executor.execute(
            """
            INSERT INTO event_outbox
              (event_id, workspace_id, event_type, payload_json, status, attempts,
               max_attempts, next_attempt_at, last_error, created_at, updated_at)
            VALUES ($1, $2, $3, $4, 'pending', 0, 5, $5, NULL, $6, $7)
            ON CONFLICT (event_id) DO NOTHING
            """,
            (
                event_id,
                workspace_id,
                event_type,
                json.dumps(payload, sort_keys=True),
                now_iso,
                now_iso,
                now_iso,
            ),
        )

    def list_due_events(
        self,
        workspace_id: str,
        *,
        limit: int = 20,
        now: datetime | None = None,
    ) -> list[OutboxEvent]:
        now_iso = (now or datetime.now(timezone.utc)).isoformat()
        rows = self._db.fetchall(
            """
            SELECT event_id, workspace_id, event_type, payload_json, status,
                   attempts, max_attempts, next_attempt_at, last_error
            FROM event_outbox
            WHERE workspace_id = $1
              AND status = 'pending'
              AND next_attempt_at <= $2
            ORDER BY created_at ASC
            LIMIT $3
            """,
            (workspace_id, now_iso, max(1, min(limit, 100))),
        )
        return [
            OutboxEvent(
                event_id=str(r["event_id"]),
                workspace_id=str(r["workspace_id"]),
                event_type=str(r["event_type"]),
                payload=json.loads(str(r["payload_json"])),
                status=str(r["status"]),
                attempts=int(r["attempts"]),
                max_attempts=int(r["max_attempts"]),
                next_attempt_at=str(r["next_attempt_at"]),
                last_error=str(r["last_error"]) if r["last_error"] is not None else None,
            )
            for r in rows
        ]

    def mark_published(
        self,
        workspace_id: str,
        event_id: str,
        *,
        now: datetime | None = None,
    ) -> None:
        now_iso = (now or datetime.now(timezone.utc)).isoformat()
        self._db.execute(
            """
            UPDATE event_outbox
            SET status = 'published', last_error = NULL, updated_at = $1
            WHERE event_id = $2 AND workspace_id = $3 AND status = 'pending'
            """,
            (now_iso, event_id, workspace_id),
        )

    def mark_failed(
        self,
        workspace_id: str,
        event_id: str,
        error_message: str,
        *,
        now: datetime | None = None,
    ) -> str:
        current = self._db.fetchone(
            """
            SELECT attempts, max_attempts
            FROM event_outbox
            WHERE event_id = $1 AND workspace_id = $2
            """,
            (event_id, workspace_id),
        )
        if current is None:
            raise KeyError(f"Outbox event not found: {event_id}")

        next_attempts = int(current["attempts"]) + 1
        max_attempts = int(current["max_attempts"])
        timestamp = now or datetime.now(timezone.utc)
        now_iso = timestamp.isoformat()

        if next_attempts >= max_attempts:
            next_status = "dead_letter"
            next_attempt_iso = now_iso
        else:
            next_status = "pending"
            backoff_seconds = min(300, 5 * (2 ** (next_attempts - 1)))
            next_attempt_iso = (timestamp + timedelta(seconds=backoff_seconds)).isoformat()

        self._db.execute(
            """
            UPDATE event_outbox
            SET status = $1, attempts = $2, next_attempt_at = $3,
                last_error = $4, updated_at = $5
            WHERE event_id = $6 AND workspace_id = $7
            """,
            (
                next_status,
                next_attempts,
                next_attempt_iso,
                error_message[:1000],
                now_iso,
                event_id,
                workspace_id,
            ),
        )
        return next_status


def claim_due_events(consumer: OutboxConsumer, workspace_id: str, *, limit: int = 20,
                     lease_seconds: int = 120, now: datetime | None = None) -> list[OutboxEvent]:
    """Atomically claim due events by pushing next_attempt_at to a lease expiry.

    Only the conditional-update winner may publish; a crashed publisher's event
    becomes due again after the lease (at-least-once, sink must honor event_id
    idempotency). No schema change required.
    """
    timestamp = now or datetime.now(timezone.utc)
    claimed: list[OutboxEvent] = []
    for event in consumer.list_due_events(workspace_id, limit=limit, now=timestamp):
        lease_until = (timestamp + timedelta(seconds=max(10, min(lease_seconds, 3600)))).isoformat()
        consumer._db.execute(
            """UPDATE event_outbox SET next_attempt_at = $1, updated_at = $2
               WHERE event_id = $3 AND workspace_id = $4 AND status = 'pending'
                 AND next_attempt_at = $5""",
            (lease_until, timestamp.isoformat(), event.event_id, workspace_id, event.next_attempt_at),
        )
        row = consumer._db.fetchone(
            "SELECT next_attempt_at, status FROM event_outbox WHERE event_id = $1 AND workspace_id = $2",
            (event.event_id, workspace_id),
        )
        if row is not None and str(row["status"]) == "pending" and str(row["next_attempt_at"]) == lease_until:
            claimed.append(event)
    return claimed


class HttpOutboxSink:
    """Real webhook sink; non-2xx raises so retry/backoff/DLQ applies."""

    def __init__(self, url: str, secret: str | None = None, timeout_seconds: int = 15) -> None:
        self._url = url
        self._secret = secret
        self._timeout = timeout_seconds

    def __call__(self, event: OutboxEvent) -> None:
        import urllib.request

        body = json.dumps({
            "event_id": event.event_id, "workspace_id": event.workspace_id,
            "event_type": event.event_type, "payload": event.payload,
            "attempt": event.attempts + 1,
        }, sort_keys=True).encode("utf-8")
        headers = {"Content-Type": "application/json", "Idempotency-Key": event.event_id,
                   "X-Event-Id": event.event_id}
        if self._secret:
            headers["X-Internal-Worker-Secret"] = self._secret
        request = urllib.request.Request(self._url, data=body, headers=headers, method="POST")
        with urllib.request.urlopen(request, timeout=self._timeout) as response:  # noqa: S310 - operator-configured URL
            if response.status < 200 or response.status >= 300:
                raise RuntimeError(f"outbox sink HTTP {response.status}")
