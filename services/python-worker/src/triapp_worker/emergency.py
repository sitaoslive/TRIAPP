from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable, Literal

from .db import QueryExecutor

EmergencyScopeType = Literal[
    "global_paid_execution",
    "global_external_comms",
    "global_autonomous_missions",
    "workspace",
    "project",
    "agent",
    "provider",
]


@dataclass(frozen=True)
class EmergencyHaltError(Exception):
    scope_type: str
    scope_id: str
    reason: str

    def __str__(self) -> str:
        return (
            f"Operation blocked by active emergency halt "
            f"({self.scope_type}:{self.scope_id}): {self.reason}"
        )


class EmergencyControlsGuard:
    """Reads Section 84 emergency_controls from Supabase/PostgreSQL and fails closed."""

    def __init__(self, db: QueryExecutor) -> None:
        self._db = db

    def is_halted(self, scope_type: EmergencyScopeType, scope_id: str) -> tuple[bool, str | None]:
        row = self._db.fetchone(
            "SELECT halted, reason FROM emergency_controls WHERE scope_type = $1 AND scope_id = $2",
            (scope_type, scope_id),
        )
        if row is None:
            return False, None
        return bool(row["halted"]), str(row["reason"])

    def assert_not_halted(self, checks: Iterable[tuple[EmergencyScopeType, str]]) -> None:
        for scope_type, scope_id in checks:
            halted, reason = self.is_halted(scope_type, scope_id)
            if halted:
                raise EmergencyHaltError(
                    scope_type=scope_type,
                    scope_id=scope_id,
                    reason=reason or "Emergency halt active",
                )
