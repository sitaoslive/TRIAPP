import io
import json
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import main


class Response(io.BytesIO):
    pass


class Opener:
    def __init__(self, value):
        self.value = value
        self.requests = []

    def open(self, request, timeout):
        self.requests.append((request, timeout))
        if isinstance(self.value, Exception):
            raise self.value
        return Response(json.dumps(self.value).encode())


class Tests(unittest.TestCase):
    def setUp(self):
        self.env = {"TRIAPP_BACKEND_ORIGIN": "https://example.test",
                    "TRIAPP_RENDER_DIAGNOSTIC_DISPATCH": "true",
                    "TRIAPP_RENDER_WORKSPACE_ID": "ws",
                    "TRIAPP_RENDER_NEXUS_TOKEN": "test-only-token"}
        self.envelope = {"workspaceId":"ws", "missionId":"mission", "taskId":"task",
                         "taskName":"system.diagnostic.ping", "idempotencyKey":"key",
                         "artifactRefs":[]}

    def test_runtime_probe(self):
        self.assertEqual(main.runtime_probe()["provider_calls"], 0)

    def test_sdk_registration(self):
        self.assertIn("triapp_runtime_probe", main.app._registry.get_task_names())
        self.assertIn("triapp_dispatch", main.app._registry.get_task_names())

    def test_render_registration_timeout_bounds(self):
        for name in main.app._registry.get_task_names():
            task = main.app._registry.get_task(name)
            self.assertGreaterEqual(task.options.timeout_seconds, 30, name)

    def test_origin_rejects_credentials_and_http(self):
        for url in ("http://x", "https://a:b@x", "https://x/path", "https://x/?q=1"):
            with self.assertRaises(ValueError):
                main.origin({"TRIAPP_BACKEND_ORIGIN": url})

    def test_live_and_ready(self):
        for kind, status in (("live", "ok"), ("ready", "ready")):
            op = Opener({"status":status})
            self.assertEqual(main.probe(kind, env=self.env, opener=op)["status"], status)
            self.assertEqual(op.requests[0][0].full_url, "https://example.test/health/"+kind)
            self.assertIsNone(op.requests[0][0].get_header("Authorization"))

    def test_degraded_and_http_error_not_success(self):
        with self.assertRaises(RuntimeError):
            main.probe("ready",env=self.env,opener=Opener({"status":"degraded"}))
        with self.assertRaisesRegex(RuntimeError, "503"):
            main.probe("ready",env=self.env,opener=Opener(HTTPError("https://example.test",503,"error",{},None)))

    def test_disabled_dispatch(self):
        with self.assertRaisesRegex(RuntimeError, "disabled"):
            main.dispatch_diagnostic(self.envelope,env={},opener=Opener({}))

    def test_cross_workspace_paid_job_and_artifact_rejected(self):
        for changes in ({"workspaceId":"other"}, {"taskName":"purchase"}, {"artifactRefs":["secret"]}):
            op = Opener({})
            with self.assertRaises(ValueError):
                main.dispatch_diagnostic(dict(self.envelope,**changes),env=self.env,opener=op)
            self.assertEqual(op.requests,[])

    def test_idempotency_and_zero_cost(self):
        op = Opener({"job":{"id":"job1"}})
        a = main.dispatch_diagnostic(self.envelope,env=self.env,opener=op)
        b = main.dispatch_diagnostic(self.envelope,env=self.env,opener=op)
        self.assertEqual(a,b)
        body = json.loads(op.requests[0][0].data)
        self.assertEqual(body["estimatedCostCents"],0)
        self.assertEqual(body["idempotencyKey"],a["idempotencyKey"])
        self.assertEqual(body["jobType"], "system.diagnostic.ping")

    def test_catalog_counts_and_duplicate_rejection(self):
        row = {"workflowId":"finance.daily", "family":"finance", "requiresOwnerApproval":True}
        result = main.catalog_audit(env=self.env,opener=Opener({"workflows":[row],"totalWorkflows":1}))
        self.assertEqual(result["approval_required"],1)
        self.assertFalse(result["execution_certified"])
        with self.assertRaisesRegex(ValueError,"duplicate"):
            main.catalog_audit(env=self.env,opener=Opener({"workflows":[row,row],"totalWorkflows":2}))
        with self.assertRaisesRegex(ValueError,"count"):
            main.catalog_audit(env=self.env,opener=Opener({"workflows":[row],"totalWorkflows":3}))

    def test_no_receipt_no_success(self):
        with self.assertRaisesRegex(RuntimeError,"receipt"):
            main.dispatch_diagnostic(self.envelope,env=self.env,opener=Opener({}))

if __name__ == "__main__":
    unittest.main()
