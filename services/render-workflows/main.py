"""TRIAPP Render runtime: bounded diagnostics, no provider keys or customer data."""
from __future__ import annotations
import hashlib
import json
import os
import re
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from render import FlowContext, Retry, TaskContext, Workflows

app = Workflows(default_plan="flex", default_timeout=30)
ID_PATTERN = re.compile(r"^[A-Za-z0-9_.:-]{1,128}$")
MAX_RESPONSE = 65536


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def origin(env=os.environ) -> str:
    raw = env.get("TRIAPP_BACKEND_ORIGIN", "").strip()
    if not raw:
        raise ValueError("TRIAPP_BACKEND_ORIGIN not configured")
    parts = urlsplit(raw)
    if (parts.scheme != "https" or not parts.hostname or parts.username or parts.password
            or parts.query or parts.fragment or parts.path not in ("", "/")):
        raise ValueError("TRIAPP_BACKEND_ORIGIN must be an HTTPS origin")
    return raw.rstrip("/")


def request_json(path, *, env=os.environ, body=None, token=None, opener=None):
    headers = {"Accept": "application/json"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body, separators=(",", ":")).encode()
    if token:
        headers["Authorization"] = "Bearer " + token
    request = Request(origin(env) + path, data=data, headers=headers,
                      method="POST" if body is not None else "GET")
    try:
        with (opener or build_opener(NoRedirect())).open(request, timeout=8) as response:
            raw = response.read(MAX_RESPONSE + 1)
            if len(raw) > MAX_RESPONSE:
                raise ValueError("Backend response too large")
            value = json.loads(raw)
            if not isinstance(value, dict):
                raise ValueError("Invalid backend response")
            return value
    except HTTPError as exc:
        raise RuntimeError(f"Backend HTTP {exc.code}") from None
    except (URLError, TimeoutError, OSError):
        raise RuntimeError("Backend unavailable") from None
    except (json.JSONDecodeError, UnicodeError):
        raise ValueError("Invalid backend response") from None


def probe(kind, *, env=os.environ, opener=None):
    if kind not in ("live", "ready"):
        raise ValueError("Unsupported probe")
    expected = "ok" if kind == "live" else "ready"
    result = request_json("/health/" + kind, env=env, opener=opener)
    if result.get("status") != expected:
        raise RuntimeError("Backend is not " + kind)
    return {"probe": kind, "status": expected}


def runtime_probe():
    return {"status": "ok", "runtime": "triapp-render-workflows",
            "python": ".".join(str(v) for v in sys.version_info[:3]),
            "provider_calls": 0, "dispatch_enabled": os.environ.get("TRIAPP_RENDER_DIAGNOSTIC_DISPATCH", "") == "true"}


def dispatch_diagnostic(envelope, *, env=os.environ, opener=None):
    # The first supported task is intentionally only the existing zero-cost
    # NEXUS diagnostic. Never execute arbitrary user-supplied commands.
    if env.get("TRIAPP_RENDER_DIAGNOSTIC_DISPATCH", "") != "true":
        raise RuntimeError("Diagnostic dispatch disabled")
    if not isinstance(envelope, dict) or set(envelope) != {
        "workspaceId", "missionId", "taskId", "taskName", "idempotencyKey", "artifactRefs"
    }:
        raise ValueError("Invalid dispatch envelope")
    for key in ("workspaceId", "missionId", "taskId", "idempotencyKey"):
        if not isinstance(envelope[key], str) or not ID_PATTERN.fullmatch(envelope[key]):
            raise ValueError("Invalid dispatch identity")
    if envelope["taskName"] != "system.diagnostic.ping" or envelope["artifactRefs"] != []:
        raise ValueError("Only a zero-cost diagnostic without artifacts is supported")
    if env.get("TRIAPP_RENDER_WORKSPACE_ID") != envelope["workspaceId"]:
        raise ValueError("Workspace not authorized")
    token = env.get("TRIAPP_RENDER_NEXUS_TOKEN", "").strip()
    if not token:
        raise RuntimeError("Diagnostic credential not configured")
    identity = json.dumps([envelope["workspaceId"], envelope["missionId"],
                           envelope["taskId"], envelope["idempotencyKey"]], separators=(",", ":"))
    key = "render-diagnostic:" + hashlib.sha256(identity.encode()).hexdigest()
    result = request_json("/v1/nexus/jobs", env=env, opener=opener, token=token, body={
        "workspaceId": envelope["workspaceId"], "jobType": "system.diagnostic.ping",
        "idempotencyKey": key, "payload": {"echo": "render-diagnostic"},
        "estimatedCostCents": 0, "prepaidWalletVerified": False,
    })
    job = result.get("job")
    if not isinstance(job, dict) or not isinstance(job.get("id"), str) or not job["id"]:
        raise RuntimeError("Backend did not return a job receipt")
    return {"status": "submitted", "jobId": job["id"], "idempotencyKey": key}


@app.task(name="triapp_runtime_probe", timeout_seconds=30, retry=Retry(max_retries=0, wait_duration_ms=1000))
def triapp_runtime_probe(ctx: TaskContext):
    return runtime_probe()


@app.flow(name="triapp_backend_readiness", timeout_seconds=30)
async def triapp_backend_readiness(ctx: FlowContext):
    live = await ctx.step("backend_live", probe, "live", retry=Retry(max_retries=1, wait_duration_ms=1000))
    ready = await ctx.step("backend_ready", probe, "ready", retry=Retry(max_retries=1, wait_duration_ms=1000))
    return {"status": "ready", "checks": [live, ready]}


@app.task(name="triapp_dispatch", timeout_seconds=30, retry=Retry(max_retries=0, wait_duration_ms=1000))
def triapp_dispatch(ctx: TaskContext, envelope: dict):
    return dispatch_diagnostic(envelope)


def catalog_audit(*, env=os.environ, opener=None):
    token = env.get("TRIAPP_RENDER_NEXUS_TOKEN", "").strip()
    if not token:
        raise RuntimeError("Catalog credential not configured")
    payload = request_json("/v1/workflows/catalog", env=env, opener=opener, token=token)
    rows = payload.get("workflows")
    if not isinstance(rows, list) or not rows:
        raise ValueError("Backend returned no workflow catalog")
    seen = set()
    by_family = {}
    approval_required = 0
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Invalid catalog entry")
        name, family, approval = row.get("workflowId"), row.get("family"), row.get("requiresOwnerApproval")
        if not isinstance(name, str) or not ID_PATTERN.fullmatch(name) or name in seen:
            raise ValueError("Invalid or duplicate workflow identifier")
        if family not in {"executive", "commercial", "payment", "fulfillment", "marketing", "youtube",
                          "creative", "product", "finance", "operations", "engineering", "system"}:
            raise ValueError("Invalid workflow family")
        if not isinstance(approval, bool):
            raise ValueError("Approval policy missing")
        seen.add(name)
        by_family[family] = by_family.get(family, 0) + 1
        approval_required += int(approval)
    if payload.get("totalWorkflows") != len(seen):
        raise ValueError("Catalog count mismatch")
    return {"status": "audited", "definitions": len(seen), "by_family": by_family,
            "approval_required": approval_required, "execution_certified": False}


@app.task(name="triapp_workflow_catalog_audit", timeout_seconds=30, retry=Retry(max_retries=0, wait_duration_ms=1000))
def triapp_workflow_catalog_audit(ctx: TaskContext):
    return catalog_audit()


if __name__ == "__main__":
    app.start()
