from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timezone
from typing import Any

REDACTED = "[REDACTED]"

SENSITIVE_KEYS = {
    "password",
    "secret",
    "token",
    "api_key",
    "apikey",
    "authorization",
    "service_role_key",
    "supabase_service_role_key",
    "database_url",
    "connection_string",
}

SECRET_VALUE_PATTERNS = (
    re.compile(r"postgres(?:ql)?://[^:\s]+:[^@\s]+@", re.IGNORECASE),
    re.compile(r"\bBearer\s+[A-Za-z0-9._-]{10,}\b", re.IGNORECASE),
    re.compile(r"\bsk_(?:live|test)_[A-Za-z0-9]{12,}\b"),
    re.compile(r"\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b"),
    re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}\b"),
    re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"),
)


def redact_string(value: str) -> str:
    result = value
    for pattern in SECRET_VALUE_PATTERNS:
        if pattern.pattern.startswith("postgres"):
            result = pattern.sub("postgresql://[REDACTED]@", result)
        else:
            result = pattern.sub(REDACTED, result)
    return result


def redact_value(value: Any, key_hint: str | None = None) -> Any:
    if key_hint is not None:
        normalized = key_hint.strip().lower()
        if any(sensitive in normalized for sensitive in SENSITIVE_KEYS):
            return REDACTED

    if isinstance(value, str):
        return redact_string(value)
    if isinstance(value, dict):
        return {str(k): redact_value(v, key_hint=str(k)) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [redact_value(item) for item in value]
    return value


class StructuredRedactingLogger:
    """Structured JSON logger that redacts credentials before emitting."""

    def __init__(self, name: str = "triapp-python-worker", level: str = "INFO") -> None:
        self._logger = logging.getLogger(name)
        self._logger.setLevel(getattr(logging, level.upper(), logging.INFO))

    def format_entry(self, level: str, message: str, **fields: Any) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "service": "triapp-python-worker",
            "level": level.upper(),
            "message": redact_string(message),
        }
        if fields:
            payload["fields"] = redact_value(fields)
        return json.dumps(payload, default=str, sort_keys=True)

    def info(self, message: str, **fields: Any) -> str:
        line = self.format_entry("INFO", message, **fields)
        self._logger.info(line)
        return line

    def warning(self, message: str, **fields: Any) -> str:
        line = self.format_entry("WARNING", message, **fields)
        self._logger.warning(line)
        return line

    def error(self, message: str, **fields: Any) -> str:
        line = self.format_entry("ERROR", message, **fields)
        self._logger.error(line)
        return line
