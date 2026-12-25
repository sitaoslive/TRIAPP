from __future__ import annotations

import json
import unittest
from datetime import datetime, timedelta, timezone

try:
    from fastapi.testclient import TestClient
except Exception:  # pragma: no cover
    TestClient = None  # type: ignore

from triapp_worker.config import WorkerConfig
from triapp_worker.db import SqliteDatabase
from triapp_worker.handlers import build_default_handlers
from triapp_worker.nexus_worker import BlockedJobError, LeasedNexusJob, NexusWorkerRuntime
from triapp_worker.outbox import OutboxConsumer, claim_due_events

SECRET = "remediation-secret-0123456789"


def seeded() -> SqliteDatabase:
    db = SqliteDatabase(":memory:")
    db.apply_core_schema()
    now = datetime.now(timezone.utc).isoformat()
    db.execute("INSERT INTO workspaces (id, slug, name, created_at) VALUES ('ws-1','ws','WS',$1)", (now,))
    return db


def job(job_type: str, payload: dict) -> LeasedNexusJob:
    return LeasedNexusJob(id="j1", workspace_id="ws-1", job_type=job_type,
                          idempotency_key="k1", status="leased", estimated_cost_cents=0,
                          reservation_id=None, leased_by="w", lease_expires_at=None, payload=payload)


@unittest.skipIf(TestClient is None, "fastapi not installed")
class AuthTests(unittest.TestCase):
    def test_v1_fail_closed_without_secret_and_wrong_secret(self) -> None:
        from triapp_worker.app import create_app
        no_secret = TestClient(create_app(config=WorkerConfig(scheduler_enabled=False)))
        self.assertEqual(no_secret.get("/v1/worker/handlers").status_code, 503)
        self.assertEqual(no_secret.get("/health/live").status_code, 200)
        app = create_app(config=WorkerConfig(internal_worker_secret=SECRET, scheduler_enabled=False))
        self.assertEqual(TestClient(app).get("/v1/worker/handlers").status_code, 401)
        ok = TestClient(app, headers={"Authorization": f"Bearer {SECRET}"})
        self.assertEqual(ok.get("/v1/worker/handlers").status_code, 200)

    def test_config_reads_secret_from_env(self) -> None:
        cfg = WorkerConfig.from_env({"INTERNAL_WORKER_SECRET": SECRET})
        self.assertEqual(cfg.internal_worker_secret, SECRET)
        self.assertNotIn(SECRET, repr(cfg))


