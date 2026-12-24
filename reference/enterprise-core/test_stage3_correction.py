"""Stage 3 correction: REG-001..014 executable + bridge round-trip.
Run: python3 -m unittest test_stage3_correction -v"""
import os, tempfile, time, unittest
from enterprise_core import (Registry, MissionEngine, Lifecycle, GateError, Bridge,
    GoldenAssets, route_specialist, promise_check, commands_differentiated, MAP_CANONICAL)

class Stage3(unittest.TestCase):
    def setUp(self):
        d = tempfile.mkdtemp()
        self.reg = Registry(os.path.join(d, "reg.json"))
        self.mis = MissionEngine(os.path.join(d, "mis.json"))
        self.lc = Lifecycle(os.path.join(d, "lc.json"))
        self.gold = GoldenAssets(os.path.join(d, "gold.json"))
        self.bridge = Bridge(self.reg, self.mis, self.lc, token="test-token")
    def test_reg001_map_canonical(self):
        self.assertEqual(MAP_CANONICAL, "AI Automation Map")
    def test_reg002_dashboard_computed(self):
        self.reg.add("R1", "a", "X"); self.reg.promote("R1", "implemented", "ev:1")
        self.assertEqual(self.reg.dashboard()["implemented"], 1)
    def test_reg003_promise_alignment(self):
        self.assertFalse(promise_check(["10 languages", "108 commands"], ["EN", "ES"])["ok"])
    def test_reg004_templated_rejected(self):
        t = [f"Write a post about topic {i} for your business today now" for i in range(108)]
        self.assertFalse(commands_differentiated(t)["ok"])
    def test_reg005_internal_leak(self):
        self.assertFalse(promise_check(["guide"], ["guide", "api_key inside"])["ok"])
    def test_reg006_verified_delivery_only(self):
        with self.assertRaises(GateError): self.lc.deliver("a@x.com", "TO_START")
        self.lc.webhook("e1", "checkout.session.completed", "a@x.com", "TO_START", 1300)
        with self.assertRaises(GateError):
            self.lc.deliver("a@x.com", "TO_START", attachment_present=False)
        self.assertTrue(self.lc.deliver("a@x.com", "TO_START")["delivered"])
        self.assertTrue(self.lc.deliver("a@x.com", "TO_START")["duplicate"])
    def test_reg007_duplicate_event_and_mission(self):
        self.lc.webhook("e1", "checkout.session.completed", "a@x.com", "TO_START", 1300)
        self.assertTrue(self.lc.webhook("e1", "checkout.session.completed", "a@x.com", "TO_START", 1300)["duplicate"])
        m1 = self.mis.create("t", "X", "k"); self.assertEqual(m1["id"], self.mis.create("t", "X", "k")["id"])
    def test_reg008_mission_recovery(self):
        m = self.mis.create("t", "X", "k2"); self.mis.claim(m["id"], "w1", lease_s=0)
        self.mis.checkpoint(m["id"], "w1", "step1 done"); time.sleep(0.01)
        eng = MissionEngine(self.mis.path)
        self.assertEqual(eng.recover(), [m["id"]])
        eng.claim(m["id"], "w2"); eng.heartbeat(m["id"], "w2"); eng.complete(m["id"], "w2")
    def test_reg009_specialist_routing(self):
        self.assertIn("offers", route_specialist("product authoring for TO START")["skill"])
        self.assertFalse(route_specialist("underwater basket weaving")["ok"])
    def test_reg010_business_isolation(self):
        self.lc.consent("a@x.com", "TO_START", "EN")
        self.assertFalse(self.lc.can_contact("a@x.com", "PETWISE", "EN"))
        self.assertFalse(self.lc.can_contact("a@x.com", "TO_START", "ES"))
    def test_reg011_unauthorized_and_budget(self):
        with self.assertRaises(GateError): self.bridge.state("wrong-token")
        m = self.mis.create("t", "X", "k3", budget_cents=0); self.mis.claim(m["id"], "w1")
        with self.assertRaises(GateError): self.mis.spend(m["id"], 1)
        with self.assertRaises(GateError): self.mis.complete(m["id"], "intruder")
    def test_reg012_test_revenue_never_real(self):
        self.lc.webhook("t1", "checkout.session.completed", "a@x.com", "TO_START", 1300, test_mode=True)
        self.assertEqual(self.lc.revenue_real_cents(), 0)
        self.lc.webhook("r1", "checkout.session.completed", "b@x.com", "TO_START", 1300)
        self.assertEqual(self.lc.revenue_real_cents(), 1300)
    def test_reg013_stale_evidence_invalidated(self):
        self.reg.add("R1", "a", "X")
        with self.assertRaises(GateError): self.reg.promote("R1", "verified", "")
        self.reg.promote("R1", "verified", "qa:2026-12-24")
        self.reg.invalidate("R1", "implementation changed")
        self.assertFalse(self.reg.reqs["R1"]["dims"]["verified"])
    def test_reg014_golden_asset_preserved(self):
        self.gold.register("hero1", b"golden-bytes", 95)
        with self.assertRaises(GateError): self.gold.register("hero1", b"worse", 80)
        self.assertTrue(self.gold.verify("hero1", b"golden-bytes"))
        self.gold.register("hero1", b"better-bytes", 96)
        self.assertTrue(self.gold.verify("hero1", b"better-bytes"))
    def test_bridge_roundtrip_jarvis_muse_triapp(self):
        # JARVIS -> bridge -> mission -> worker death -> resume -> done -> state
        m = self.bridge.create_mission("test-token", "evaluate opportunity", "TO_START", "opp-1")
        self.mis.claim(m["id"], "worker-a", lease_s=0); time.sleep(0.01)
        self.assertEqual(self.bridge.resume("test-token"), [m["id"]])
        self.mis.claim(m["id"], "worker-b")
        _, ran = self.mis.effect(m["id"], "report:opp-1", lambda: "evidence:report")
        self.assertTrue(ran); self.mis.complete(m["id"], "worker-b")
        st = self.bridge.state("test-token")
        self.assertEqual(st["missions"][m["id"]], "done"); self.assertEqual(st["revenue_real_cents"], 0)
    def test_bridge_approval_binding(self):
        action = {"type": "publish", "batch": "B1", "posts": 7}
        h = self.bridge.request_approval("test-token", action)
        with self.assertRaises(GateError):
            self.bridge.approve("test-token", h, {"type": "publish", "batch": "B2", "posts": 7})
        self.assertTrue(self.bridge.approve("test-token", h, action))
    def test_synthetic_lifecycle_full(self):
        # MAP consent -> checkout -> grant -> deliver -> refund -> revoke
        self.lc.consent("c@x.com", "TO_START", "EN")
        self.assertTrue(self.lc.can_contact("c@x.com", "TO_START", "EN"))
        self.lc.webhook("s1", "checkout.session.completed", "c@x.com", "ACTION_LAB", 2900)
        self.assertTrue(self.lc.deliver("c@x.com", "ACTION_LAB")["delivered"])
        self.lc.webhook("s2", "charge.refunded", "c@x.com", "ACTION_LAB", 2900)
        self.assertNotIn("c@x.com:ACTION_LAB", self.lc.s["grants"])
        self.assertEqual(self.lc.revenue_real_cents(), 0)

if __name__ == "__main__":
    unittest.main(verbosity=2)
