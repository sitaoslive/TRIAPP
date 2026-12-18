from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Any, Literal

from .db import QueryExecutor

AuditOutcome = Literal["allowed", "denied", "failed"]


class WorkerAuditLogger:
    """Appends immutable governance audit rows into `audit_logs`."""

    def __init__(self, db: QueryExecutor, actor_id: str) -> None:
        self._db = db
        self._actor_id = actor_id

    def record(
        self,
        *,
        workspace_id: str,
        action: str,
        resource_type: str,
        resource_id: str,
        outcome: AuditOutcome,
        metadata: dict[str, Any] | None = None,
        now: datetime | None = None,
    ) -> str:
        audit_id = str(uuid.uuid4())
        created_at = (now or datetime.now(timezone.utc)).isoformat()
        self._db.execute(
            """
            INSERT INTO audit_logs
              (id, workspace_id, actor_id, action, resource_type, resource_id, outcome, metadata_json, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            """,
            (
                audit_id,
                workspace_id,
                self._actor_id,
                action,
                resource_type,
                resource_id,
                outcome,
                json.dumps(metadata or {}, sort_keys=True),
                created_at,
            ),
        )
        return audit_id