class HandlerTests(unittest.TestCase):
    def test_fake_handlers_now_blocked_or_real(self) -> None:
        db = seeded()
        try:
            handlers = build_default_handlers(db)
            with self.assertRaises(BlockedJobError):
                handlers["commerce.fulfillment_recovery"](job("x", {"orderId": "missing"}))
            with self.assertRaises(BlockedJobError):
                handlers["ghl.sync"](job("ghl.sync", {}))
            result, cost = handlers["sandbox.scenario"](job("sandbox.scenario", {"synthetic": True, "visitors": 100}))
            self.assertEqual(result["revenue_usd"], 0)
            self.assertTrue(result["synthetic"])
            self.assertEqual(cost, 0)
        finally:
            db.close()

    def test_retry_backoff_then_dlq_releases(self) -> None:
        db = seeded()
        try:
            now = datetime.now(timezone.utc)
            db.execute("""INSERT INTO nexus_jobs (id, workspace_id, job_type, idempotency_key, status,
                          estimated_cost_cents, payload_json, created_at, updated_at)
                          VALUES ('j-retry','ws-1','broken','k-retry','pending',0,'{}',$1,$1)""",
                       (now.isoformat(),))
            runtime = NexusWorkerRuntime(db, worker_id="w1", max_attempts=2)
            def boom(_job):
                raise RuntimeError("boom")
            first = runtime.process_next_job("ws-1", {"broken": boom}, now=now)
            self.assertEqual(first["outcome"], "retry_scheduled")
            second = runtime.process_next_job("ws-1", {"broken": boom}, now=now + timedelta(seconds=60))
            self.assertEqual(second["outcome"], "failed")
            row = db.fetchone("SELECT status, last_error FROM nexus_jobs WHERE id='j-retry'")
            self.assertEqual(row["status"], "failed")
            self.assertIn("dead_letter", str(row["last_error"]))
        finally:
            db.close()

    def test_expired_same_worker_claim_cannot_settle_or_renew(self) -> None:
        db = seeded()
        try:
            now = datetime.now(timezone.utc)
            db.execute("""INSERT INTO nexus_jobs (id, workspace_id, job_type, idempotency_key, status,
                       estimated_cost_cents, payload_json, created_at, updated_at)
                       VALUES ('j-fence','ws-1','read','k-fence','pending',0,'{}',$1,$1)""", (now.isoformat(),))
            runtime = NexusWorkerRuntime(db, "same-worker", lease_seconds=1)
            first = runtime.lease_next_job("ws-1", now=now)
            later = now + timedelta(seconds=2)
            with self.assertRaises(PermissionError):
                runtime.extend_lease(workspace_id="ws-1", job_id=first.id, lease_owner=first.leased_by, now=later)
            second = runtime.lease_next_job("ws-1", now=later)
            self.assertNotEqual(first.leased_by, second.leased_by)
            with self.assertRaises(PermissionError):
                runtime.complete_job(workspace_id="ws-1", job_id=first.id, lease_owner=first.leased_by, result={}, now=later)
            with self.assertRaises(PermissionError):
                runtime.fail_job(workspace_id="ws-1", job_id=first.id, lease_owner=first.leased_by, error_message="stale", now=later)
            runtime.complete_job(workspace_id="ws-1", job_id=second.id, lease_owner=second.leased_by, result={}, now=later)
            self.assertEqual(db.fetchone("SELECT status FROM nexus_jobs WHERE id='j-fence'")["status"], "completed")
        finally:
            db.close()

    def test_paid_timeout_and_expired_claim_keep_reservation(self) -> None:
        for expired in (False, True):
            with self.subTest(expired=expired):
                db = seeded()
                try:
                    now = datetime.now(timezone.utc)
                    db.execute("""INSERT INTO budget_reservations (id,workspace_id,idempotency_key,provider,reserved_cents,status,created_at,updated_at)
                               VALUES ('res','ws-1','k-res','openai',20,'held',$1,$1)""", (now.isoformat(),))
                    db.execute("""INSERT INTO nexus_jobs (id,workspace_id,job_type,idempotency_key,status,estimated_cost_cents,reservation_id,payload_json,created_at,updated_at)
                               VALUES ('paid','ws-1','paid','k-paid','pending',20,'res','{}',$1,$1)""", (now.isoformat(),))
                    runtime = NexusWorkerRuntime(db, "same-worker", lease_seconds=1)
                    calls = []
                    def boom(_job):
                        calls.append(1)
                        raise RuntimeError("timeout")
                    if expired:
                        runtime.lease_next_job("ws-1", now=now)
                        now += timedelta(seconds=2)
                    result = runtime.process_next_job("ws-1", {"paid": boom}, now=now)
                    self.assertEqual(result["reason"], "RECONCILIATION_REQUIRED")
                    self.assertEqual(result["outcome"], "blocked")
                    self.assertEqual(len(calls), 0 if expired else 1)
                    self.assertEqual(db.fetchone("SELECT status FROM budget_reservations WHERE id='res'")["status"], "held")
                finally:
                    db.close()

    def test_outbox_claim_is_exclusive(self) -> None:
        db = seeded()
        try:
            consumer = OutboxConsumer(db)
            consumer.enqueue(event_id="e1", workspace_id="ws-1", event_type="t", payload={})
            self.assertEqual(len(claim_due_events(consumer, "ws-1")), 1)
            self.assertEqual(len(claim_due_events(consumer, "ws-1")), 0)
        finally:
            db.close()


if __name__ == "__main__":
    unittest.main()
