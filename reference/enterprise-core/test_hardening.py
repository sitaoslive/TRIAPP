"""Enterprise hardening tests 2026-12-24.
Run: python3 -m unittest test_hardening -v"""
import json, os, subprocess, sys, tempfile, time, unittest
from enterprise_core import (Registry, MissionEngine, Lifecycle, GateError, Bridge,
    GoldenAssets, SyntheticLedger, execute_specialist, route_specialist_scored,
    commands_semantic_differentiated)

MODDIR = os.path.dirname(os.path.abspath(__file__))

def run_child(code):
    return subprocess.run([sys.executable, "-c", code], cwd=MODDIR,
                          capture_output=True, text=True, timeout=30)

class Hardening(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.reg = Registry(os.path.join(self.d, "reg.json"))
        self.mis = MissionEngine(os.path.join(self.d, "mis.json"))
        self.lc = Lifecycle(os.path.join(self.d, "lc.json"))
        self.gold = GoldenAssets(os.path.join(self.d, "gold.json"))

    # 1. Lease fencing: stale holder fenced even with same worker name
    def test_lease_fencing_stale_worker(self):
        m = self.mis.create("t", "X", "k1")
        c1 = self.mis.claim(m["id"], "w1", lease_s=0); fence1 = c1["fence_token"]
        time.sleep(0.01); self.mis.recover()
        c2 = self.mis.claim(m["id"], "w1", lease_s=60)  # same name, new epoch
        self.assertGreater(c2["fence_token"], fence1)
        with self.assertRaises(GateError): self.mis.complete(m["id"], "w1", fence=fence1)
        with self.assertRaises(GateError): self.mis.heartbeat(m["id"], "w1", fence=fence1)
        with self.assertRaises(GateError):
            self.mis.effect(m["id"], "e1", lambda: "x", worker="w1", fence=fence1)
        with self.assertRaises(GateError):
            self.mis.spend(m["id"], 0, worker="w1", fence=fence1)
        self.mis.complete(m["id"], "w1", fence=c2["fence_token"])
        self.assertEqual(self.mis.state["missions"][m["id"]]["status"], "done")

    def test_lease_fencing_expired_lease_rejected(self):
        m = self.mis.create("t", "X", "k2")
        c = self.mis.claim(m["id"], "w1", lease_s=0); time.sleep(0.01)
        with self.assertRaises(GateError):
            self.mis.complete(m["id"], "w1", fence=c["fence_token"])

    # 2+9. Scoped auth + bridge auth
    def _bridge(self):
        principals = {
            "reader-tok": {"principal": "jarvis-read", "scopes": ["read"]},
            "creator-tok": {"principal": "muse", "scopes": ["read", "mission:create"],
                            "businesses": ["TO_START"]},
            "approver-tok": {"principal": "dani", "scopes": ["approval:request", "approval:approve"]},
            "expired-tok": {"principal": "old", "scopes": ["read"], "expires": int(time.time()) - 10},
        }
        return Bridge(self.reg, self.mis, self.lc, principals=principals,
                      approval_path=os.path.join(self.d, "approvals.json"))

    def test_scoped_auth_enforced(self):
        b = self._bridge()
        self.assertIn("dashboard", b.capabilities("reader-tok"))
        with self.assertRaises(GateError): b.create_mission("reader-tok", "t", "TO_START", "k")
        m = b.create_mission("creator-tok", "t", "TO_START", "k")
        self.assertEqual(m["status"], "queued")
        with self.assertRaises(GateError): b.create_mission("creator-tok", "t", "PETWISE", "k2")
        with self.assertRaises(GateError): b.state("expired-tok")
        with self.assertRaises(GateError): b.state("no-such-token")
        with self.assertRaises(GateError): b.resume("creator-tok")  # no mission:resume scope
        b.auth.revoke("reader-tok")
        with self.assertRaises(GateError): b.state("reader-tok")

    # 4. Approval hash expiry + single-use + binding
    def test_approval_expiry_single_use(self):
        b = self._bridge()
        action = {"type": "publish", "batch": "B1", "business": "TO_START"}
        h = b.request_approval("approver-tok", action, ttl_s=600)
        with self.assertRaises(GateError):
            b.approve("approver-tok", h, {"type": "publish", "batch": "B2", "business": "TO_START"})
        self.assertTrue(b.approve("approver-tok", h, action))
        with self.assertRaises(GateError): b.approve("approver-tok", h, action)  # replay
        h2 = b.request_approval("approver-tok", action, ttl_s=0)
        with self.assertRaises(GateError): b.approve("approver-tok", h2, action)  # expired
        with self.assertRaises(GateError): b.approve("reader-tok", h, action)  # wrong scope

    def test_approval_persists_across_bridge_restart(self):
        b = self._bridge()
        action = {"type": "spend", "cents": 100, "business": "TO_START"}
        h = b.request_approval("approver-tok", action)
        b2 = self._bridge()  # new instance, same approval file
        self.assertTrue(b2.approve("approver-tok", h, action))
        with self.assertRaises(GateError): b2.approve("approver-tok", h, action)

    # 3. Durable idempotency reconciliation (in-process paths)
    def test_effect_failure_retry_and_resolution_guards(self):
        m = self.mis.create("t", "X", "k3"); c = self.mis.claim(m["id"], "w1")
        def boom(): raise RuntimeError("provider down")
        with self.assertRaises(RuntimeError):
            self.mis.effect(m["id"], "e-fail", boom, worker="w1", fence=c["fence_token"])
        # known failure -> retry allowed
        r, ran = self.mis.effect(m["id"], "e-fail", lambda: "ok", worker="w1", fence=c["fence_token"])
        self.assertTrue(ran)
        with self.assertRaises(GateError): self.mis.resolve_effect("e-fail", result="x")
        with self.assertRaises(GateError): self.mis.resolve_effect("nope", result="x")

    # 5. Golden hashes QA
    def test_golden_hashes_qa(self):
        self.gold.register("hero1", b"golden", 95)
        self.gold.register("hero2", b"golden2", 93)
        qa = self.gold.qa({"hero1": b"golden", "hero2": b"TAMPERED", "extra": b"x"})
        self.assertFalse(qa["passed"]); self.assertEqual(qa["tampered"], ["hero2"])
        self.assertEqual(qa["ok"], ["hero1"]); self.assertEqual(qa["extra"], ["extra"])
        qa2 = self.gold.qa({"hero1": b"golden"})
        self.assertEqual(qa2["missing"], ["hero2"])
        self.assertTrue(self.gold.qa({"hero1": b"golden", "hero2": b"golden2"})["passed"])
        with self.assertRaises(GateError): self.gold.register("hero1", b"different", 95)
        with self.assertRaises(GateError):
            self.gold.register("hero1", b"better", 96, require_evidence=True)
        self.gold.register("hero1", b"better", 96, evidence="qa:red-team-96", require_evidence=True)
        self.assertEqual(self.gold.manifest()["hero1"]["score"], 96)

    # 6. Specialist routing execution
    def test_specialist_routing_execution(self):
        calls = []
        executors = {"pricing": lambda p: calls.append("pricing") or "priced",
                     "wow_creative_gate": lambda p: calls.append("creative") or "hero"}
        out = execute_specialist("pricing test for TO START", executors, payload={})
        self.assertEqual(out, {"skill": "pricing", "result": "priced", "executed": True})
        self.assertEqual(calls, ["pricing"])  # wrong executor never ran
        with self.assertRaises(GateError): execute_specialist("underwater weaving", executors)
        with self.assertRaises(GateError): execute_specialist("creative hero image", {})  # no executor
        self.assertFalse(route_specialist_scored("pricing creative")["ok"])  # ambiguous escalates

    # 7. Semantic template detector
    def test_semantic_template_detector(self):
        paraphrased = [
            "Write a great post about pricing for your business today",
            "Draft an amazing caption regarding pricing for your brand quickly",
            "Compose the best article about pricing for your company now",
            "Generate a great post regarding pricing for your business fast",
            "Make an amazing caption about pricing for your brand today",
        ]
        r = commands_semantic_differentiated(paraphrased)
        self.assertFalse(r["ok"], r)
        real = ["Audit the funnel using heatmaps", "Draft welcome email with story arc",
                "Price the audit offer with value equation", "Score leads by fit rubric",
                "Storyboard reel fourth-wall break", "Reconcile ledger against Stripe export"]
        r2 = commands_semantic_differentiated(real)
        self.assertTrue(r2["ok"], r2)

    # 8. Synthetic ledger
    def test_synthetic_ledger(self):
        led = SyntheticLedger(os.path.join(self.d, "ledger.json"))
        led.post("syn-1", [("cash", 1300, 0), ("revenue", 0, 1300)], synthetic=True)
        dup = led.post("syn-1", [("cash", 1300, 0), ("revenue", 0, 1300)], synthetic=True)
        self.assertTrue(dup["duplicate"])
        self.assertEqual(led.balances(), {})  # synthetic never real
        self.assertEqual(led.balances(include_synthetic=True)["cash"], 1300)
        led.post("real-1", [("cash", 500, 0), ("revenue", 0, 500)], synthetic=False)
        self.assertEqual(led.balances()["cash"], 500)
        with self.assertRaises(GateError):
            led.post("bad", [("cash", 100, 0), ("revenue", 0, 99)], synthetic=False)
        rec = led.reconcile({"cash": 500, "revenue": -500})
        self.assertTrue(rec["ok"], rec); self.assertEqual(rec["synthetic_entries"], 1)
        rec2 = led.reconcile({"cash": 999, "revenue": -500})
        self.assertFalse(rec2["ok"]); self.assertEqual(rec2["variances"]["cash"], -499)
        # tamper detection via hash chain
        with open(led.path) as f: data = json.load(f)
        data["entries"][0]["memo"] = "forged"
        with open(led.path, "w") as f: json.dump(data, f)
        led2 = SyntheticLedger(led.path)
        self.assertFalse(led2.verify_chain()["ok"])

    # 10. Process restart: worker process dies, parent recovers, stale fence rejected
    def test_process_restart_worker_death_recovery(self):
        m = self.mis.create("t", "X", "proc-1")
        code = f"""
from enterprise_core import MissionEngine
eng = MissionEngine({self.mis.path!r})
c = eng.claim({m['id']!r}, 'proc-worker', lease_s=0.2)
print(c['fence_token'])
"""
        out = run_child(code); self.assertEqual(out.returncode, 0, out.stderr)
        stale_fence = int(out.stdout.strip())
        time.sleep(0.3)  # lease expires; worker process is gone
        eng = MissionEngine(self.mis.path)  # fresh process-equivalent reload
        self.assertEqual(eng.recover(), [m["id"]])
        c2 = eng.claim(m["id"], "proc-worker", lease_s=60)
        with self.assertRaises(GateError):
            eng.complete(m["id"], "proc-worker", fence=stale_fence)
        eng.complete(m["id"], "proc-worker", fence=c2["fence_token"])
        self.assertEqual(MissionEngine(self.mis.path).state["missions"][m["id"]]["status"], "done")

    def test_process_restart_effect_crash_reconciliation(self):
        m = self.mis.create("t", "X", "proc-2")
        c = self.mis.claim(m["id"], "w1", lease_s=60)
        # Child records durable intent, then hard-exits inside the effect (crash).
        code = f"""
import os
from enterprise_core import MissionEngine
eng = MissionEngine({self.mis.path!r})
def crash():
    os._exit(3)
eng.effect({m['id']!r}, 'grant:proc', crash, worker='w1', fence={c['fence_token']})
"""
        out = run_child(code); self.assertEqual(out.returncode, 3, out.stderr)
        eng = MissionEngine(self.mis.path)
        pending = eng.reconcile_effects()
        self.assertEqual([p["key"] for p in pending], ["grant:proc"])
        # Blind re-run refused; resolution needs verified evidence
        with self.assertRaises(GateError):
            eng.effect(m["id"], "grant:proc", lambda: "rerun", worker="w1", fence=c["fence_token"])
        with self.assertRaises(GateError): eng.resolve_effect("grant:proc")
        res = eng.resolve_effect("grant:proc", result="granted-verified")
        self.assertEqual(res["resolution"], "committed")
        r, ran = eng.effect(m["id"], "grant:proc", lambda: "rerun")
        self.assertEqual((r, ran), ("granted-verified", False))
        self.assertEqual(eng.reconcile_effects(), [])

    def test_process_restart_verified_not_applied_allows_retry(self):
        m = self.mis.create("t", "X", "proc-3")
        c = self.mis.claim(m["id"], "w1", lease_s=60)
        code = f"""
import os
from enterprise_core import MissionEngine
eng = MissionEngine({self.mis.path!r})
eng.effect({m['id']!r}, 'send:proc', lambda: os._exit(4), worker='w1', fence={c['fence_token']})
"""
        out = run_child(code); self.assertEqual(out.returncode, 4, out.stderr)
        eng = MissionEngine(self.mis.path)
        eng.resolve_effect("send:proc", verified_not_applied=True)
        r, ran = eng.effect(m["id"], "send:proc", lambda: "sent-once",
                            worker="w1", fence=c["fence_token"])
        self.assertEqual((r, ran), ("sent-once", True))

    def test_process_restart_approval_created_in_child(self):
        path = os.path.join(self.d, "approvals.json")
        code = f"""
from enterprise_core import Registry, MissionEngine, Lifecycle, Bridge
import tempfile, os
d = tempfile.mkdtemp()
b = Bridge(Registry(os.path.join(d,'r.json')), MissionEngine(os.path.join(d,'m.json')),
           Lifecycle(os.path.join(d,'l.json')),
           principals={{'approver-tok': {{'principal':'dani','scopes':['approval:request','approval:approve']}}}},
           approval_path={path!r})
print(b.request_approval('approver-tok', {{'type':'publish','batch':'B1','business':'TO_START'}}))
"""
        out = run_child(code); self.assertEqual(out.returncode, 0, out.stderr)
        h = out.stdout.strip()
        b = Bridge(self.reg, self.mis, self.lc,
                   principals={"approver-tok": {"principal": "dani",
                               "scopes": ["approval:request", "approval:approve"]}},
                   approval_path=path)
        action = {"type": "publish", "batch": "B1", "business": "TO_START"}
        self.assertTrue(b.approve("approver-tok", h, action))
        with self.assertRaises(GateError): b.approve("approver-tok", h, action)

if __name__ == "__main__":
    unittest.main(verbosity=2)
