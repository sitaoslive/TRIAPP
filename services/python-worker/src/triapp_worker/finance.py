from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

from .db import QueryExecutor


@dataclass(frozen=True)
class ReservationError(Exception):
    code: str
    message: str

    def __str__(self) -> str:
        return f"{self.code}: {self.message}"


@dataclass(frozen=True)
class VerifiedReservation:
    id: str
    workspace_id: str
    provider: str
    reserved_cents: int
    status: str


class FinancialReservationVerifier:
    """Verifies, commits, and releases Section 16 budget_reservations in the database."""

    def __init__(self, db: QueryExecutor) -> None:
        self._db = db

    def verify_held_reservation(
        self,
        workspace_id: str,
        reservation_id: str,
        required_cents: int,
    ) -> VerifiedReservation:
        row = self._db.fetchone(
            """
            SELECT id, workspace_id, provider, reserved_cents, status
            FROM budget_reservations
            WHERE id = $1 AND workspace_id = $2
            """,
            (reservation_id, workspace_id),
        )
        if row is None:
            raise ReservationError(
                code="PREPAID_ONLY_VIOLATION",
                message="Verified budget reservation not found for this workspace.",
            )

        status = str(row["status"])
        reserved_cents = int(row["reserved_cents"])
        if status != "held":
            raise ReservationError(
                code="RESERVATION_NOT_HELD",
                message=f"Budget reservation is in status '{status}', expected 'held'.",
            )
        if reserved_cents < required_cents:
            raise ReservationError(
                code="BUDGET_EXCEEDED",
                message=(
                    f"Reserved amount ({reserved_cents} cents) is below required "
                    f"cost ({required_cents} cents)."
                ),
            )
        return VerifiedReservation(
            id=str(row["id"]),
            workspace_id=str(row["workspace_id"]),
            provider=str(row["provider"]),
            reserved_cents=reserved_cents,
            status=status,
        )

    def commit_reservation(
        self,
        workspace_id: str,
        reservation_id: str,
        settled_cents: int,
        *,
        tx: QueryExecutor | None = None,
        now: datetime | None = None,
    ) -> None:
        if settled_cents < 0:
            raise ReservationError(
                code="INVALID_SETTLEMENT",
                message="settled_cents must be non-negative.",
            )
        executor = tx if tx is not None else self._db
        row = executor.fetchone(
            """
            SELECT reserved_cents, status
            FROM budget_reservations
            WHERE id = $1 AND workspace_id = $2
            """,
            (reservation_id, workspace_id),
        )
        if row is None:
            raise ReservationError(
                code="RESERVATION_NOT_FOUND",
                message=f"Budget reservation not found: {reservation_id}",
            )
        if str(row["status"]) != "held":
            raise ReservationError(
                code="RESERVATION_NOT_HELD",
                message=f"Cannot commit reservation in status '{row['status']}'.",
            )
        if settled_cents > int(row["reserved_cents"]):
            raise ReservationError(
                code="BUDGET_EXCEEDED",
                message="Actual settled cost exceeds reserved budget ceiling.",
            )

        now_iso = (now or datetime.now(timezone.utc)).isoformat()
        changed = executor.execute(
            """
            UPDATE budget_reservations
            SET status = 'committed', settled_cents = $1, updated_at = $2
            WHERE id = $3 AND workspace_id = $4 AND status = 'held'
            """,
            (settled_cents, now_iso, reservation_id, workspace_id),
        )
        if changed != 1:
            raise ReservationError(code="RESERVATION_NOT_HELD", message="Reservation changed before settlement")

    def release_reservation(
        self,
        workspace_id: str,
        reservation_id: str,
        *,
        tx: QueryExecutor | None = None,
        now: datetime | None = None,
    ) -> None:
        executor = tx if tx is not None else self._db
        now_iso = (now or datetime.now(timezone.utc)).isoformat()
        executor.execute(
            """
            UPDATE budget_reservations
            SET status = 'released', updated_at = $1
            WHERE id = $2 AND workspace_id = $3 AND status = 'held'
            """,
            (now_iso, reservation_id, workspace_id),
        )
