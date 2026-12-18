from fastapi.testclient import TestClient

from triapp_worker.app import create_app


def test_health_live() -> None:
    client = TestClient(create_app())
    res = client.get("/health/live")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert data["service"] == "triapp-python-worker"


def test_hermes_blocks_paid_without_reservation() -> None:
    client = TestClient(create_app())
    res = client.post(
        "/v1/hermes/execute",
        json={
            "workspace_id": "ws-1",
            "mission_id": "mis-1",
            "idempotency_key": "k-1",
            "autonomy_level": 2,
            "max_turns": 5,
            "estimated_cost_cents": 25,
            "prompt": "Prepare summary",
        },
    )
    assert res.status_code == 402
    assert res.json()["error"]["code"] == "PREPAID_ONLY_VIOLATION"


def test_hermes_blocks_above_daily_ceiling() -> None:
    client = TestClient(create_app())
    res = client.post(
        "/v1/hermes/execute",
        json={
            "workspace_id": "ws-1",
            "mission_id": "mis-1",
            "idempotency_key": "k-2",
            "autonomy_level": 2,
            "max_turns": 5,
            "estimated_cost_cents": 501,
            "reservation_id": "res-1",
            "prompt": "Expensive request",
        },
    )
    assert res.status_code == 402
    assert res.json()["error"]["code"] == "BUDGET_EXCEEDED"


def test_hermes_fails_closed_when_unconfigured() -> None:
    client = TestClient(create_app())
    res = client.post(
        "/v1/hermes/execute",
        json={
            "workspace_id": "ws-1",
            "mission_id": "mis-1",
            "idempotency_key": "k-3",
            "autonomy_level": 1,
            "max_turns": 3,
            "estimated_cost_cents": 0,
            "prompt": "Dry run",
        },
    )
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "TRANSPORT_UNCONFIGURED"
