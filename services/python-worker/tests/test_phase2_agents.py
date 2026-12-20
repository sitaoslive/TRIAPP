"""Phase2 agents: NEXUS handler coverage parity (B-015/B-016)."""
import re
from pathlib import Path

from triapp_worker.handlers import build_default_handlers
from triapp_worker.nexus_worker import BlockedJobError, LeasedNexusJob

REPO = Path(__file__).resolve().parents[3]


def _catalog_ids() -> list[str]:
    text = (REPO / "apps/api/src/modules/workflows/native-workflow-catalog.ts").read_text()
    return re.findall(r'workflowId: "([^"]+)"', text)


def _schedule_ids() -> list[str]:
    text = (REPO / "apps/api/src/modules/workflows/autonomous-scheduler.ts").read_text()
    return re.findall(r'scheduleKey: "([^"]+)"', text)


def test_every_catalog_workflow_and_schedule_has_handler():
    handlers = build_default_handlers(None)
    for workflow_id in _catalog_ids():
        assert workflow_id in handlers, workflow_id
    for schedule_key in _schedule_ids():
        assert schedule_key in handlers, schedule_key
    assert len(handlers) >= 100


def test_blocked_handlers_raise_blocked_not_fake_success():
    handlers = build_default_handlers(None)
    job = LeasedNexusJob(
        id="job-1", workspace_id="ws-1", job_type="social.publishing",
        idempotency_key="k1", status="leased", estimated_cost_cents=0,
        reservation_id=None, leased_by="w1", lease_expires_at=None,
        payload={}, attempt=1,
    )
    try:
        handlers["social.publishing"](job)
        raise AssertionError("expected BlockedJobError")
    except BlockedJobError as exc:
        assert exc.code == "APPROVAL_REQUIRED"
